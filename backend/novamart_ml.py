"""Isolated local ML training for NovaMart (Demo Store) — Zero external AI APIs.

Trains strictly on data/novamart/ synthetic records and saves artifacts to data/models/novamart_*.joblib.
"""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor, IsolationForest, RandomForestRegressor
from sklearn.linear_model import Ridge
from sklearn.preprocessing import StandardScaler

from backend.config import DATA_DIR
from backend.novamart_generator import NOVAMART_DIR, generate_novamart_dataset

logger = logging.getLogger("retailiq.novamart_ml")

MODELS_DIR = DATA_DIR / "models"
NOVAMART_MANIFEST_PATH = MODELS_DIR / "novamart_manifest.json"


def _eval_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict:
    err = y_true - y_pred
    mae = float(np.mean(np.abs(err)))
    rmse = float(np.sqrt(np.mean(err**2)))
    nonzero = y_true != 0
    mape = float(np.mean(np.abs(err[nonzero] / y_true[nonzero])) * 100.0) if np.any(nonzero) else 0.0
    total_abs_true = float(np.sum(np.abs(y_true)))
    wape = float(np.sum(np.abs(err)) / total_abs_true * 100.0) if total_abs_true > 0 else 0.0
    return {
        "mae": round(mae, 2),
        "rmse": round(rmse, 2),
        "mape_pct": round(mape, 2),
        "wape_pct": round(wape, 2),
    }


def _load_novamart_tables() -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    generate_novamart_dataset(force=False)
    customers = pd.read_parquet(NOVAMART_DIR / "customers.parquet")
    products = pd.read_parquet(NOVAMART_DIR / "products.parquet")
    orders = pd.read_parquet(NOVAMART_DIR / "orders.parquet")
    items = pd.read_parquet(NOVAMART_DIR / "order_items.parquet")
    return customers, products, orders, items


def _build_order_revenue_frame(orders: pd.DataFrame, items: pd.DataFrame) -> pd.DataFrame:
    """Compute exact order-level gross, discount, and net sales (cancelled orders = £0 completed net sales)."""
    items = items.copy()
    items["line_gross"] = items["quantity"] * items["unit_price"]
    ord_gross = items.groupby("order_id")["line_gross"].sum().rename("gross_sales")
    ord_units = items.groupby("order_id")["quantity"].sum().rename("units")

    df = orders.join(ord_gross, on="order_id").join(ord_units, on="order_id")
    df["gross_sales"] = df["gross_sales"].fillna(0.0)
    df["units"] = df["units"].fillna(0).astype(int)
    df["is_completed"] = df["order_status"] == "Completed"
    # Cancelled orders are NEVER counted as completed sales
    df["completed_gross"] = np.where(df["is_completed"], df["gross_sales"], 0.0)
    df["completed_discount"] = np.where(df["is_completed"], df["discount"], 0.0)
    df["completed_net"] = np.maximum(0.0, df["completed_gross"] - df["completed_discount"])
    df["completed_units"] = np.where(df["is_completed"], df["units"], 0)
    df["order_dt"] = pd.to_datetime(df["order_date"])
    return df


def _train_sales_horizon(series_df: pd.DataFrame, freq: str, test_len: int) -> dict:
    """Train & evaluate daily or weekly sales forecasting models chronologically."""
    df = series_df.sort_values("period").reset_index(drop=True)
    s = df["net_sales"].astype(float)

    if freq == "daily":
        lag_cols = ["lag_1", "lag_2", "lag_7", "lag_14", "rolling_mean_7", "rolling_std_7", "day_of_week", "is_weekend", "month"]
        df["lag_1"] = s.shift(1)
        df["lag_2"] = s.shift(2)
        df["lag_7"] = s.shift(7)
        df["lag_14"] = s.shift(14)
        df["rolling_mean_7"] = s.shift(1).rolling(7).mean()
        df["rolling_std_7"] = s.shift(1).rolling(7).std().fillna(0.0)
        df["day_of_week"] = df["dt"].dt.dayofweek.astype(float)
        df["is_weekend"] = (df["dt"].dt.dayofweek >= 5).astype(float)
        df["month"] = df["dt"].dt.month.astype(float)
    else:
        lag_cols = ["lag_1", "lag_2", "lag_4", "rolling_mean_4", "rolling_std_4", "week_of_year", "month", "is_q4"]
        df["lag_1"] = s.shift(1)
        df["lag_2"] = s.shift(2)
        df["lag_4"] = s.shift(4)
        df["rolling_mean_4"] = s.shift(1).rolling(4).mean()
        df["rolling_std_4"] = s.shift(1).rolling(4).std().fillna(0.0)
        df["week_of_year"] = df["dt"].dt.isocalendar().week.astype(float)
        df["month"] = df["dt"].dt.month.astype(float)
        df["is_q4"] = df["month"].isin([10.0, 11.0, 12.0]).astype(float)

    feat_df = df.dropna().reset_index(drop=True)
    n_rows = len(feat_df)
    split_idx = n_rows - test_len

    train_df = feat_df.iloc[:split_idx]
    test_df = feat_df.iloc[split_idx:]

    X_train = train_df[lag_cols].to_numpy(dtype=float)
    y_train = train_df["net_sales"].to_numpy(dtype=float)
    X_test = test_df[lag_cols].to_numpy(dtype=float)
    y_test = test_df["net_sales"].to_numpy(dtype=float)

    naive_pred = test_df["lag_1"].to_numpy(dtype=float)
    ma_col = "rolling_mean_7" if freq == "daily" else "rolling_mean_4"
    ma_pred = test_df[ma_col].to_numpy(dtype=float)

    scaler = StandardScaler()
    X_train_s = scaler.fit_transform(X_train)
    X_test_s = scaler.transform(X_test)
    ridge = Ridge(alpha=10.0, random_state=42)
    ridge.fit(X_train_s, y_train)
    ridge_pred = ridge.predict(X_test_s)

    rf = RandomForestRegressor(n_estimators=200, max_depth=6, min_samples_leaf=2, random_state=42, n_jobs=1)
    rf.fit(X_train, y_train)
    rf_train_pred = rf.predict(X_train)
    rf_pred = rf.predict(X_test)

    hgb = HistGradientBoostingRegressor(max_iter=120, max_depth=4, learning_rate=0.06, min_samples_leaf=3, random_state=42)
    hgb.fit(X_train, y_train)
    hgb_pred = hgb.predict(X_test)

    resid_std = float(np.std(y_train - rf_train_pred))
    ci_half = 1.96 * resid_std

    ma_label = "7-Day Moving Average (Baseline)" if freq == "daily" else "4-Week Moving Average (Baseline)"
    models_summary = [
        {"name": "Naive Prior-Period (Baseline)", **_eval_metrics(y_test, naive_pred)},
        {"name": ma_label, **_eval_metrics(y_test, ma_pred)},
        {"name": "Ridge Regression", **_eval_metrics(y_test, ridge_pred)},
        {"name": "Manchester United", **_eval_metrics(y_test, rf_pred)},
        {"name": "HistGradientBoosting Regressor", **_eval_metrics(y_test, hgb_pred)},
    ]

    importances = sorted(
        [{"feature": col, "importance": round(float(imp), 4)} for col, imp in zip(lag_cols, rf.feature_importances_)],
        key=lambda x: x["importance"],
        reverse=True,
    )

    artifact_path = MODELS_DIR / f"novamart_forecast_{freq}.joblib"
    joblib.dump(
        {
            "dataset": "novamart",
            "freq": freq,
            "features": lag_cols,
            "scaler": scaler,
            "ridge": ridge,
            "random_forest": rf,
            "hist_gradient_boosting": hgb,
        },
        artifact_path,
    )

    series = []
    for i in range(n_rows):
        row = {
            "week": str(feat_df.loc[i, "period"]),
            "split": "test" if i >= split_idx else "train",
            "actual": round(float(feat_df.loc[i, "net_sales"]), 2),
        }
        if i >= split_idx:
            t = i - split_idx
            r_val = float(rf_pred[t])
            row["naive_pred"] = round(float(naive_pred[t]), 2)
            row["ma4_pred"] = round(float(ma_pred[t]), 2)
            row["ridge_pred"] = round(float(ridge_pred[t]), 2)
            row["rf_pred"] = round(r_val, 2)
            row["hgb_pred"] = round(float(hgb_pred[t]), 2)
            row["ci_lower"] = round(max(0.0, r_val - ci_half), 2)
            row["ci_upper"] = round(r_val + ci_half, 2)
        series.append(row)

    best_base = min(models_summary[:2], key=lambda m: m["mae"])
    best_ml = min(models_summary[2:], key=lambda m: m["mae"])
    beats_baseline = best_ml["mae"] < best_base["mae"]
    verdict = (
        f"{best_ml['name']} beat {best_base['name']} on the {test_len}-{freq[:-2] if freq=='daily' else 'week'} holdout "
        f"(MAE £{best_ml['mae']:,.2f} vs £{best_base['mae']:,.2f})."
        if beats_baseline
        else f"Honest evaluation: {best_base['name']} (MAE £{best_base['mae']:,.2f}) outperformed {best_ml['name']} (MAE £{best_ml['mae']:,.2f}) on the holdout window."
    )

    return {
        "target": f"novamart_{freq}",
        "artifact_path": str(artifact_path.relative_to(DATA_DIR.parent)),
        "split": {
            "total_feature_weeks": n_rows,
            "train_weeks": split_idx,
            "test_weeks": test_len,
            "train_range": f"{train_df['period'].iloc[0]} -> {train_df['period'].iloc[-1]}",
            "test_range": f"{test_df['period'].iloc[0]} -> {test_df['period'].iloc[-1]}",
            "leakage_guard": "Strictly chronological split on NovaMart synthetic data; all lag/rolling features use past dates only.",
        },
        "features": lag_cols,
        "feature_importances": importances,
        "models": models_summary,
        "beats_baseline": beats_baseline,
        "verdict": verdict,
        "series": series,
    }


def _compute_product_demand(ord_df: pd.DataFrame, items: pd.DataFrame, products: pd.DataFrame) -> dict:
    """Identify products with increasing vs declining demand and estimate next-30-day unit demand."""
    completed_ids = set(ord_df.loc[ord_df["is_completed"], "order_id"])
    comp_items = items[items["order_id"].isin(completed_ids)].merge(
        ord_df[["order_id", "order_dt"]], on="order_id", how="left"
    )
    comp_items["month_num"] = comp_items["order_dt"].dt.month

    monthly = (
        comp_items.groupby(["product_id", "month_num"])["quantity"]
        .sum()
        .unstack(fill_value=0)
        .reindex(columns=range(1, 13), fill_value=0)
    )

    rows = []
    for _, p in products.iterrows():
        pid = p["product_id"]
        if pid not in monthly.index:
            continue
        counts = monthly.loc[pid].to_numpy(dtype=float)
        h1_units = int(counts[:6].sum())
        h2_units = int(counts[6:].sum())
        recent_3m_avg = float(counts[9:].mean())  # Oct-Dec
        # Linear trend across months 1..12
        slope = float(np.polyfit(np.arange(1, 13, dtype=float), counts, 1)[0])
        growth_pct = round(((h2_units - h1_units) / h1_units * 100.0), 1) if h1_units > 0 else 0.0
        est_next_30d = max(1, int(round(recent_3m_avg + max(-recent_3m_avg * 0.4, slope))))
        rows.append(
            {
                "product_id": pid,
                "product_name": str(p["product_name"]),
                "category": str(p["category"]),
                "h1_units": h1_units,
                "h2_units": h2_units,
                "growth_pct": growth_pct,
                "monthly_slope": round(slope, 2),
                "est_next_30d_units": est_next_30d,
                "trend_label": "Increasing" if slope >= 0.6 else ("Declining" if slope <= -0.3 else "Steady"),
            }
        )

    rising = sorted(rows, key=lambda r: r["monthly_slope"], reverse=True)[:8]
    declining = sorted(rows, key=lambda r: r["monthly_slope"])[:8]
    return {
        "method": "Monthly unit-demand linear trend slope (months 1–12) + H2 vs H1 growth on completed orders",
        "growing_products": rising,
        "declining_products": declining,
    }


def _train_novamart_isolation_forest(daily_df: pd.DataFrame) -> dict:
    iso_features = ["net_sales", "order_count", "cancel_rate_pct", "avg_order_value", "discount_rate_pct"]
    X = daily_df[iso_features].to_numpy(dtype=float)
    scaler = StandardScaler()
    X_s = scaler.fit_transform(X)

    iso = IsolationForest(n_estimators=200, contamination=0.03, random_state=42, n_jobs=1)
    preds = iso.fit_predict(X_s)
    scores = iso.decision_function(X_s)

    artifact_path = MODELS_DIR / "novamart_isolation_forest.joblib"
    joblib.dump({"features": iso_features, "scaler": scaler, "model": iso}, artifact_path)

    med_sales = float(daily_df["net_sales"].median())
    med_cancel = float(daily_df["cancel_rate_pct"].median())

    anomalies = []
    for i, pred in enumerate(preds):
        if pred == -1:
            r = daily_df.iloc[i]
            reasons = []
            if r["net_sales"] > med_sales * 1.8:
                reasons.append(f"Sales spike ({r['net_sales']:,.0f} vs £{med_sales:,.0f} median)")
            elif r["net_sales"] < med_sales * 0.45:
                reasons.append(f"Sharp sales drop (£{r['net_sales']:,.0f} vs £{med_sales:,.0f} median)")
            if r["cancel_rate_pct"] > max(15.0, med_cancel * 2.5):
                reasons.append(f"High cancellations ({r['cancel_rate_pct']:.1f}% vs {med_cancel:.1f}% median)")
            if not reasons:
                reasons.append("Unusual combination of order volume, AOV, and discounts")
            anomalies.append(
                {
                    "week": str(r["period"]),
                    "anomaly_score": round(float(scores[i]), 4),
                    "net_value_gbp": round(float(r["net_sales"]), 2),
                    "cancel_rate_pct": round(float(r["cancel_rate_pct"]), 2),
                    "invoices": int(r["order_count"]),
                    "aov_gbp": round(float(r["avg_order_value"]), 2),
                    "wow_pct": round(float(r["discount_rate_pct"]), 1),
                    "reason": "; ".join(reasons),
                }
            )
    anomalies.sort(key=lambda a: a["anomaly_score"])
    return {
        "artifact_path": str(artifact_path.relative_to(DATA_DIR.parent)),
        "algorithm": "IsolationForest (200 trees, contamination=0.03) on NovaMart daily records",
        "features": iso_features,
        "weeks_evaluated": int(len(daily_df)),
        "anomaly_count": len(anomalies),
        "anomalies": anomalies,
    }


def train_novamart_models(force: bool = False) -> dict:
    """Train all isolated NovaMart ML models and persist artifacts."""
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    if not force and NOVAMART_MANIFEST_PATH.exists():
        with NOVAMART_MANIFEST_PATH.open("r", encoding="utf-8") as fh:
            return json.load(fh)

    _, products, orders, items = _load_novamart_tables()
    ord_df = _build_order_revenue_frame(orders, items)

    # Daily aggregation
    daily = (
        ord_df.groupby("order_date")
        .agg(
            net_sales=("completed_net", "sum"),
            gross_sales=("completed_gross", "sum"),
            discounts=("completed_discount", "sum"),
            order_count=("is_completed", "sum"),
            total_orders=("order_id", "count"),
            cancelled=("order_status", lambda s: int((s == "Cancelled").sum())),
        )
        .reset_index()
        .rename(columns={"order_date": "period"})
    )
    daily["dt"] = pd.to_datetime(daily["period"])
    daily["cancel_rate_pct"] = np.where(daily["total_orders"] > 0, daily["cancelled"] / daily["total_orders"] * 100.0, 0.0)
    daily["avg_order_value"] = np.where(daily["order_count"] > 0, daily["net_sales"] / daily["order_count"], 0.0)
    daily["discount_rate_pct"] = np.where(daily["gross_sales"] > 0, daily["discounts"] / daily["gross_sales"] * 100.0, 0.0)

    # Weekly aggregation
    ord_df["week_start"] = (ord_df["order_dt"] - pd.to_timedelta(ord_df["order_dt"].dt.weekday, unit="D")).dt.strftime("%Y-%m-%d")
    weekly = (
        ord_df.groupby("week_start")
        .agg(
            net_sales=("completed_net", "sum"),
            order_count=("is_completed", "sum"),
        )
        .reset_index()
        .rename(columns={"week_start": "period"})
    )
    weekly = weekly[weekly["order_count"] >= 25].copy()
    weekly["dt"] = pd.to_datetime(weekly["period"])

    daily_res = _train_sales_horizon(daily, freq="daily", test_len=30)
    weekly_res = _train_sales_horizon(weekly, freq="weekly", test_len=10)
    demand_res = _compute_product_demand(ord_df, items, products)
    iso_res = _train_novamart_isolation_forest(daily)

    manifest = {
        "dataset": "novamart",
        "is_synthetic_demo": True,
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "external_ai_apis_used": False,
        "forecast_horizons": {
            "daily": daily_res,
            "weekly": weekly_res,
        },
        "product_demand": demand_res,
        "isolation_forest": iso_res,
    }
    with NOVAMART_MANIFEST_PATH.open("w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2)

    return manifest


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    m = train_novamart_models(force=True)
    print("DAILY:", json.dumps(m["forecast_horizons"]["daily"]["models"], indent=2))
    print("WEEKLY:", json.dumps(m["forecast_horizons"]["weekly"]["models"], indent=2))
    print("ANOMALIES:", m["isolation_forest"]["anomaly_count"])
