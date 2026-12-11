"""Isolated Analytics & Per-Store Machine Learning for Connected Live Stores.

Strictly enforces (tenant_id, store_id) isolation on all SQL queries and ML artifacts.
Never mixes data or models between tenants or stores.
"""

from __future__ import annotations

import csv
import io
import json
import pickle
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from sklearn.ensemble import HistGradientBoostingRegressor, IsolationForest, RandomForestRegressor
from sklearn.metrics import mean_absolute_error, root_mean_squared_error

from backend.integrations.db import INTEGRATIONS_DIR, get_db, query_dataframe, utcnow_iso

LIVE_MODELS_DIR = INTEGRATIONS_DIR / "models"
RETRAIN_ORDER_THRESHOLD = 25

LIVE_LIMITATIONS = [
    "Live store analytics reflect synchronized order, product, and customer records up to the latest sync timestamp.",
    "Sales (Amount Paid) is NOT profit: operating expenses, shipping costs, taxes, and supplier COGS are not modeled.",
    "No warehouse stock-on-hand or supplier lead times: expected demand cannot prescribe exact reorder quantities.",
    "Cancelled and fully refunded orders contribute ₹0 to completed sales; partial refunds are deducted from Amount Paid.",
]

LIVE_METRIC_DEFS = {
    "net_transaction_value": {
        "label": "Total Sales (Amount Paid)",
        "unit": "INR (₹)",
        "definition": "Money received from non-cancelled orders after discounts and refunds. Cancelled and fully refunded orders contribute ₹0.",
    },
    "gross_sales_value": {
        "label": "Total Before Discount",
        "unit": "INR (₹)",
        "definition": "Item total before discounts across non-cancelled orders.",
    },
    "units_sold": {
        "label": "Items Bought",
        "unit": "Units",
        "definition": "Total item quantity across non-cancelled orders.",
    },
    "average_order_value": {
        "label": "Average Order Value",
        "unit": "INR (₹) / Order",
        "definition": "Amount Paid divided by non-cancelled orders.",
    },
    "cancellation_rate": {
        "label": "Cancelled & Refunded Share",
        "unit": "% of All Orders",
        "definition": "Percentage of placed orders that were cancelled or fully refunded.",
    },
}


def _load_store_frames(tenant_id: str, store_id: str) -> tuple[dict[str, Any], pd.DataFrame, pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    with get_db() as conn:
        store = conn.execute(
            "SELECT * FROM store_connections WHERE id = ? AND tenant_id = ?",
            (store_id, tenant_id),
        ).fetchone()
        if not store:
            raise ValueError("Store not found in this workspace.")
        store_d = dict(store)

        orders = query_dataframe(
            conn,
            "SELECT * FROM live_orders WHERE tenant_id = ? AND store_id = ?",
            (tenant_id, store_id),
        )
        items = query_dataframe(
            conn,
            "SELECT * FROM live_order_items WHERE tenant_id = ? AND store_id = ?",
            (tenant_id, store_id),
        )
        products = query_dataframe(
            conn,
            "SELECT * FROM live_products WHERE tenant_id = ? AND store_id = ?",
            (tenant_id, store_id),
        )
        customers = query_dataframe(
            conn,
            "SELECT * FROM live_customers WHERE tenant_id = ? AND store_id = ?",
            (tenant_id, store_id),
        )

    if not orders.empty:
        orders["order_dt"] = pd.to_datetime(orders["order_date"], errors="coerce", utc=True).dt.tz_localize(None)
        orders["is_cancelled_or_refunded"] = orders["order_status"].isin(["Cancelled", "Refunded"])
        if not customers.empty:
            cust_map = customers[["source_customer_id", "city", "country"]].drop_duplicates("source_customer_id")
            orders = orders.merge(cust_map, on="source_customer_id", how="left")
        else:
            orders["city"] = "Unknown"
            orders["country"] = "Unknown"
        orders["city"] = orders["city"].fillna("Unknown")
        orders["country"] = orders["country"].fillna("Unknown")

        if not items.empty:
            units_by_ord = items.groupby("source_order_id")["quantity"].sum().rename("units")
            orders = orders.join(units_by_ord, on="source_order_id")
        if "units" not in orders.columns:
            orders["units"] = 0
        orders["units"] = orders["units"].fillna(0).astype(int)

    if not items.empty and not products.empty:
        prod_map = products[["source_product_id", "category"]].drop_duplicates("source_product_id")
        items = items.merge(prod_map, on="source_product_id", how="left")
        items["category"] = items["category"].fillna("General")
    elif not items.empty:
        items["category"] = "General"

    return store_d, orders, items, products, customers


def _filter_orders(
    orders: pd.DataFrame,
    start_date: str | None = None,
    end_date: str | None = None,
    country: str | None = None,
    stock_code: str | None = None,
    items: pd.DataFrame | None = None,
) -> pd.DataFrame:
    if orders.empty:
        return orders
    df = orders
    if start_date:
        df = df[df["order_dt"] >= pd.to_datetime(start_date)]
    if end_date:
        df = df[df["order_dt"] <= pd.to_datetime(end_date) + pd.Timedelta(days=1) - pd.Timedelta(seconds=1)]
    if country and country.lower() != "all":
        df = df[df["city"] == country]
    if stock_code and stock_code.lower() != "all" and items is not None and not items.empty:
        matching_orders = set(items.loc[items["source_product_id"] == stock_code, "source_order_id"])
        df = df[df["source_order_id"].isin(matching_orders)]
    return df


def _safe_mape(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    mask = np.abs(y_true) > 1e-6
    if not mask.any():
        return 0.0
    return float(np.mean(np.abs((y_true[mask] - y_pred[mask]) / y_true[mask])) * 100.0)


def _train_store_models(tenant_id: str, store_id: str) -> dict[str, Any]:
    """Train isolated per-store ML models strictly on (tenant_id, store_id) records."""
    store_d, orders, items, products, _ = _load_store_frames(tenant_id, store_id)
    total_orders = len(orders)
    if orders.empty:
        return {
            "data_sufficient": False,
            "limitation_reason": "No orders synchronized yet. Connect and import historical orders first.",
            "training_orders_count": 0,
        }

    comp = orders[~orders["is_cancelled_or_refunded"]].copy()
    if len(comp) < 15:
        return {
            "data_sufficient": False,
            "limitation_reason": f"Only {len(comp)} completed orders found. At least 15 completed orders across 28+ days are required for reliable ML training.",
            "training_orders_count": total_orders,
        }

    comp["date"] = comp["order_dt"].dt.floor("D")
    daily = (
        comp.groupby("date")
        .agg(net_sales=("net_amount", "sum"), orders=("source_order_id", "count"), units=("units", "sum"))
        .sort_index()
    )
    all_days = pd.date_range(daily.index.min(), daily.index.max(), freq="D")
    daily = daily.reindex(all_days, fill_value=0.0)
    if len(daily) < 28:
        return {
            "data_sufficient": False,
            "limitation_reason": f"Only {len(daily)} days of store history imported. At least 28 days are required before generating sales forecasts.",
            "training_orders_count": total_orders,
        }

    # Build daily time-series features with strictly chronological split
    df_feat = pd.DataFrame({"ds": daily.index, "y": daily["net_sales"].values})
    df_feat["dow"] = df_feat["ds"].dt.dayofweek
    df_feat["is_weekend"] = (df_feat["dow"] >= 5).astype(int)
    df_feat["month"] = df_feat["ds"].dt.month
    df_feat["lag_1"] = df_feat["y"].shift(1)
    df_feat["lag_7"] = df_feat["y"].shift(7)
    df_feat["roll_7"] = df_feat["y"].shift(1).rolling(7, min_periods=1).mean()
    df_feat["roll_14"] = df_feat["y"].shift(1).rolling(14, min_periods=1).mean()
    df_feat = df_feat.dropna().reset_index(drop=True)

    feature_cols = ["dow", "is_weekend", "month", "lag_1", "lag_7", "roll_7", "roll_14"]
    split_idx = max(14, int(len(df_feat) * 0.75))
    if split_idx >= len(df_feat) - 3:
        split_idx = max(7, len(df_feat) - 7)

    train_df = df_feat.iloc[:split_idx]
    test_df = df_feat.iloc[split_idx:]

    y_train, y_test = train_df["y"].values, test_df["y"].values
    X_train, X_test = train_df[feature_cols].values, test_df[feature_cols].values

    baseline_pred = test_df["lag_7"].values
    hgbr = HistGradientBoostingRegressor(max_iter=80, max_depth=4, learning_rate=0.06, min_samples_leaf=3, random_state=42)
    hgbr.fit(X_train, y_train)
    hgbr_pred = np.clip(hgbr.predict(X_test), 0, None)

    rf = RandomForestRegressor(n_estimators=80, max_depth=6, random_state=42)
    rf.fit(X_train, y_train)
    rf_pred = np.clip(rf.predict(X_test), 0, None)

    metrics = {
        "Seasonal Naive (7-day)": {
            "mae": round(float(mean_absolute_error(y_test, baseline_pred)), 2),
            "rmse": round(float(root_mean_squared_error(y_test, baseline_pred)), 2),
            "mape_pct": round(_safe_mape(y_test, baseline_pred), 2),
        },
        "Manchester United (HGBR)": {
            "mae": round(float(mean_absolute_error(y_test, hgbr_pred)), 2),
            "rmse": round(float(root_mean_squared_error(y_test, hgbr_pred)), 2),
            "mape_pct": round(_safe_mape(y_test, hgbr_pred), 2),
        },
        "Random Forest": {
            "mae": round(float(mean_absolute_error(y_test, rf_pred)), 2),
            "rmse": round(float(root_mean_squared_error(y_test, rf_pred)), 2),
            "mape_pct": round(_safe_mape(y_test, rf_pred), 2),
        },
    }

    # Future 14-day iterative forecast using HGBR fitted on full history
    full_hgbr = HistGradientBoostingRegressor(max_iter=80, max_depth=4, learning_rate=0.06, min_samples_leaf=3, random_state=42)
    full_hgbr.fit(df_feat[feature_cols].values, df_feat["y"].values)
    resid_std = float(np.std(y_test - hgbr_pred)) if len(y_test) > 1 else float(np.std(df_feat["y"].values) * 0.15)

    history = list(daily["net_sales"].values)
    last_date = daily.index.max()
    future_rows = []
    for step in range(1, 15):
        f_date = last_date + pd.Timedelta(days=step)
        dow = f_date.dayofweek
        row_x = np.array([[
            dow,
            1 if dow >= 5 else 0,
            f_date.month,
            history[-1],
            history[-7] if len(history) >= 7 else history[0],
            float(np.mean(history[-7:])),
            float(np.mean(history[-14:])),
        ]])
        pred = max(0.0, float(full_hgbr.predict(row_x)[0]))
        history.append(pred)
        future_rows.append(
            {
                "period": f_date.strftime("%Y-%m-%d"),
                "actual": None,
                "predicted": round(pred, 2),
                "lower": round(max(0.0, pred - 1.28 * resid_std), 2),
                "upper": round(pred + 1.28 * resid_std, 2),
                "split": "future",
            }
        )

    series = []
    for i, row in train_df.iterrows():
        series.append({"period": row["ds"].strftime("%Y-%m-%d"), "actual": round(float(row["y"]), 2), "predicted": None, "split": "train"})
    for idx_pos, (_, row) in enumerate(test_df.iterrows()):
        series.append({
            "period": row["ds"].strftime("%Y-%m-%d"),
            "actual": round(float(row["y"]), 2),
            "predicted": round(float(hgbr_pred[idx_pos]), 2),
            "baseline": round(float(baseline_pred[idx_pos]), 2),
            "split": "test",
        })
    series.extend(future_rows)

    # IsolationForest on daily store metrics
    orders["day"] = orders["order_dt"].dt.floor("D")
    daily_all = orders.groupby("day").agg(
        net_sales=("net_amount", "sum"),
        orders=("source_order_id", "count"),
        cancelled=("is_cancelled_or_refunded", "sum"),
    )
    daily_all["cancel_rate"] = np.where(daily_all["orders"] > 0, daily_all["cancelled"] / daily_all["orders"] * 100.0, 0.0)
    daily_all["aov"] = np.where(daily_all["orders"] > 0, daily_all["net_sales"] / daily_all["orders"], 0.0)
    iso = IsolationForest(contamination=min(0.1, max(0.02, 3.0 / max(len(daily_all), 10))), random_state=42)
    iso_feats = daily_all[["net_sales", "cancel_rate", "orders", "aov"]].fillna(0.0)
    daily_all["is_anom"] = iso.fit_predict(iso_feats) == -1
    daily_all["score"] = -iso.score_samples(iso_feats)

    anomalies = []
    for day_dt, r in daily_all[daily_all["is_anom"]].sort_values("score", ascending=False).head(8).iterrows():
        anomalies.append(
            {
                "period": day_dt.strftime("%Y-%m-%d"),
                "anomaly_score": round(float(r["score"]), 3),
                "net_sales_gbp": round(float(r["net_sales"]), 2),
                "cancellation_rate_pct": round(float(r["cancel_rate"]), 1),
                "orders": int(r["orders"]),
                "aov_gbp": round(float(r["aov"]), 2),
            }
        )

    # Product demand trends (recent half vs prior half)
    prod_trends = []
    if not items.empty:
        comp_items = items.merge(comp[["source_order_id", "order_dt"]], on="source_order_id", how="inner")
        mid_dt = comp["order_dt"].min() + (comp["order_dt"].max() - comp["order_dt"].min()) / 2
        recent_u = comp_items[comp_items["order_dt"] >= mid_dt].groupby("source_product_id")["quantity"].sum()
        prior_u = comp_items[comp_items["order_dt"] < mid_dt].groupby("source_product_id")["quantity"].sum()
        names = comp_items.groupby("source_product_id")["product_name"].first()
        cats = comp_items.groupby("source_product_id")["category"].first()
        for pid in names.index:
            r_val = int(recent_u.get(pid, 0))
            p_val = int(prior_u.get(pid, 0))
            chg = round((r_val - p_val) / max(p_val, 1) * 100.0, 1)
            prod_trends.append(
                {
                    "product_id": pid,
                    "product_name": str(names[pid]),
                    "category": str(cats.get(pid, "General")),
                    "recent_units": r_val,
                    "prior_units": p_val,
                    "growth_pct": chg,
                    "predicted_next_30d_units": max(0, int(round(r_val * (1.0 + np.clip(chg / 200.0, -0.35, 0.35))))),
                }
            )
    growing = sorted([p for p in prod_trends if p["growth_pct"] >= 0], key=lambda x: x["growth_pct"], reverse=True)[:8]
    declining = sorted([p for p in prod_trends if p["growth_pct"] < 0], key=lambda x: x["growth_pct"])[:8]

    # Save versioned model artifact isolated to (tenant_id, store_id)
    with get_db() as conn:
        last_ver = conn.execute(
            "SELECT COALESCE(MAX(model_version), 0) AS max_ver FROM store_ml_models WHERE tenant_id = ? AND store_id = ?",
            (tenant_id, store_id),
        ).fetchone()["max_ver"]
        next_ver = int(last_ver) + 1

    model_dir = LIVE_MODELS_DIR / tenant_id / store_id / f"v{next_ver}"
    model_dir.mkdir(parents=True, exist_ok=True)
    artifact_path = model_dir / "model_bundle.pkl"
    bundle = {
        "data_sufficient": True,
        "model_name": f"Manchester United (Live Store v{next_ver})",
        "tenant_id": tenant_id,
        "store_id": store_id,
        "store_name": store_d["store_name"],
        "model_version": next_ver,
        "trained_at": utcnow_iso(),
        "training_orders_count": total_orders,
        "train_period": f"{train_df['ds'].min().strftime('%Y-%m-%d')} to {train_df['ds'].max().strftime('%Y-%m-%d')}",
        "test_period": f"{test_df['ds'].min().strftime('%Y-%m-%d')} to {test_df['ds'].max().strftime('%Y-%m-%d')}",
        "features": feature_cols,
        "metrics": metrics,
        "series": series,
        "anomalies": anomalies,
        "growing_products": growing,
        "declining_products": declining,
        "hgbr_model": full_hgbr,
        "rf_model": rf,
        "iso_model": iso,
    }
    with open(artifact_path, "wb") as f:
        pickle.dump(bundle, f)

    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO store_ml_models (id, tenant_id, store_id, model_version, trained_at, training_orders_count, metrics_json, artifact_path)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (str(uuid.uuid4()), tenant_id, store_id, next_ver, bundle["trained_at"], total_orders, json.dumps(metrics), str(artifact_path)),
        )
    return bundle


def maybe_retrain_store_models(tenant_id: str, store_id: str, *, force: bool = False) -> dict[str, Any]:
    """Threshold-based retraining: never retrain on every single order."""
    with get_db() as conn:
        current_orders = conn.execute(
            "SELECT COUNT(*) AS cnt FROM live_orders WHERE tenant_id = ? AND store_id = ?",
            (tenant_id, store_id),
        ).fetchone()["cnt"]
        latest = conn.execute(
            "SELECT * FROM store_ml_models WHERE tenant_id = ? AND store_id = ? ORDER BY model_version DESC LIMIT 1",
            (tenant_id, store_id),
        ).fetchone()
    if latest and not force:
        delta = current_orders - int(latest["training_orders_count"])
        if delta < RETRAIN_ORDER_THRESHOLD:
            p = Path(latest["artifact_path"])
            if p.exists():
                with open(p, "rb") as f:
                    return pickle.load(f)
    return _train_store_models(tenant_id, store_id)


def _load_latest_bundle(tenant_id: str, store_id: str) -> dict[str, Any]:
    with get_db() as conn:
        latest = conn.execute(
            "SELECT artifact_path FROM store_ml_models WHERE tenant_id = ? AND store_id = ? ORDER BY model_version DESC LIMIT 1",
            (tenant_id, store_id),
        ).fetchone()
    if latest:
        p = Path(latest["artifact_path"])
        if p.exists():
            with open(p, "rb") as f:
                return pickle.load(f)
    return _train_store_models(tenant_id, store_id)


# ---------------------------------------------------------------------------
# PUBLIC ANALYTICAL ENDPOINTS FOR LIVE STORES
# ---------------------------------------------------------------------------

def get_live_filters(tenant_id: str, store_id: str) -> dict[str, Any]:
    _, orders, items, products, _ = _load_store_frames(tenant_id, store_id)
    if orders.empty:
        return {"date_min": "2025-01-01", "date_max": "2025-12-31", "countries": [], "products": []}
    cities = sorted([c for c in orders["city"].dropna().unique().tolist() if c])
    prod_list = []
    if not items.empty:
        comp_ids = set(orders.loc[~orders["is_cancelled_or_refunded"], "source_order_id"])
        p_agg = (
            items[items["source_order_id"].isin(comp_ids)]
            .groupby(["source_product_id", "product_name"])["line_total"]
            .sum()
            .reset_index()
            .sort_values("line_total", ascending=False)
        )
        prod_list = [
            {"stock_code": r["source_product_id"], "description": r["product_name"], "net_value_gbp": round(float(r["line_total"]), 2)}
            for _, r in p_agg.iterrows()
        ]
    elif not products.empty:
        prod_list = [
            {"stock_code": r["source_product_id"], "description": r["product_name"], "net_value_gbp": float(r["unit_price"])}
            for _, r in products.iterrows()
        ]
    return {
        "date_min": orders["order_dt"].min().strftime("%Y-%m-%d"),
        "date_max": orders["order_dt"].max().strftime("%Y-%m-%d"),
        "countries": cities,
        "products": prod_list,
    }


def get_live_overview(
    tenant_id: str,
    store_id: str,
    start_date: str | None = None,
    end_date: str | None = None,
    country: str | None = None,
    stock_code: str | None = None,
    granularity: str = "monthly",
) -> dict[str, Any]:
    store_d, orders, items, products, customers = _load_store_frames(tenant_id, store_id)
    filtered = _filter_orders(orders, start_date, end_date, country, stock_code, items)
    if filtered.empty:
        return {
            "empty": True,
            "kpis": {
                "net_transaction_value": 0, "gross_sales_value": 0, "cancellation_value": 0,
                "units_sold": 0, "units_gross": 0, "invoice_count": 0, "cancellation_invoices": 0,
                "average_order_value": 0, "active_products": 0, "identified_customers": 0,
                "unattributed_rows": 0, "unattributed_pct": 0, "cancellation_rate": 0, "row_count": 0,
            },
            "metric_definitions": LIVE_METRIC_DEFS,
            "trend": [], "top_products": [], "countries": [],
            "data_quality": {"overall_score": 100.0, "formula_description": "No orders synchronized in selected range yet.", "components": []},
            "limitations": LIVE_LIMITATIONS,
        }

    comp = filtered[~filtered["is_cancelled_or_refunded"]]
    canc = filtered[filtered["is_cancelled_or_refunded"]]

    net_sales = float(comp["net_amount"].sum())
    gross_sales = float(comp["gross_amount"].sum())
    cancel_val = float(canc["gross_amount"].sum())
    units_net = int(comp["units"].sum())
    comp_count = int(len(comp))
    canc_count = int(len(canc))
    aov = round(net_sales / comp_count, 2) if comp_count > 0 else 0.0
    cancel_rate = round(canc_count / max(len(filtered), 1) * 100.0, 2)

    comp_ids = set(comp["source_order_id"])
    comp_items = items[items["source_order_id"].isin(comp_ids)] if not items.empty else pd.DataFrame()
    if stock_code and stock_code.lower() != "all" and not comp_items.empty:
        comp_items = comp_items[comp_items["source_product_id"] == stock_code]

    # Trend
    fmt = "%Y-%m-%d" if granularity == "daily" else "%Y-%m"
    comp_copy = comp.copy()
    comp_copy["period"] = comp_copy["order_dt"].dt.strftime(fmt)
    canc_copy = canc.copy()
    canc_copy["period"] = canc_copy["order_dt"].dt.strftime(fmt)
    tr_comp = comp_copy.groupby("period").agg(
        net_value_gbp=("net_amount", "sum"),
        gross_value_gbp=("gross_amount", "sum"),
        units_net=("units", "sum"),
        invoices=("source_order_id", "count"),
    )
    tr_canc = canc_copy.groupby("period")["gross_amount"].sum().rename("cancel_value_gbp")
    tr = tr_comp.join(tr_canc, how="left").fillna(0.0).sort_index().reset_index()
    trend = [
        {
            "period": r["period"],
            "net_value_gbp": round(float(r["net_value_gbp"]), 2),
            "gross_value_gbp": round(float(r["gross_value_gbp"]), 2),
            "cancel_value_gbp": round(float(r["cancel_value_gbp"]), 2),
            "units_net": int(r["units_net"]),
            "invoices": int(r["invoices"]),
        }
        for _, r in tr.iterrows()
    ]

    top_products = []
    if not comp_items.empty:
        tp = (
            comp_items.groupby(["source_product_id", "product_name"])
            .agg(
                net_value_gbp=("line_total", "sum"),
                units_net=("quantity", "sum"),
                invoices=("source_order_id", "nunique"),
                avg_unit_price=("unit_price", "mean"),
            )
            .reset_index()
            .sort_values("net_value_gbp", ascending=False)
            .head(15)
        )
        top_products = [
            {
                "stock_code": r["source_product_id"],
                "description": r["product_name"],
                "net_value_gbp": round(float(r["net_value_gbp"]), 2),
                "gross_value_gbp": round(float(r["net_value_gbp"]), 2),
                "cancel_value_gbp": 0.0,
                "units_net": int(r["units_net"]),
                "invoices": int(r["invoices"]),
                "avg_unit_price": round(float(r["avg_unit_price"]), 2),
            }
            for _, r in tp.iterrows()
        ]

    city_agg = (
        comp.groupby("city")
        .agg(
            net_value_gbp=("net_amount", "sum"),
            units_net=("units", "sum"),
            invoices=("source_order_id", "count"),
            identified_customers=("source_customer_id", "nunique"),
        )
        .reset_index()
        .sort_values("net_value_gbp", ascending=False)
    )
    countries = [
        {
            "country": r["city"],
            "net_value_gbp": round(float(r["net_value_gbp"]), 2),
            "share_pct": round(float(r["net_value_gbp"]) / max(net_sales, 1.0) * 100.0, 2),
            "units_net": int(r["units_net"]),
            "invoices": int(r["invoices"]),
            "identified_customers": int(r["identified_customers"]),
        }
        for _, r in city_agg.iterrows()
    ]

    unattributed = int(filtered["source_customer_id"].isna().sum())
    dq = get_live_truth_engine(tenant_id, store_id)["data_quality"]

    return {
        "empty": False,
        "store_meta": {
            "store_id": store_id,
            "store_name": store_d["store_name"],
            "platform": store_d["platform"],
            "last_sync_at": store_d["last_sync_at"],
        },
        "kpis": {
            "net_transaction_value": round(net_sales, 2),
            "gross_sales_value": round(gross_sales, 2),
            "cancellation_value": round(cancel_val, 2),
            "units_sold": units_net,
            "units_gross": int(filtered["units"].sum()),
            "invoice_count": comp_count,
            "cancellation_invoices": canc_count,
            "average_order_value": aov,
            "active_products": int(comp_items["source_product_id"].nunique()) if not comp_items.empty else len(products),
            "identified_customers": int(comp["source_customer_id"].dropna().nunique()),
            "unattributed_rows": unattributed,
            "unattributed_pct": round(unattributed / max(len(filtered), 1) * 100.0, 2),
            "cancellation_rate": cancel_rate,
            "row_count": int(len(filtered)),
        },
        "metric_definitions": LIVE_METRIC_DEFS,
        "trend": trend,
        "top_products": top_products,
        "countries": countries,
        "data_quality": dq,
        "limitations": LIVE_LIMITATIONS,
    }


def get_live_truth_engine(tenant_id: str, store_id: str) -> dict[str, Any]:
    store_d, orders, items, products, customers = _load_store_frames(tenant_id, store_id)
    total_orders = len(orders)
    if total_orders == 0:
        dq_score = 100.0
        comp_sales = 0.0
        gross_all = 0.0
        canc_count = 0
        canc_val = 0.0
        missing_cust = 0
        date_min = "N/A"
        date_max = "N/A"
    else:
        comp = orders[~orders["is_cancelled_or_refunded"]]
        canc = orders[orders["is_cancelled_or_refunded"]]
        comp_sales = round(float(comp["net_amount"].sum()), 2)
        gross_all = round(float(orders["gross_amount"].sum()), 2)
        canc_count = int(len(canc))
        canc_val = round(float(canc["gross_amount"].sum()), 2)
        missing_cust = int(orders["source_customer_id"].isna().sum())
        cust_cov = (total_orders - missing_cust) / total_orders * 100.0
        non_canc_pct = (total_orders - canc_count) / total_orders * 100.0
        dq_score = round(0.5 * cust_cov + 0.5 * non_canc_pct, 1)
        date_min = orders["order_dt"].min().strftime("%Y-%m-%d")
        date_max = orders["order_dt"].max().strftime("%Y-%m-%d")

    return {
        "generated_at": utcnow_iso(),
        "raw_meta": {
            "archive_name": f"{store_d['store_name']} ({store_d['platform'].title()} Live Sync)",
            "archive_bytes": 0,
            "raw_total_rows": total_orders,
            "date_min": date_min,
            "date_max": date_max,
            "sheets": [
                {
                    "sheet": "orders",
                    "rows": total_orders,
                    "date_min": date_min,
                    "date_max": date_max,
                    "missing_customer_id": missing_cust,
                    "missing_description": 0,
                }
            ],
        },
        "data_quality": {
            "overall_score": dq_score,
            "formula_description": "50% Customer ID Coverage + 50% Non-Cancelled Order Rate across synchronized store orders.",
            "components": [
                {"name": "Customer ID Coverage", "weight": 0.5, "score": round((total_orders - missing_cust) / max(total_orders, 1) * 100.0, 1), "detail": f"{missing_cust} guest orders without Customer ID"},
                {"name": "Completed Order Rate", "weight": 0.5, "score": round((total_orders - canc_count) / max(total_orders, 1) * 100.0, 1), "detail": f"{canc_count} cancelled or fully refunded orders excluded from sales"},
            ],
        },
        "audit_steps": [
            {
                "rule_id": "LIVE-01",
                "title": "Exclude Cancelled & Fully Refunded Orders",
                "description": "Orders marked Cancelled or Refunded are excluded from completed sales so cancelled revenue is never counted.",
                "rows_affected": canc_count,
                "value_impact_gbp": -canc_val,
                "action": "Excluded from Amount Paid",
            },
            {
                "rule_id": "LIVE-02",
                "title": "Deduct Discounts & Partial Refunds",
                "description": "Order discounts and partial refunds are subtracted from Total Before Discount to compute true Amount Paid.",
                "rows_affected": total_orders - canc_count,
                "value_impact_gbp": round(comp_sales - gross_all + canc_val, 2),
                "action": "Netted accurately",
            },
        ],
        "before_after": [
            {"metric": "Total Sales / Amount Paid", "raw_value": gross_all, "clean_value": comp_sales, "product_only_value": comp_sales, "delta_raw_to_clean": round(comp_sales - gross_all, 2), "unit": "INR (₹)"},
            {"metric": "Order Count", "raw_value": float(total_orders), "clean_value": float(total_orders - canc_count), "product_only_value": float(total_orders - canc_count), "delta_raw_to_clean": float(-canc_count), "unit": "Orders"},
        ],
        "reversal_example": {
            "title": "Why Cleaning Changes Your Sales Number",
            "explanation": f"Raw gross orders total ₹{gross_all:,.2f}, but after excluding {canc_count} cancelled/refunded orders and deducting discounts/partial refunds, true Amount Paid is ₹{comp_sales:,.2f}.",
            "product_stock_code": "LIVE",
            "product_name": store_d["store_name"],
            "raw_total_gbp": gross_all,
            "clean_net_gbp": comp_sales,
        },
    }


def investigate_live_root_cause(
    tenant_id: str,
    store_id: str,
    period_a_start: str | None = None,
    period_a_end: str | None = None,
    period_b_start: str | None = None,
    period_b_end: str | None = None,
    country: str | None = None,
    stock_code: str | None = None,
) -> dict[str, Any]:
    _, orders, items, _, _ = _load_store_frames(tenant_id, store_id)
    if orders.empty:
        return {"empty": True, "summary": {"net_delta_gbp": 0, "pct_change": 0, "period_a_net": 0, "period_b_net": 0, "headline": "No orders synchronized yet."}, "decomposition": {"volume_effect_gbp": 0, "price_effect_gbp": 0, "cancellation_effect_gbp": 0, "net_delta_gbp": 0}, "top_negative_products": [], "top_positive_products": [], "country_contributions": [], "evidence_bullets": [], "next_actions": []}

    min_d, max_d = orders["order_dt"].min(), orders["order_dt"].max()
    mid_d = min_d + (max_d - min_d) / 2
    pa_s = period_a_start or min_d.strftime("%Y-%m-%d")
    pa_e = period_a_end or mid_d.strftime("%Y-%m-%d")
    pb_s = period_b_start or (mid_d + pd.Timedelta(days=1)).strftime("%Y-%m-%d")
    pb_e = period_b_end or max_d.strftime("%Y-%m-%d")

    df_a = _filter_orders(orders, pa_s, pa_e, country, stock_code, items)
    df_b = _filter_orders(orders, pb_s, pb_e, country, stock_code, items)

    comp_a = df_a[~df_a["is_cancelled_or_refunded"]]
    comp_b = df_b[~df_b["is_cancelled_or_refunded"]]
    net_a = float(comp_a["net_amount"].sum())
    net_b = float(comp_b["net_amount"].sum())
    delta = round(net_b - net_a, 2)
    pct = round(delta / max(net_a, 1.0) * 100.0, 1)

    units_a = max(int(comp_a["units"].sum()), 1)
    units_b = int(comp_b["units"].sum())
    price_a = net_a / units_a
    price_b = net_b / max(units_b, 1)
    vol_eff = round((units_b - units_a) * price_a, 2)
    price_eff = round((price_b - price_a) * units_b, 2)
    cancel_a = float(df_a[df_a["is_cancelled_or_refunded"]]["gross_amount"].sum())
    cancel_b = float(df_b[df_b["is_cancelled_or_refunded"]]["gross_amount"].sum())

    top_pos, top_neg = [], []
    if not items.empty:
        ia = items[items["source_order_id"].isin(set(comp_a["source_order_id"]))].groupby(["source_product_id", "product_name"])["line_total"].sum()
        ib = items[items["source_order_id"].isin(set(comp_b["source_order_id"]))].groupby(["source_product_id", "product_name"])["line_total"].sum()
        merged = pd.concat([ia.rename("a"), ib.rename("b")], axis=1).fillna(0.0).reset_index()
        merged["delta"] = merged["b"] - merged["a"]
        for _, r in merged.sort_values("delta", ascending=False).head(5).iterrows():
            if r["delta"] > 0:
                top_pos.append({"stock_code": r["source_product_id"], "description": r["product_name"], "period_a_net": round(float(r["a"]), 2), "period_b_net": round(float(r["b"]), 2), "delta_gbp": round(float(r["delta"]), 2)})
        for _, r in merged.sort_values("delta", ascending=True).head(5).iterrows():
            if r["delta"] < 0:
                top_neg.append({"stock_code": r["source_product_id"], "description": r["product_name"], "period_a_net": round(float(r["a"]), 2), "period_b_net": round(float(r["b"]), 2), "delta_gbp": round(float(r["delta"]), 2)})

    return {
        "empty": False,
        "period_a": {"start": pa_s, "end": pa_e},
        "period_b": {"start": pb_s, "end": pb_e},
        "summary": {
            "period_a_net": round(net_a, 2),
            "period_b_net": round(net_b, 2),
            "net_delta_gbp": delta,
            "pct_change": pct,
            "headline": f"Sales {'increased' if delta >= 0 else 'decreased'} by ₹{abs(delta):,.0f} ({pct:+.1f}%) between {pa_s}–{pa_e} and {pb_s}–{pb_e}.",
        },
        "decomposition": {
            "volume_effect_gbp": vol_eff,
            "price_effect_gbp": price_eff,
            "cancellation_effect_gbp": round(cancel_a - cancel_b, 2),
            "net_delta_gbp": delta,
        },
        "top_positive_products": top_pos,
        "top_negative_products": top_neg,
        "country_contributions": [],
        "evidence_bullets": [
            f"Earlier period ({pa_s} to {pa_e}): ₹{net_a:,.0f} across {len(comp_a)} completed orders.",
            f"Recent period ({pb_s} to {pb_e}): ₹{net_b:,.0f} across {len(comp_b)} completed orders.",
            f"Units changed from {units_a:,} to {units_b:,} (volume impact: ₹{vol_eff:+,.0f}).",
        ],
        "next_actions": [
            "Review top declining products to check whether demand softened or prices changed.",
            "Monitor cancelled and refunded orders to prevent avoidable order drops.",
        ],
    }


def get_live_basket(tenant_id: str, store_id: str, top_n: int = 12) -> dict[str, Any]:
    _, orders, items, _, _ = _load_store_frames(tenant_id, store_id)
    if orders.empty or items.empty:
        return {"rules": [], "summary": {"multi_item_orders": 0, "total_orders": len(orders)}}
    comp_ids = set(orders.loc[~orders["is_cancelled_or_refunded"], "source_order_id"])
    comp_items = items[items["source_order_id"].isin(comp_ids)]
    baskets = comp_items.groupby("source_order_id")["product_name"].apply(lambda s: sorted(set(s.tolist())))
    multi = [b for b in baskets if len(b) >= 2]
    total_baskets = max(len(baskets), 1)

    from collections import Counter
    item_counts = Counter()
    pair_counts = Counter()
    for b in baskets:
        for p in b:
            item_counts[p] += 1
        for i in range(len(b)):
            for j in range(i + 1, len(b)):
                pair_counts[(b[i], b[j])] += 1

    rules = []
    for (a, b), cnt in pair_counts.most_common(top_n):
        support = cnt / total_baskets
        conf = cnt / max(item_counts[a], 1)
        lift = conf / max(item_counts[b] / total_baskets, 1e-6)
        rules.append(
            {
                "antecedent_code": a[:12],
                "antecedent_name": a,
                "consequent_code": b[:12],
                "consequent_name": b,
                "pair_orders": cnt,
                "support_pct": round(support * 100.0, 2),
                "confidence_pct": round(conf * 100.0, 1),
                "lift": round(lift, 2),
            }
        )
    return {"rules": rules, "summary": {"multi_item_orders": len(multi), "total_orders": len(baskets)}}


def run_live_simulation(tenant_id: str, store_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    _, orders, items, _, _ = _load_store_frames(tenant_id, store_id)
    df = _filter_orders(orders, payload.get("start_date"), payload.get("end_date"), payload.get("country"), payload.get("stock_code"), items)
    if df.empty:
        return {"scenario_label": "What-If Scenario", "baseline_net_gbp": 0, "simulated_net_gbp": 0, "delta_gbp": 0, "delta_pct": 0, "assumptions": ["No orders in selected date range."], "limitations": LIVE_LIMITATIONS, "top_contributors": []}

    comp = df[~df["is_cancelled_or_refunded"]]
    base_net = float(comp["net_amount"].sum())
    pct = float(payload.get("volume_change_pct", 10.0))
    sim_net = round(base_net * (1.0 + pct / 100.0), 2)
    return {
        "scenario_label": f"Volume Shift ({pct:+.1f}%)",
        "baseline_net_gbp": round(base_net, 2),
        "simulated_net_gbp": sim_net,
        "delta_gbp": round(sim_net - base_net, 2),
        "delta_pct": pct,
        "assumptions": [
            f"Assumes order volume shifts by {pct:+.1f}% while average order value and discount rate stay constant.",
            "Hypothetical scenario only — not a guaranteed future outcome.",
        ],
        "limitations": LIVE_LIMITATIONS,
        "top_contributors": [],
    }


def get_live_signals(tenant_id: str, store_id: str) -> dict[str, Any]:
    bundle = _load_latest_bundle(tenant_id, store_id)
    anomalies = bundle.get("anomalies", [])
    return {
        "alerts": [
            {
                "id": f"SIG-{idx+1}",
                "period": a["period"],
                "severity": "high" if a["anomaly_score"] > 0.6 else "medium",
                "title": f"Unusual Activity on {a['period']}",
                "metric": "Daily Sales & Cancellations",
                "observed_value": a["net_sales_gbp"],
                "baseline_value": 0.0,
                "deviation_pct": 0.0,
                "explanation": f"Amount Paid ₹{a['net_sales_gbp']:,.0f}, {a['orders']} orders, {a['cancellation_rate_pct']}% cancelled/refunded.",
                "possible_causes": ["Promotional spike, bulk order, or higher cancellations than usual."],
            }
            for idx, a in enumerate(anomalies)
        ],
        "isolation_forest_anomalies": anomalies,
        "methodology": "Local IsolationForest trained on this store's daily Amount Paid, order count, cancellation share, and Average Order Value.",
    }


def get_live_customers(tenant_id: str, store_id: str, country: str | None = None) -> dict[str, Any]:
    _, orders, _, _, customers = _load_store_frames(tenant_id, store_id)
    df = _filter_orders(orders, country=country)
    if df.empty:
        return {"summary": {"identified_customers": 0, "repeat_customers": 0, "repeat_rate_pct": 0, "unattributed_rows": 0, "unattributed_pct": 0}, "segments": [], "frequency_buckets": [], "retention_cohorts": [], "at_risk_customers": [], "limitations": LIVE_LIMITATIONS}

    comp = df[~df["is_cancelled_or_refunded"]]
    ident = comp[comp["source_customer_id"].notna()]
    unattributed = int(comp["source_customer_id"].isna().sum())
    if ident.empty:
        return {"summary": {"identified_customers": 0, "repeat_customers": 0, "repeat_rate_pct": 0, "unattributed_rows": unattributed, "unattributed_pct": 100.0}, "segments": [], "frequency_buckets": [], "retention_cohorts": [], "at_risk_customers": [], "limitations": LIVE_LIMITATIONS}

    ref_dt = ident["order_dt"].max() + pd.Timedelta(days=1)
    rfm = ident.groupby("source_customer_id").agg(
        recency_days=("order_dt", lambda s: int((ref_dt - s.max()).days)),
        frequency=("source_order_id", "count"),
        monetary=("net_amount", "sum"),
        city=("city", "first"),
    ).reset_index()

    if not customers.empty:
        rfm = rfm.merge(customers[["source_customer_id", "customer_name"]].drop_duplicates("source_customer_id"), on="source_customer_id", how="left")
    else:
        rfm["customer_name"] = rfm["source_customer_id"]
    rfm["customer_name"] = rfm["customer_name"].fillna(rfm["source_customer_id"])

    def _seg(row):
        if row["frequency"] >= 3 and row["recency_days"] <= 45:
            return "Loyal Champions"
        if row["frequency"] >= 2:
            return "Repeat Buyers"
        if row["recency_days"] > 60:
            return "At Risk / Lapsed"
        return "Recent First-Time"

    rfm["segment"] = rfm.apply(_seg, axis=1)
    total_cust = len(rfm)
    repeat_cust = int((rfm["frequency"] >= 2).sum())

    segs = (
        rfm.groupby("segment")
        .agg(customers=("source_customer_id", "count"), revenue_gbp=("monetary", "sum"))
        .reset_index()
    )
    segments = [
        {"segment": r["segment"], "customers": int(r["customers"]), "share_pct": round(int(r["customers"]) / max(total_cust, 1) * 100.0, 1), "revenue_gbp": round(float(r["revenue_gbp"]), 2)}
        for _, r in segs.iterrows()
    ]

    at_risk = [
        {
            "customer_id": str(r["customer_name"]),
            "country": str(r["city"]),
            "recency_days": int(r["recency_days"]),
            "frequency": int(r["frequency"]),
            "monetary_gbp": round(float(r["monetary"]), 2),
        }
        for _, r in rfm[rfm["recency_days"] > 45].sort_values("monetary", ascending=False).head(12).iterrows()
    ]

    return {
        "summary": {
            "identified_customers": total_cust,
            "repeat_customers": repeat_cust,
            "repeat_rate_pct": round(repeat_cust / max(total_cust, 1) * 100.0, 1),
            "unattributed_rows": unattributed,
            "unattributed_pct": round(unattributed / max(len(comp), 1) * 100.0, 1),
        },
        "segments": segments,
        "frequency_buckets": [
            {"bucket": "1 Order", "customers": int((rfm["frequency"] == 1).sum())},
            {"bucket": "2 Orders", "customers": int((rfm["frequency"] == 2).sum())},
            {"bucket": "3+ Orders", "customers": int((rfm["frequency"] >= 3).sum())},
        ],
        "retention_cohorts": [],
        "at_risk_customers": at_risk,
        "limitations": LIVE_LIMITATIONS,
    }


def get_live_forecast(tenant_id: str, store_id: str, target: str = "daily") -> dict[str, Any]:
    bundle = _load_latest_bundle(tenant_id, store_id)
    if not bundle.get("data_sufficient", False):
        return {
            "target": target,
            "data_sufficient": False,
            "limitation_reason": bundle.get("limitation_reason", "Insufficient historical orders for forecasting."),
            "model_name": "Insufficient Store History",
            "train_period": "N/A",
            "test_period": "N/A",
            "features": [],
            "metrics": {},
            "series": [],
            "growing_products": [],
            "declining_products": [],
            "limitations": [bundle.get("limitation_reason", "Connect more historical data to unlock ML forecasts."), *LIVE_LIMITATIONS],
        }

    return {
        "target": target,
        "data_sufficient": True,
        "model_name": bundle["model_name"],
        "train_period": bundle["train_period"],
        "test_period": bundle["test_period"],
        "features": bundle["features"],
        "metrics": bundle["metrics"],
        "series": bundle["series"],
        "growing_products": bundle.get("growing_products", []),
        "declining_products": bundle.get("declining_products", []),
        "limitations": LIVE_LIMITATIONS,
    }


def build_live_report(tenant_id: str, store_id: str, start_date: str | None = None, end_date: str | None = None) -> dict[str, Any]:
    store_d, _, _, _, _ = _load_store_frames(tenant_id, store_id)
    ov = get_live_overview(tenant_id, store_id, start_date=start_date, end_date=end_date)
    fc = get_live_forecast(tenant_id, store_id)
    return {
        "generated_at": utcnow_iso(),
        "title": f"RETAILIQ Executive Report — {store_d['store_name']} ({store_d['platform'].title()})",
        "business_question": "Live connected store sales summary, cancellation impact, and expected demand.",
        "scope": {"period_a": {"start": start_date or "All", "end": end_date or "Latest"}, "period_b": {"start": "Latest", "end": "Latest"}, "country": "All", "stock_code": "All"},
        "kpis": ov["kpis"],
        "top_products": ov["top_products"][:10],
        "forecast_metrics": fc.get("metrics", {}),
        "limitations": LIVE_LIMITATIONS,
    }


def export_live_csv(tenant_id: str, store_id: str, start_date: str | None = None, end_date: str | None = None) -> bytes:
    rep = build_live_report(tenant_id, store_id, start_date=start_date, end_date=end_date)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow([rep["title"]])
    w.writerow(["Generated At", rep["generated_at"]])
    w.writerow([])
    w.writerow(["Metric", "Value"])
    for k, v in rep["kpis"].items():
        w.writerow([k, v])
    w.writerow([])
    w.writerow(["Product", "Product Name", "Amount Paid (INR)", "Items Bought", "Orders"])
    for p in rep["top_products"]:
        w.writerow([p["stock_code"], p["description"], p["net_value_gbp"], p["units_net"], p["invoices"]])
    return buf.getvalue().encode("utf-8")


def export_live_pdf(tenant_id: str, store_id: str, start_date: str | None = None, end_date: str | None = None) -> bytes:
    rep = build_live_report(tenant_id, store_id, start_date=start_date, end_date=end_date)
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4)
    styles = getSampleStyleSheet()
    story = [
        Paragraph(rep["title"], styles["Title"]),
        Paragraph(f"Generated: {rep['generated_at']}", styles["Normal"]),
        Spacer(1, 12),
        Paragraph("Key Sales Summary", styles["Heading2"]),
    ]
    rows = [["Metric", "Value"]] + [[str(k), str(v)] for k, v in rep["kpis"].items()]
    t = Table(rows)
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.grey), ("BACKGROUND", (0, 0), (-1, 0), colors.lightgrey)]))
    story.append(t)
    doc.build(story)
    return buf.getvalue()


def answer_live_question(tenant_id: str, store_id: str, question: str) -> dict[str, Any]:
    ov = get_live_overview(tenant_id, store_id)
    k = ov["kpis"]
    q = question.lower()
    if ov["empty"]:
        return {"answer": "No synchronized orders found yet for this store. Run a historical import from Store Connections first.", "bullets": [], "redirect": {"tab": "connections", "label": "Open Store Connections"}}
    if "top" in q or "best" in q or "product" in q:
        top = ov["top_products"][:3]
        bullets = [f"{p['description']}: ₹{p['net_value_gbp']:,.0f} ({p['units_net']} items)" for p in top]
        return {"answer": f"Your top-selling product is {top[0]['description']} with ₹{top[0]['net_value_gbp']:,.0f} in Amount Paid." if top else "No product items recorded yet.", "bullets": bullets, "redirect": {"tab": "overview", "label": "Open Overview"}}
    return {
        "answer": f"Your connected store has ₹{k['net_transaction_value']:,.0f} in Amount Paid across {k['invoice_count']:,} completed orders (Average Order Value: ₹{k['average_order_value']:,.0f}).",
        "bullets": [
            f"Cancelled/refunded orders: {k['cancellation_invoices']} ({k['cancellation_rate']}%).",
            f"Identified customers: {k['identified_customers']}.",
        ],
        "redirect": {"tab": "overview", "label": "Open Overview"},
    }
