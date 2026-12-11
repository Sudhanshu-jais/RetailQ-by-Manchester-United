"""Local ML training pipeline for RETAILIQ — Forecasting & Isolation Forest Anomaly Detection.

Trains models strictly on the local UCI Online Retail II cleaned Parquet dataset using
chronological train/test separation (no random shuffling, no external AI/ML APIs) and
persists trained artifacts to data/models/.
"""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor, IsolationForest, RandomForestRegressor
from sklearn.linear_model import Ridge
from sklearn.preprocessing import StandardScaler

from backend.config import CLEAN_PARQUET_PATH, DATA_DIR
from backend.pipeline import run_pipeline

logger = logging.getLogger("retailiq.ml_train")

MODELS_DIR = DATA_DIR / "models"
MANIFEST_PATH = MODELS_DIR / "training_manifest.json"

FEATURE_COLS = [
    "lag_1",
    "lag_2",
    "lag_4",
    "lag_8",
    "rolling_mean_4",
    "rolling_std_4",
    "rolling_mean_8",
    "week_of_year",
    "month",
    "sin_woy",
    "cos_woy",
    "is_q4",
]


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


def _prepare_weekly_frame(df: pd.DataFrame) -> pd.DataFrame:
    merch = df[df["IsValidMerchandise"]].copy()
    weekly = (
        merch.groupby("WeekStart")
        .agg(
            net_value_gbp=("LineTotal", "sum"),
            gross_value_gbp=("LineTotal", lambda s: s[s > 0].sum()),
            cancel_value_gbp=("LineTotal", lambda s: abs(s[s < 0].sum())),
            units_net=("Quantity", "sum"),
            invoices=("Invoice", lambda s: s[~s.str.startswith("C")].nunique()),
        )
        .reset_index()
        .sort_values("WeekStart")
    )
    full_weeks = weekly[weekly["invoices"] >= 30].copy().reset_index(drop=True)
    full_weeks["WeekDate"] = pd.to_datetime(full_weeks["WeekStart"])
    full_weeks["cancel_rate_pct"] = np.where(
        full_weeks["gross_value_gbp"] > 0,
        full_weeks["cancel_value_gbp"] / full_weeks["gross_value_gbp"] * 100.0,
        0.0,
    )
    full_weeks["aov_gbp"] = np.where(
        full_weeks["invoices"] > 0,
        full_weeks["gross_value_gbp"] / full_weeks["invoices"],
        0.0,
    )
    full_weeks["wow_pct"] = full_weeks["net_value_gbp"].pct_change().fillna(0.0) * 100.0
    return full_weeks


def _engineer_ts_features(full_weeks: pd.DataFrame, target_col: str) -> pd.DataFrame:
    """Compute lagged, rolling, and calendar features strictly from past observations (no leakage)."""
    s = full_weeks[target_col].astype(float)
    feat = pd.DataFrame(index=full_weeks.index)
    feat["WeekStart"] = full_weeks["WeekStart"]
    feat["target"] = s
    feat["lag_1"] = s.shift(1)
    feat["lag_2"] = s.shift(2)
    feat["lag_4"] = s.shift(4)
    feat["lag_8"] = s.shift(8)
    feat["rolling_mean_4"] = s.shift(1).rolling(4).mean()
    feat["rolling_std_4"] = s.shift(1).rolling(4).std().fillna(0.0)
    feat["rolling_mean_8"] = s.shift(1).rolling(8).mean()

    iso_week = full_weeks["WeekDate"].dt.isocalendar().week.astype(float)
    month = full_weeks["WeekDate"].dt.month.astype(float)
    feat["week_of_year"] = iso_week
    feat["month"] = month
    feat["sin_woy"] = np.sin(2.0 * np.pi * iso_week / 52.0)
    feat["cos_woy"] = np.cos(2.0 * np.pi * iso_week / 52.0)
    feat["is_q4"] = month.isin([10.0, 11.0, 12.0]).astype(float)

    return feat.dropna().reset_index(drop=True)


def _train_forecast_target(full_weeks: pd.DataFrame, target_col: str, test_weeks: int = 12) -> dict:
    feat_df = _engineer_ts_features(full_weeks, target_col)
    n_rows = len(feat_df)
    test_weeks = max(6, min(test_weeks, n_rows // 3))
    split_idx = n_rows - test_weeks

    train_df = feat_df.iloc[:split_idx]
    test_df = feat_df.iloc[split_idx:]

    X_train = train_df[FEATURE_COLS].to_numpy(dtype=float)
    y_train = train_df["target"].to_numpy(dtype=float)
    X_test = test_df[FEATURE_COLS].to_numpy(dtype=float)
    y_test = test_df["target"].to_numpy(dtype=float)

    # Baselines
    naive_pred = test_df["lag_1"].to_numpy(dtype=float)
    ma4_pred = test_df["rolling_mean_4"].to_numpy(dtype=float)

    # 1. Ridge Regression (scaled)
    scaler = StandardScaler()
    X_train_s = scaler.fit_transform(X_train)
    X_test_s = scaler.transform(X_test)
    ridge = Ridge(alpha=10.0, random_state=42)
    ridge.fit(X_train_s, y_train)
    ridge_pred = ridge.predict(X_test_s)

    # 2. Random Forest Regressor
    rf = RandomForestRegressor(
        n_estimators=200,
        max_depth=6,
        min_samples_leaf=2,
        random_state=42,
        n_jobs=1,
    )
    rf.fit(X_train, y_train)
    rf_train_pred = rf.predict(X_train)
    rf_pred = rf.predict(X_test)

    # 3. HistGradientBoosting Regressor
    hgb = HistGradientBoostingRegressor(
        max_iter=150,
        max_depth=4,
        learning_rate=0.06,
        min_samples_leaf=4,
        random_state=42,
    )
    hgb.fit(X_train, y_train)
    hgb_train_pred = hgb.predict(X_train)
    hgb_pred = hgb.predict(X_test)

    # Residual std for 95% empirical prediction interval (using best tree model on train)
    resid_std = float(np.std(y_train - hgb_train_pred))
    ci_half = 1.96 * resid_std

    models_summary = [
        {"name": "Naive Last-Week (Baseline)", **_eval_metrics(y_test, naive_pred)},
        {"name": "4-Week Moving Average (Baseline)", **_eval_metrics(y_test, ma4_pred)},
        {"name": "Ridge Regression (Lags + Calendar)", **_eval_metrics(y_test, ridge_pred)},
        {"name": "Manchester United", **_eval_metrics(y_test, rf_pred)},
        {"name": "HistGradientBoosting Regressor", **_eval_metrics(y_test, hgb_pred)},
    ]

    # Feature importances from trained Random Forest
    importances = sorted(
        [
            {"feature": col, "importance": round(float(imp), 4)}
            for col, imp in zip(FEATURE_COLS, rf.feature_importances_)
        ],
        key=lambda x: x["importance"],
        reverse=True,
    )

    # Save trained artifact locally
    artifact_path = MODELS_DIR / f"forecast_{target_col}.joblib"
    joblib.dump(
        {
            "target": target_col,
            "feature_cols": FEATURE_COLS,
            "scaler": scaler,
            "ridge": ridge,
            "random_forest": rf,
            "hist_gradient_boosting": hgb,
            "train_range": f"{train_df['WeekStart'].iloc[0]} -> {train_df['WeekStart'].iloc[-1]}",
            "test_range": f"{test_df['WeekStart'].iloc[0]} -> {test_df['WeekStart'].iloc[-1]}",
        },
        artifact_path,
    )

    series = []
    for i in range(n_rows):
        row = {
            "week": str(feat_df.loc[i, "WeekStart"]),
            "split": "test" if i >= split_idx else "train",
            "actual": round(float(feat_df.loc[i, "target"]), 2),
        }
        if i >= split_idx:
            t = i - split_idx
            h_val = float(hgb_pred[t])
            row["naive_pred"] = round(float(naive_pred[t]), 2)
            row["ma4_pred"] = round(float(ma4_pred[t]), 2)
            row["ridge_pred"] = round(float(ridge_pred[t]), 2)
            row["rf_pred"] = round(float(rf_pred[t]), 2)
            row["hgb_pred"] = round(h_val, 2)
            row["ci_lower"] = round(max(0.0, h_val - ci_half), 2)
            row["ci_upper"] = round(h_val + ci_half, 2)
        series.append(row)

    best_baseline = min(models_summary[0]["mae"], models_summary[1]["mae"])
    best_ml = min(models_summary[2]["mae"], models_summary[3]["mae"], models_summary[4]["mae"])
    best_ml_model = min(models_summary[2:], key=lambda m: m["mae"])
    best_base_model = min(models_summary[:2], key=lambda m: m["mae"])
    beats_baseline = best_ml < best_baseline

    if beats_baseline:
        verdict = (
            f"{best_ml_model['name']} outperformed the {best_base_model['name']} on the held-out {test_weeks}-week "
            f"test window (MAE {best_ml_model['mae']:,.2f} vs {best_base_model['mae']:,.2f})."
        )
    else:
        verdict = (
            f"Honest evaluation: {best_base_model['name']} achieved lower MAE ({best_base_model['mae']:,.2f}) than the best "
            f"trained ML model ({best_ml_model['name']}, MAE {best_ml_model['mae']:,.2f}) on the held-out {test_weeks}-week "
            f"Q4 test window, reflecting high wholesale order volatility."
        )

    return {
        "target": target_col,
        "artifact_path": str(artifact_path.relative_to(DATA_DIR.parent)),
        "split": {
            "total_feature_weeks": n_rows,
            "train_weeks": split_idx,
            "test_weeks": test_weeks,
            "train_range": f"{train_df['WeekStart'].iloc[0]} -> {train_df['WeekStart'].iloc[-1]}",
            "test_range": f"{test_df['WeekStart'].iloc[0]} -> {test_df['WeekStart'].iloc[-1]}",
            "leakage_guard": "Strictly chronological split; all lag/rolling features shifted by >=1 week; zero random shuffling.",
        },
        "features": FEATURE_COLS,
        "feature_importances": importances,
        "models": models_summary,
        "beats_baseline": beats_baseline,
        "verdict": verdict,
        "series": series,
    }


def _train_isolation_forest(full_weeks: pd.DataFrame) -> dict:
    """Train a local Isolation Forest on multivariate weekly behavioral features."""
    iso_features = ["net_value_gbp", "cancel_rate_pct", "invoices", "aov_gbp", "wow_pct"]
    X = full_weeks[iso_features].to_numpy(dtype=float)

    scaler = StandardScaler()
    X_s = scaler.fit_transform(X)

    iso = IsolationForest(
        n_estimators=200,
        contamination=0.06,
        random_state=42,
        n_jobs=1,
    )
    preds = iso.fit_predict(X_s)  # -1 = anomaly, 1 = normal
    scores = iso.decision_function(X_s)  # lower = more anomalous

    artifact_path = MODELS_DIR / "isolation_forest_weekly.joblib"
    joblib.dump(
        {
            "features": iso_features,
            "scaler": scaler,
            "model": iso,
        },
        artifact_path,
    )

    anomalies = []
    for i, pred in enumerate(preds):
        if pred == -1:
            r = full_weeks.iloc[i]
            anomalies.append(
                {
                    "week": str(r["WeekStart"]),
                    "anomaly_score": round(float(scores[i]), 4),
                    "net_value_gbp": round(float(r["net_value_gbp"]), 2),
                    "cancel_rate_pct": round(float(r["cancel_rate_pct"]), 2),
                    "invoices": int(r["invoices"]),
                    "aov_gbp": round(float(r["aov_gbp"]), 2),
                    "wow_pct": round(float(r["wow_pct"]), 1),
                }
            )
    anomalies.sort(key=lambda a: a["anomaly_score"])

    return {
        "artifact_path": str(artifact_path.relative_to(DATA_DIR.parent)),
        "algorithm": "IsolationForest (200 trees, contamination=0.06)",
        "features": iso_features,
        "weeks_evaluated": int(len(full_weeks)),
        "anomaly_count": len(anomalies),
        "anomalies": anomalies,
    }


def train_all_models(force: bool = False) -> dict:
    """Train all local forecasting and anomaly detection models and persist artifacts."""
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    if not force and MANIFEST_PATH.exists():
        with MANIFEST_PATH.open("r", encoding="utf-8") as fh:
            return json.load(fh)

    if not CLEAN_PARQUET_PATH.exists():
        run_pipeline(force=False)

    logger.info("Loading cleaned Parquet for local ML training...")
    df = pd.read_parquet(CLEAN_PARQUET_PATH)
    df["InvoiceDate"] = pd.to_datetime(df["InvoiceDate"])
    full_weeks = _prepare_weekly_frame(df)

    net_val_res = _train_forecast_target(full_weeks, "net_value_gbp", test_weeks=12)
    units_res = _train_forecast_target(full_weeks, "units_net", test_weeks=12)
    iso_res = _train_isolation_forest(full_weeks)

    manifest = {
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "dataset": "data/processed/transactions_clean.parquet",
        "external_ai_apis_used": False,
        "forecast_targets": {
            "net_value_gbp": net_val_res,
            "units_net": units_res,
        },
        "isolation_forest": iso_res,
    }

    with MANIFEST_PATH.open("w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2)

    logger.info("Local ML training complete. Manifest saved to %s", MANIFEST_PATH)
    return manifest


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    res = train_all_models(force=True)
    print(json.dumps(res["forecast_targets"]["net_value_gbp"]["models"], indent=2))
    print("Isolation Forest anomalies:", res["isolation_forest"]["anomaly_count"])
