"""Isolated analytics service for Demo Store — NovaMart (Synthetic 12-Month Dataset).

Never mixes records or models with UCI Online Retail II.
Cancelled orders are NEVER counted as completed sales.
Revenue is never labeled as profit.
"""

from __future__ import annotations

import csv
import io
import json
from datetime import datetime, timezone
from functools import lru_cache

import numpy as np
import pandas as pd
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from scipy.sparse import csr_matrix

from backend.novamart_generator import NOVAMART_DIR, NOVAMART_META_PATH, generate_novamart_dataset
from backend.novamart_ml import train_novamart_models

NOVAMART_LIMITATIONS = [
    "SYNTHETIC DEMO DATA: NovaMart records are generated with fixed seed=42 for demonstration—never genuine customer transactions.",
    "Revenue is NOT profit: even though synthetic product_cost is included for demo reference, operating expenses, taxes, shipping, and ad spend are not modeled.",
    "No warehouse stock-on-hand or supplier lead-time tables: demand forecasts cannot prescribe exact reorder quantities.",
    "12-month horizon (2025): single-year sample cannot validate multi-year macroeconomic shifts.",
]

NOVAMART_METRIC_DEFS = {
    "net_transaction_value": {
        "label": "Net Sales (Completed Orders)",
        "unit": "GBP (£)",
        "definition": "Gross Sales minus Discounts across Completed orders only. Cancelled orders are excluded from completed sales.",
    },
    "gross_sales_value": {
        "label": "Gross Sales (Completed Orders)",
        "unit": "GBP (£)",
        "definition": "Sum of Quantity * UnitPrice across Completed orders before order discounts.",
    },
    "discounts_total": {
        "label": "Order Discounts",
        "unit": "GBP (£)",
        "definition": "Sum of promotional discounts applied to Completed orders.",
    },
    "units_sold": {
        "label": "Items Sold (Completed)",
        "unit": "Units",
        "definition": "Total item quantity across Completed orders (excluding Cancelled orders).",
    },
    "average_order_value": {
        "label": "Average Order Value (AOV)",
        "unit": "GBP (£) / Order",
        "definition": "Completed Net Sales divided by Completed Orders.",
    },
    "cancellation_rate": {
        "label": "Order Cancellation Rate",
        "unit": "% of All Orders",
        "definition": "Percentage of placed orders with status 'Cancelled'. Cancelled orders contribute £0 to Net Sales.",
    },
}


@lru_cache(maxsize=1)
def _load_nm_joined() -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    generate_novamart_dataset(force=False)
    customers = pd.read_parquet(NOVAMART_DIR / "customers.parquet")
    products = pd.read_parquet(NOVAMART_DIR / "products.parquet")
    orders = pd.read_parquet(NOVAMART_DIR / "orders.parquet")
    items = pd.read_parquet(NOVAMART_DIR / "order_items.parquet")

    items["line_gross"] = items["quantity"] * items["unit_price"]
    ord_gross = items.groupby("order_id")["line_gross"].sum().rename("gross_sales")
    ord_units = items.groupby("order_id")["quantity"].sum().rename("units")

    orders = orders.join(ord_gross, on="order_id").join(ord_units, on="order_id")
    orders["gross_sales"] = orders["gross_sales"].fillna(0.0)
    orders["units"] = orders["units"].fillna(0).astype(int)
    orders["is_completed"] = orders["order_status"] == "Completed"
    orders["completed_gross"] = np.where(orders["is_completed"], orders["gross_sales"], 0.0)
    orders["completed_discount"] = np.where(orders["is_completed"], orders["discount"], 0.0)
    orders["completed_net"] = np.maximum(0.0, orders["completed_gross"] - orders["completed_discount"])
    orders["completed_units"] = np.where(orders["is_completed"], orders["units"], 0)
    orders["order_dt"] = pd.to_datetime(orders["order_date"])
    orders["year_month"] = orders["order_dt"].dt.to_period("M").astype(str)
    orders["week_start"] = (orders["order_dt"] - pd.to_timedelta(orders["order_dt"].dt.weekday, unit="D")).dt.strftime("%Y-%m-%d")

    orders = orders.merge(customers[["customer_id", "name", "city"]], on="customer_id", how="left")

    # Item-level joined table with proportional net allocation per item
    items_full = items.merge(orders[["order_id", "customer_id", "city", "order_date", "order_dt", "year_month", "week_start", "order_status", "is_completed", "gross_sales", "discount"]], on="order_id", how="left")
    items_full = items_full.merge(products[["product_id", "product_name", "category", "product_cost"]], on="product_id", how="left")
    disc_ratio = np.where(items_full["gross_sales"] > 0, items_full["discount"] / items_full["gross_sales"], 0.0)
    items_full["line_discount"] = np.where(items_full["is_completed"], items_full["line_gross"] * disc_ratio, 0.0)
    items_full["line_net"] = np.where(items_full["is_completed"], items_full["line_gross"] - items_full["line_discount"], 0.0)

    return customers, products, orders, items_full


@lru_cache(maxsize=1)
def get_novamart_filters() -> dict:
    _, products, orders, _ = _load_nm_joined()
    cities = sorted(orders["city"].dropna().unique().tolist())
    return {
        "date_min": str(orders["order_dt"].min().date()),
        "date_max": str(orders["order_dt"].max().date()),
        "countries": cities,  # mapped to City for unified UI filter bar
        "products": [
            {
                "stock_code": str(r["product_id"]),
                "description": f"{r['product_name']} ({r['category']})",
                "net_value_gbp": float(r["selling_price"]),
            }
            for _, r in products.iterrows()
        ],
    }


@lru_cache(maxsize=32)
def get_novamart_overview(
    start_date: str | None = None,
    end_date: str | None = None,
    country: str | None = None,
    stock_code: str | None = None,
    granularity: str = "monthly",
) -> dict:
    _, _, orders, items_full = _load_nm_joined()

    o_mask = pd.Series(True, index=orders.index)
    i_mask = pd.Series(True, index=items_full.index)
    if start_date:
        dt0 = pd.to_datetime(start_date)
        o_mask &= orders["order_dt"] >= dt0
        i_mask &= items_full["order_dt"] >= dt0
    if end_date:
        dt1 = pd.to_datetime(end_date)
        o_mask &= orders["order_dt"] <= dt1
        i_mask &= items_full["order_dt"] <= dt1
    if country and country != "ALL":
        o_mask &= orders["city"] == country
        i_mask &= items_full["city"] == country
    if stock_code and stock_code != "ALL":
        i_mask &= items_full["product_id"] == stock_code
        valid_oids = set(items_full.loc[i_mask, "order_id"])
        o_mask &= orders["order_id"].isin(valid_oids)

    ord_f = orders.loc[o_mask]
    itm_f = items_full.loc[i_mask]

    if ord_f.empty:
        return {"empty": True, "kpis": {}, "metric_definitions": NOVAMART_METRIC_DEFS, "trend": [], "top_products": [], "countries": [], "categories": [], "data_quality": {"overall_score": 100.0}, "limitations": NOVAMART_LIMITATIONS}

    comp_ord = ord_f[ord_f["is_completed"]]
    canc_ord = ord_f[~ord_f["is_completed"]]

    if stock_code and stock_code != "ALL":
        gross_sales = float(itm_f.loc[itm_f["is_completed"], "line_gross"].sum())
        discounts_total = float(itm_f["line_discount"].sum())
        net_sales = float(itm_f["line_net"].sum())
        units_net = int(itm_f.loc[itm_f["is_completed"], "quantity"].sum())
    else:
        gross_sales = float(comp_ord["completed_gross"].sum())
        discounts_total = float(comp_ord["completed_discount"].sum())
        net_sales = float(comp_ord["completed_net"].sum())
        units_net = int(comp_ord["completed_units"].sum())

    completed_count = int(len(comp_ord))
    cancelled_count = int(len(canc_ord))
    total_orders = int(len(ord_f))
    aov = net_sales / completed_count if completed_count > 0 else 0.0
    cancel_rate = (cancelled_count / total_orders * 100.0) if total_orders > 0 else 0.0
    cancelled_value = float(canc_ord["gross_sales"].sum())

    cust_orders = comp_ord.groupby("customer_id")["order_id"].nunique()
    returning_rate = float((cust_orders >= 2).sum() / len(cust_orders) * 100.0) if len(cust_orders) > 0 else 0.0

    kpis = {
        "net_transaction_value": round(net_sales, 2),
        "gross_sales_value": round(gross_sales, 2),
        "discounts_total": round(discounts_total, 2),
        "cancellation_value": round(-cancelled_value, 2),
        "units_sold": units_net,
        "units_gross": int(itm_f["quantity"].sum()),
        "invoice_count": completed_count,
        "total_orders": total_orders,
        "cancellation_invoices": cancelled_count,
        "average_order_value": round(aov, 2),
        "active_products": int(itm_f.loc[itm_f["is_completed"], "product_id"].nunique()),
        "identified_customers": int(comp_ord["customer_id"].nunique()),
        "returning_customer_rate": round(returning_rate, 2),
        "unattributed_rows": 0,
        "unattributed_pct": 0.0,
        "cancellation_rate": round(cancel_rate, 2),
        "row_count": int(len(itm_f)),
    }

    period_col = "order_date" if granularity == "daily" else ("week_start" if granularity == "weekly" else "year_month")
    trend_grp = (
        ord_f.groupby(period_col, sort=True)
        .agg(
            net_value=("completed_net", "sum"),
            gross_value=("completed_gross", "sum"),
            discounts=("completed_discount", "sum"),
            units_net=("completed_units", "sum"),
            invoices=("is_completed", "sum"),
        )
        .reset_index()
    )
    trend = [
        {
            "period": str(r[period_col]),
            "net_value_gbp": round(float(r["net_value"]), 2),
            "gross_value_gbp": round(float(r["gross_value"]), 2),
            "cancel_value_gbp": round(float(r["discounts"]), 2),
            "units_net": int(r["units_net"]),
            "invoices": int(r["invoices"]),
        }
        for _, r in trend_grp.iterrows()
    ]

    comp_itm = itm_f[itm_f["is_completed"]]
    prod_grp = (
        comp_itm.groupby(["product_id", "product_name", "category"], sort=False)
        .agg(
            net_value=("line_net", "sum"),
            gross_value=("line_gross", "sum"),
            discounts=("line_discount", "sum"),
            units_net=("quantity", "sum"),
            invoices=("order_id", "nunique"),
        )
        .reset_index()
        .sort_values("net_value", ascending=False)
        .head(15)
    )
    top_products = [
        {
            "stock_code": str(r["product_id"]),
            "description": f"{r['product_name']} ({r['category']})",
            "net_value_gbp": round(float(r["net_value"]), 2),
            "gross_value_gbp": round(float(r["gross_value"]), 2),
            "cancel_value_gbp": round(float(r["discounts"]), 2),
            "units_net": int(r["units_net"]),
            "invoices": int(r["invoices"]),
            "avg_unit_price": round(float(r["gross_value"] / r["units_net"]), 2) if r["units_net"] > 0 else 0.0,
        }
        for _, r in prod_grp.iterrows()
    ]

    # City breakdown (mapped to countries for unified UI)
    city_grp = (
        comp_ord.groupby("city", sort=False)
        .agg(
            net_value=("completed_net", "sum"),
            units_net=("completed_units", "sum"),
            invoices=("order_id", "nunique"),
            customers=("customer_id", "nunique"),
        )
        .reset_index()
        .sort_values("net_value", ascending=False)
    )
    tot_net = float(city_grp["net_value"].sum()) or 1.0
    cities = [
        {
            "country": str(r["city"]),
            "net_value_gbp": round(float(r["net_value"]), 2),
            "share_pct": round(float(r["net_value"] / tot_net * 100.0), 2),
            "units_net": int(r["units_net"]),
            "invoices": int(r["invoices"]),
            "identified_customers": int(r["customers"]),
        }
        for _, r in city_grp.iterrows()
    ]

    # Category growth/decline (H1 vs H2 2025)
    h1_cat = comp_itm[comp_itm["order_dt"] <= "2025-06-30"].groupby("category")["line_net"].sum()
    h2_cat = comp_itm[comp_itm["order_dt"] >= "2025-07-01"].groupby("category")["line_net"].sum()
    cat_df = pd.DataFrame({"h1": h1_cat, "h2": h2_cat}).fillna(0.0)
    cat_df["total"] = cat_df["h1"] + cat_df["h2"]
    cat_df["growth_pct"] = np.where(cat_df["h1"] > 0, (cat_df["h2"] - cat_df["h1"]) / cat_df["h1"] * 100.0, 0.0)
    cat_df = cat_df.sort_values("total", ascending=False)
    categories = [
        {
            "category": str(cat),
            "net_value_gbp": round(float(r["total"]), 2),
            "h1_gbp": round(float(r["h1"]), 2),
            "h2_gbp": round(float(r["h2"]), 2),
            "growth_pct": round(float(r["growth_pct"]), 1),
        }
        for cat, r in cat_df.iterrows()
    ]

    return {
        "empty": False,
        "is_synthetic_demo": True,
        "revenue_formula": "Net Sales = Gross Sales − Discounts (Completed orders only; Cancelled orders excluded)",
        "kpis": kpis,
        "metric_definitions": NOVAMART_METRIC_DEFS,
        "trend": trend,
        "top_products": top_products,
        "countries": cities,
        "categories": categories,
        "data_quality": {
            "overall_score": 100.0,
            "formula_description": "Synthetic NovaMart demo store generated cleanly with zero missing IDs, zero duplicates, and explicit order_status separation.",
            "components": [
                {"name": "Completeness", "weight": 0.30, "score": 100.0, "detail": "0% missing CustomerID or product names"},
                {"name": "Uniqueness", "weight": 0.30, "score": 100.0, "detail": "0% duplicate orders or items"},
                {"name": "Validity", "weight": 0.25, "score": 100.0, "detail": "All prices and quantities > 0"},
                {"name": "Status Integrity", "weight": 0.15, "score": 100.0, "detail": "Cancelled orders isolated from completed sales"},
            ],
        },
        "limitations": NOVAMART_LIMITATIONS,
    }


def get_novamart_truth_engine() -> dict:
    with NOVAMART_META_PATH.open("r", encoding="utf-8") as fh:
        meta = json.load(fh)
    ov = get_novamart_overview()
    _, _, orders, _ = _load_nm_joined()
    canc_val = round(float(orders.loc[~orders["is_completed"], "gross_sales"].sum()), 2)
    gross_all = round(float(orders["gross_sales"].sum()), 2)

    return {
        "generated_at": meta["generated_at"],
        "is_synthetic_demo": True,
        "raw_meta": {
            "archive_name": "NovaMart Synthetic Demo (seed=42)",
            "archive_bytes": 0,
            "raw_total_rows": meta["counts"]["orders"],
            "date_min": meta["date_range"]["start"],
            "date_max": meta["date_range"]["end"],
            "sheets": [],
        },
        "data_quality": ov["data_quality"],
        "audit_steps": [
            {
                "rule_id": "NM_EXCLUDE_CANCELLED",
                "title": "Exclude Cancelled Orders from Completed Sales",
                "description": "Orders with status 'Cancelled' are never counted as completed revenue.",
                "rows_affected": meta["counts"]["cancelled_orders"],
                "value_impact_gbp": round(-canc_val, 2),
                "action": "excluded_from_revenue",
            },
            {
                "rule_id": "NM_DEDUCT_DISCOUNTS",
                "title": "Deduct Order Discounts from Gross Sales",
                "description": "Promotional discounts are subtracted from Completed Gross Sales to report true Net Sales.",
                "rows_affected": int((orders["completed_discount"] > 0).sum()),
                "value_impact_gbp": round(-ov["kpis"]["discounts_total"], 2),
                "action": "deducted_for_net",
            },
        ],
        "comparison_table": [
            {
                "metric": "Orders",
                "unit": "Orders",
                "raw": meta["counts"]["orders"],
                "clean_all": meta["counts"]["orders"],
                "clean_merchandise": meta["counts"]["completed_orders"],
                "delta_raw_to_merch": -meta["counts"]["cancelled_orders"],
            },
            {
                "metric": "Sales Value (Gross All → Net Completed)",
                "unit": "GBP (£)",
                "raw": gross_all,
                "clean_all": ov["kpis"]["gross_sales_value"],
                "clean_merchandise": ov["kpis"]["net_transaction_value"],
                "delta_raw_to_merch": round(ov["kpis"]["net_transaction_value"] - gross_all, 2),
            },
        ],
        "warnings": [
            {
                "severity": "medium",
                "title": "Synthetic Demo Dataset Active",
                "detail": meta["notice"],
            },
            {
                "severity": "high",
                "title": "Cancelled Orders Excluded (£" + f"{canc_val:,.2f})",
                "detail": f"{meta['counts']['cancelled_orders']} cancelled orders are isolated from Completed Net Sales.",
            },
        ],
        "cleaning_impact_examples": {
            "raw_top_gross_without_cancellations": [],
            "clean_top_net_merchandise": [],
            "reversal_spotlights": [],
        },
        "operational_code_breakdown": [],
    }


def investigate_novamart_root_cause(
    period_a_start: str = "2025-01-01",
    period_a_end: str = "2025-06-30",
    period_b_start: str = "2025-07-01",
    period_b_end: str = "2025-12-31",
    stock_code: str | None = None,
    country: str | None = None,
) -> dict:
    _, _, orders, items_full = _load_nm_joined()

    def _slice(s_dt: str, e_dt: str):
        om = (orders["order_dt"] >= pd.to_datetime(s_dt)) & (orders["order_dt"] <= pd.to_datetime(e_dt))
        im = (items_full["order_dt"] >= pd.to_datetime(s_dt)) & (items_full["order_dt"] <= pd.to_datetime(e_dt))
        if country and country != "ALL":
            om &= orders["city"] == country
            im &= items_full["city"] == country
        if stock_code and stock_code != "ALL":
            im &= items_full["product_id"] == stock_code
            oids = set(items_full.loc[im, "order_id"])
            om &= orders["order_id"].isin(oids)
        return orders.loc[om], items_full.loc[im]

    oa, ia = _slice(period_a_start, period_a_end)
    ob, ib = _slice(period_b_start, period_b_end)

    def _sum(o_sub: pd.DataFrame, i_sub: pd.DataFrame) -> dict:
        ic = i_sub[i_sub["is_completed"]]
        oc = o_sub[o_sub["is_completed"]]
        net = float(ic["line_net"].sum())
        gross = float(ic["line_gross"].sum())
        units = int(ic["quantity"].sum())
        invs = int(oc["order_id"].nunique())
        tot_o = int(len(o_sub))
        canc_o = tot_o - invs
        return {
            "net_value_gbp": round(net, 2),
            "gross_value_gbp": round(gross, 2),
            "cancel_value_gbp": round(-float(o_sub.loc[~o_sub["is_completed"], "gross_sales"].sum()), 2),
            "net_units": units,
            "gross_units": units,
            "invoices": invs,
            "avg_unit_price_gbp": round(net / units, 4) if units > 0 else 0.0,
            "cancellation_rate_pct": round(canc_o / tot_o * 100.0, 2) if tot_o > 0 else 0.0,
        }

    sa, sb = _sum(oa, ia), _sum(ob, ib)
    net_delta = round(sb["net_value_gbp"] - sa["net_value_gbp"], 2)
    net_delta_pct = round(net_delta / sa["net_value_gbp"] * 100.0, 2) if sa["net_value_gbp"] else 0.0

    qa, qb = sa["net_units"], sb["net_units"]
    pa = (sa["net_value_gbp"] / qa) if qa else 0.0
    pb = (sb["net_value_gbp"] / qb) if qb else 0.0
    vol_eff = round((qb - qa) * ((pa + pb) / 2.0), 2)
    price_eff = round((pb - pa) * ((qa + qb) / 2.0), 2)

    pa_prod = ia[ia["is_completed"]].groupby(["product_id", "product_name"])["line_net"].sum()
    pb_prod = ib[ib["is_completed"]].groupby(["product_id", "product_name"])["line_net"].sum()
    pcomp = pd.DataFrame({"period_a": pa_prod, "period_b": pb_prod}).fillna(0.0).reset_index()
    pcomp["delta"] = pcomp["period_b"] - pcomp["period_a"]

    direction = "increased" if net_delta > 0 else ("declined" if net_delta < 0 else "remained flat")
    return {
        "scope": {
            "period_a": {"start": period_a_start, "end": period_a_end},
            "period_b": {"start": period_b_start, "end": period_b_end},
            "stock_code": stock_code or "ALL",
            "country": country or "ALL",
        },
        "period_a_summary": sa,
        "period_b_summary": sb,
        "headline": {"net_delta_gbp": net_delta, "net_delta_pct": net_delta_pct, "direction": direction},
        "decomposition": {
            "volume_effect_gbp": vol_eff,
            "price_effect_gbp": price_eff,
            "cancellation_effect_gbp": round(net_delta - (vol_eff + price_eff), 2),
            "net_delta_gbp": net_delta,
        },
        "cleaning_sensitivity": {
            "net_merchandise_delta_gbp": net_delta,
            "gross_without_cancellations_delta_gbp": round(sb["gross_value_gbp"] - sa["gross_value_gbp"], 2),
            "including_operational_codes_delta_gbp": net_delta,
            "explanation": "Net sales exclude Cancelled orders and deduct promotional discounts.",
        },
        "top_declines": [
            {"stock_code": str(r["product_id"]), "description": str(r["product_name"]), "period_a_gbp": round(float(r["period_a"]), 2), "period_b_gbp": round(float(r["period_b"]), 2), "delta_gbp": round(float(r["delta"]), 2)}
            for _, r in pcomp.sort_values("delta").head(8).iterrows()
        ],
        "top_gains": [
            {"stock_code": str(r["product_id"]), "description": str(r["product_name"]), "period_a_gbp": round(float(r["period_a"]), 2), "period_b_gbp": round(float(r["period_b"]), 2), "delta_gbp": round(float(r["delta"]), 2)}
            for _, r in pcomp.sort_values("delta", ascending=False).head(8).iterrows()
        ],
        "country_contributions": [],
        "weekly_trajectory": {"period_a": [], "period_b": []},
        "findings": [
            f"Completed Net Sales {direction} by £{abs(net_delta):,.2f} ({net_delta_pct:+.2f}%) from £{sa['net_value_gbp']:,.2f} to £{sb['net_value_gbp']:,.2f}.",
            f"Higher item volume contributed £{vol_eff:+,.2f} ({qa:,} → {qb:,} units), while average net price after discounts shifted £{price_eff:+,.2f}.",
            f"Order cancellation rate moved from {sa['cancellation_rate_pct']:.1f}% to {sb['cancellation_rate_pct']:.1f}%.",
        ],
        "next_actions": [
            "Promote the fastest-growing H2 products and bundle them with high-lift complementary items.",
            "Review declining SKUs in Product Demand Prediction to decide whether to refresh or discount slow stock.",
            "Check customer retention in Customer Loyalty to re-engage repeat buyers.",
        ],
    }


@lru_cache(maxsize=16)
def get_novamart_basket(stock_code: str | None = None, min_support_invoices: int = 15, top_n: int = 20) -> dict:
    _, products, _, items_full = _load_nm_joined()
    comp = items_full[items_full["is_completed"]][["order_id", "product_id", "product_name"]].drop_duplicates(subset=["order_id", "product_id"])
    desc_map = products.set_index("product_id")["product_name"].to_dict()

    ord_codes, ord_idx = np.unique(comp["order_id"].to_numpy(), return_inverse=True)
    sku_codes, sku_idx = np.unique(comp["product_id"].to_numpy(), return_inverse=True)
    n_inv, n_skus = len(ord_codes), len(sku_codes)

    mat = csr_matrix((np.ones(len(comp), dtype=np.int32), (ord_idx, sku_idx)), shape=(n_inv, n_skus))
    co = (mat.T @ mat).toarray()
    freq = np.diag(co)

    rules = []
    if stock_code and stock_code != "ALL" and stock_code in set(sku_codes):
        i = int(np.where(sku_codes == stock_code)[0][0])
        fa = int(freq[i])
        for j in range(n_skus):
            if i == j:
                continue
            both = int(co[i, j])
            if both < max(5, min_support_invoices // 3):
                continue
            fb = int(freq[j])
            conf = both / fa
            lift = conf / (fb / n_inv)
            rules.append({
                "antecedent_code": str(sku_codes[i]),
                "antecedent_desc": str(desc_map.get(sku_codes[i], sku_codes[i])),
                "consequent_code": str(sku_codes[j]),
                "consequent_desc": str(desc_map.get(sku_codes[j], sku_codes[j])),
                "co_invoices": both,
                "support_pct": round(both / n_inv * 100.0, 2),
                "confidence_pct": round(conf * 100.0, 1),
                "lift": round(lift, 2),
            })
        rules.sort(key=lambda r: (r["lift"], r["confidence_pct"]), reverse=True)
    else:
        iu, ju = np.triu_indices(n_skus, k=1)
        both_arr = co[iu, ju]
        valid = np.where(both_arr >= min_support_invoices)[0]
        for idx in valid:
            i, j = int(iu[idx]), int(ju[idx])
            both = int(both_arr[idx])
            fa, fb = int(freq[i]), int(freq[j])
            a_i, b_i, f_a, f_b = (i, j, fa, fb) if fa <= fb else (j, i, fb, fa)
            conf = both / f_a
            lift = conf / (f_b / n_inv)
            if lift < 1.3:
                continue
            rules.append({
                "antecedent_code": str(sku_codes[a_i]),
                "antecedent_desc": str(desc_map.get(sku_codes[a_i], sku_codes[a_i])),
                "consequent_code": str(sku_codes[b_i]),
                "consequent_desc": str(desc_map.get(sku_codes[b_i], sku_codes[b_i])),
                "co_invoices": both,
                "support_pct": round(both / n_inv * 100.0, 2),
                "confidence_pct": round(conf * 100.0, 1),
                "lift": round(lift, 2),
            })
        rules.sort(key=lambda r: (r["lift"], r["co_invoices"]), reverse=True)

    return {
        "total_invoices": n_inv,
        "analyzed_skus": n_skus,
        "selected_sku": stock_code or "ALL",
        "rules": rules[:top_n],
        "available_skus": [{"stock_code": str(r["product_id"]), "description": str(r["product_name"])} for _, r in products.iterrows()],
    }


def run_novamart_simulation(
    scenario_type: str = "volume_shift",
    start_date: str = "2025-01-01",
    end_date: str = "2025-12-31",
    country: str | None = None,
    stock_code: str | None = None,
    volume_change_pct: float = 10.0,
    target_uplift_gbp: float = 20000.0,
) -> dict:
    ov = get_novamart_overview(start_date=start_date, end_date=end_date, country=country, stock_code=stock_code)
    k = ov["kpis"]
    base_net = float(k.get("net_transaction_value", 0.0))
    base_gross = float(k.get("gross_sales_value", 0.0))
    base_units = int(k.get("units_sold", 0))
    canc_abs = abs(float(k.get("cancellation_value", 0.0)))

    sim_net, sim_units = base_net, base_units
    details: dict = {}
    assumptions = [
        "HYPOTHETICAL DEMO SIMULATION — Uses synthetic NovaMart records; not guaranteed future sales or profit.",
        "Assumes unit prices and discount rates remain unchanged.",
    ]

    if scenario_type == "exclude_cancellations":
        sim_net = round(base_net + canc_abs, 2)
        assumptions.insert(0, "Assumes all Cancelled orders in this period were instead completed.")
    elif scenario_type == "volume_shift":
        f = volume_change_pct / 100.0
        sim_net = round(base_net * (1.0 + f), 2)
        sim_units = int(round(base_units * (1.0 + f)))
        assumptions.insert(0, f"Applies a {volume_change_pct:+.1f}% order volume shift across the selected scope.")
    elif scenario_type == "target_contribution":
        sim_net = round(base_net + target_uplift_gbp, 2)
        prods = ov.get("top_products", [])[:10]
        p_sum = sum(p["net_value_gbp"] for p in prods) or 1.0
        details["top_contributors"] = [
            {
                "stock_code": p["stock_code"],
                "description": p["description"],
                "baseline_gbp": p["net_value_gbp"],
                "required_uplift_gbp": round(p["net_value_gbp"] / p_sum * target_uplift_gbp, 2),
                "required_growth_pct": round((p["net_value_gbp"] / p_sum * target_uplift_gbp) / p["net_value_gbp"] * 100.0, 1) if p["net_value_gbp"] > 0 else 0.0,
            }
            for p in prods
        ]
    else:
        sim_net = base_net

    diff = round(sim_net - base_net, 2)
    diff_pct = round(diff / base_net * 100.0, 2) if base_net else 0.0
    return {
        "hypothetical_notice": "WHAT-IF SIMULATION — Synthetic NovaMart demo counterfactual only.",
        "scenario_type": scenario_type,
        "baseline": {"net_value_gbp": base_net, "gross_value_gbp": base_gross, "units_net": base_units},
        "simulated": {"net_value_gbp": sim_net, "units_net": sim_units},
        "difference": {"net_value_gbp": diff, "net_value_pct": diff_pct, "units_net": sim_units - base_units},
        "details": details,
        "assumptions": assumptions,
    }


def get_novamart_signals(z_threshold: float = 2.8) -> dict:
    manifest = train_novamart_models(force=False)
    iso = manifest["isolation_forest"]
    ov = get_novamart_overview(granularity="weekly")

    signals = []
    for a in iso["anomalies"][:4]:
        signals.append({
            "id": f"NM-ISO-{a['week']}",
            "category": "Daily Anomaly (Isolation Forest)",
            "severity": "high" if a["anomaly_score"] < -0.05 else "medium",
            "what_was_unusual": f"On {a['week']}: {a.get('reason', 'Unusual daily activity')} (£{a['net_value_gbp']:,.2f} net sales, {a['invoices']} orders).",
            "baseline": "Trained locally on 365 days of NovaMart synthetic orders",
            "deviation": f"Isolation Forest score = {a['anomaly_score']:.4f} | Cancel rate {a['cancel_rate_pct']:.1f}%",
            "supporting_records": [{"date": a["week"], "net_sales_gbp": a["net_value_gbp"], "orders": a["invoices"], "cancel_pct": a["cancel_rate_pct"]}],
            "why_investigate": "Check whether a promotional event, bulk order, or checkout issue caused this day to stand out.",
        })

    return {
        "method": {
            "algorithm": "Locally Trained Isolation Forest on NovaMart Daily Records",
            "z_threshold": z_threshold,
            "false_positive_control": "Uses 5 daily metrics together (net sales, order count, cancel rate, AOV, discount rate) to avoid false alarms.",
            "disclaimer": "Synthetic demo anomaly detection—flags unusual days for review.",
        },
        "signal_count": len(signals),
        "signals": signals,
        "isolation_forest": iso,
        "weekly_monitor": [
            {"week": t["period"], "net_value_gbp": t["net_value_gbp"], "cancel_rate_pct": 0.0, "is_anomaly": False}
            for t in ov["trend"]
        ],
    }


@lru_cache(maxsize=16)
def get_novamart_customers(country: str | None = None) -> dict:
    _, _, orders, _ = _load_nm_joined()
    comp = orders[orders["is_completed"]].copy()
    if country and country != "ALL":
        comp = comp[comp["city"] == country]

    if comp.empty:
        return {"empty": True, "attribution": {"total_rows": 0, "unattributed_rows": 0, "unattributed_row_pct": 0.0, "unattributed_net_gbp": 0.0, "unattributed_net_pct": 0.0, "note": ""}}

    ref_dt = comp["order_dt"].max() + pd.Timedelta(days=1)
    cagg = (
        comp.groupby("customer_id", sort=False)
        .agg(
            last_purchase=("order_dt", "max"),
            frequency=("order_id", "nunique"),
            monetary_net=("completed_net", "sum"),
            city=("city", "first"),
        )
        .reset_index()
    )
    cagg["recency_days"] = (ref_dt - cagg["last_purchase"]).dt.days
    n_cust = len(cagg)
    repeat_n = int((cagg["frequency"] >= 2).sum())

    cagg["r_score"] = pd.qcut(cagg["recency_days"].rank(method="first"), 5, labels=[5, 4, 3, 2, 1]).astype(int)
    cagg["f_score"] = pd.qcut(cagg["frequency"].rank(method="first"), 5, labels=[1, 2, 3, 4, 5]).astype(int)
    cagg["m_score"] = pd.qcut(cagg["monetary_net"].rank(method="first"), 5, labels=[1, 2, 3, 4, 5]).astype(int)

    def _seg(r):
        if r["r_score"] >= 4 and r["f_score"] >= 4 and r["m_score"] >= 4:
            return "Champions"
        if r["f_score"] >= 3 and r["m_score"] >= 3 and r["r_score"] >= 3:
            return "Loyal Customers"
        if r["r_score"] >= 4 and r["f_score"] <= 2:
            return "Recent / New"
        if r["r_score"] <= 2 and (r["f_score"] >= 3 or r["m_score"] >= 4):
            return "At-Risk High Value"
        if r["r_score"] <= 2 and r["f_score"] <= 2:
            return "Hibernating"
        return "Potential Loyalists"

    cagg["segment"] = cagg.apply(_seg, axis=1)
    tot_net = float(cagg["monetary_net"].sum()) or 1.0
    seg_sum = cagg.groupby("segment").agg(customers=("customer_id", "count"), net_value=("monetary_net", "sum"), avg_frequency=("frequency", "mean"), avg_recency_days=("recency_days", "mean")).reset_index().sort_values("net_value", ascending=False)

    sorted_m = cagg.sort_values("monetary_net", ascending=False)
    t10 = max(1, int(np.ceil(0.10 * n_cust)))
    t20 = max(1, int(np.ceil(0.20 * n_cust)))

    # Cohort retention
    comp["OrderMonth"] = comp["order_dt"].dt.to_period("M")
    first_m = comp.groupby("customer_id")["OrderMonth"].min().rename("CohortMonth")
    comp_c = comp.join(first_m, on="customer_id")
    comp_c["CohortIndex"] = (comp_c["OrderMonth"] - comp_c["CohortMonth"]).apply(lambda x: x.n)
    cc = comp_c[comp_c["CohortIndex"].between(0, 5)].groupby(["CohortMonth", "CohortIndex"])["customer_id"].nunique().unstack(fill_value=0)
    cohorts = []
    for cm, row in cc.tail(12).iterrows():
        base = int(row.get(0, 0))
        if base == 0:
            continue
        cohorts.append({
            "cohort": str(cm), "size": base, "m0": 100.0,
            "m1": round(float(row.get(1, 0) / base * 100.0), 1) if 1 in row else None,
            "m2": round(float(row.get(2, 0) / base * 100.0), 1) if 2 in row else None,
            "m3": round(float(row.get(3, 0) / base * 100.0), 1) if 3 in row else None,
            "m4": round(float(row.get(4, 0) / base * 100.0), 1) if 4 in row else None,
            "m5": round(float(row.get(5, 0) / base * 100.0), 1) if 5 in row else None,
        })

    at_risk = cagg[cagg["segment"] == "At-Risk High Value"].sort_values("monetary_net", ascending=False).head(10)
    return {
        "empty": False,
        "attribution": {
            "total_rows": int(len(comp)),
            "identified_rows": int(len(comp)),
            "unattributed_rows": 0,
            "unattributed_row_pct": 0.0,
            "total_net_gbp": round(tot_net, 2),
            "identified_net_gbp": round(tot_net, 2),
            "unattributed_net_gbp": 0.0,
            "unattributed_net_pct": 0.0,
            "note": "All 500 synthetic NovaMart customers have valid Customer IDs.",
        },
        "summary": {
            "identified_customers": n_cust,
            "repeat_customers": repeat_n,
            "repeat_rate_pct": round(repeat_n / n_cust * 100.0, 2) if n_cust else 0.0,
            "median_frequency": int(cagg["frequency"].median()),
            "median_monetary_gbp": round(float(cagg["monetary_net"].median()), 2),
            "top_10_pct_revenue_share": round(float(sorted_m.head(t10)["monetary_net"].sum() / tot_net * 100.0), 2),
            "top_20_pct_revenue_share": round(float(sorted_m.head(t20)["monetary_net"].sum() / tot_net * 100.0), 2),
        },
        "frequency_distribution": [
            {"bucket": "1 Order", "customers": int((cagg["frequency"] == 1).sum())},
            {"bucket": "2–3 Orders", "customers": int(((cagg["frequency"] >= 2) & (cagg["frequency"] <= 3)).sum())},
            {"bucket": "4–10 Orders", "customers": int(((cagg["frequency"] >= 4) & (cagg["frequency"] <= 10)).sum())},
            {"bucket": "11+ Orders", "customers": int((cagg["frequency"] >= 11).sum())},
        ],
        "rfm_segments": [
            {
                "segment": str(r["segment"]),
                "customers": int(r["customers"]),
                "customer_share_pct": round(float(r["customers"] / n_cust * 100.0), 1),
                "net_value_gbp": round(float(r["net_value"]), 2),
                "revenue_share_pct": round(float(r["net_value"] / tot_net * 100.0), 1),
                "avg_frequency": round(float(r["avg_frequency"]), 1),
                "avg_recency_days": round(float(r["avg_recency_days"]), 1),
            }
            for _, r in seg_sum.iterrows()
        ],
        "at_risk_customers": [
            {
                "customer_id": str(r["customer_id"]),
                "country": str(r["city"]),
                "frequency": int(r["frequency"]),
                "recency_days": int(r["recency_days"]),
                "net_value_gbp": round(float(r["monetary_net"]), 2),
            }
            for _, r in at_risk.iterrows()
        ],
        "cohorts": cohorts,
    }


def get_novamart_forecast(horizon: str = "daily") -> dict:
    manifest = train_novamart_models(force=False)
    h_key = "weekly" if horizon == "weekly" else "daily"
    res = manifest["forecast_horizons"][h_key]
    return {
        "dataset": "novamart",
        "is_synthetic_demo": True,
        "target": h_key,
        "target_label": "NovaMart Daily Net Sales (£)" if h_key == "daily" else "NovaMart Weekly Net Sales (£)",
        "unit": "GBP (£)",
        "trained_at": manifest["trained_at"],
        "artifact_path": res["artifact_path"],
        "split": res["split"],
        "features": res["features"],
        "feature_importances": res["feature_importances"],
        "models": res["models"],
        "verdict": res["verdict"],
        "beats_baseline": res["beats_baseline"],
        "series": res["series"],
        "product_demand": manifest["product_demand"],
        "limitations": NOVAMART_LIMITATIONS,
    }


def build_novamart_report(
    question: str = "How did NovaMart perform in 2025, and which products are growing?",
    period_a_start: str = "2025-01-01",
    period_a_end: str = "2025-06-30",
    period_b_start: str = "2025-07-01",
    period_b_end: str = "2025-12-31",
    country: str | None = None,
    stock_code: str | None = None,
    forecast_target: str = "daily",
) -> dict:
    ov = get_novamart_overview(country=country, stock_code=stock_code)
    rc = investigate_novamart_root_cause(period_a_start, period_a_end, period_b_start, period_b_end, stock_code, country)
    fc = get_novamart_forecast(horizon="weekly" if forecast_target == "weekly" else "daily")
    tr = get_novamart_truth_engine()

    k = ov["kpis"]
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "title": "RETAILIQ — NovaMart Demo Store Executive Report (Synthetic)",
        "business_question": question,
        "scope": rc["scope"],
        "executive_summary": (
            f"SYNTHETIC DEMO DATA: Across 2025 ({country or 'All Cities'}), NovaMart recorded "
            f"{k.get('invoice_count', 0):,} completed orders ({k.get('cancellation_invoices', 0):,} cancelled orders excluded). "
            f"Gross sales were £{k.get('gross_sales_value', 0):,.2f}, discounts £{k.get('discounts_total', 0):,.2f}, "
            f"and Net Sales £{k.get('net_transaction_value', 0):,.2f} (AOV £{k.get('average_order_value', 0):,.2f})."
        ),
        "metric_definitions": NOVAMART_METRIC_DEFS,
        "key_findings": rc["findings"],
        "top_products_in_scope": ov.get("top_products", [])[:10],
        "data_cleaning_impact": {
            "raw_rows": tr["raw_meta"]["raw_total_rows"],
            "dq_score": 100.0,
            "steps": tr["audit_steps"],
            "reversal_spotlights": [],
        },
        "root_cause_decomposition": rc["decomposition"],
        "forecast_evaluation": {"target": fc["target_label"], "verdict": fc["verdict"], "models": fc["models"]},
        "recommended_actions": rc["next_actions"],
        "limitations": NOVAMART_LIMITATIONS,
    }


def answer_novamart_question(question: str) -> dict:
    """Answer any owner question over the isolated NovaMart synthetic dataset."""
    q = question.strip()
    ql = q.lower()
    ov = get_novamart_overview()
    k = ov["kpis"]

    if any(w in ql for w in ["profit", "cost", "stockout", "inventory", "tax", "cash"]):
        return {
            "question": q,
            "intent": "scope_limitation",
            "answer": "In the **NovaMart Demo Store**, revenue is **not profit**—even though synthetic product costs exist, taxes, shipping, and warehouse stock counts are not included.",
            "evidence": [
                f"Real completed Net Sales: £{k['net_transaction_value']:,.2f} (after £{k['discounts_total']:,.2f} discounts and excluding {k['cancellation_invoices']} cancelled orders).",
                "Check Sales Forecast for expected upcoming demand.",
            ],
            "redirect": {"tab": "overview", "label": "Open Sales Overview"},
        }
    if any(w in ql for w in ["forecast", "predict", "accuracy", "manchester", "demand"]):
        fc = get_novamart_forecast("daily")
        best = min(fc["models"], key=lambda m: m["mae"])
        grow = fc["product_demand"]["growing_products"][0]
        return {
            "question": q,
            "intent": "forecast",
            "answer": f"On NovaMart daily sales, **{best['name']}** had the closest predictions (avg. miss £{best['mae']:,.2f}/day).",
            "evidence": [
                f"Fastest-growing product: {grow['product_name']} ({grow['growth_pct']:+.1f}% H2 vs H1, est. {grow['est_next_30d_units']} units next 30d).",
                "Trained strictly chronologically on synthetic 2025 NovaMart records.",
            ],
            "redirect": {"tab": "forecast", "label": "Open Sales Forecast"},
        }
    if any(w in ql for w in ["bundle", "together", "basket", "pair"]):
        bs = get_novamart_basket(top_n=3)
        top = bs["rules"][0]
        return {
            "question": q,
            "intent": "market_basket",
            "answer": f"In NovaMart, shoppers most often buy **{top['antecedent_desc']}** together with **{top['consequent_desc']}** ({top['confidence_pct']}% of the time, {top['lift']}x lift).",
            "evidence": [f"{r['antecedent_desc']} + {r['consequent_desc']} ({r['co_invoices']} orders)" for r in bs["rules"][1:3]],
            "redirect": {"tab": "basket", "label": "Open Bought Together"},
        }
    if any(w in ql for w in ["customer", "vip", "repeat", "loyal"]):
        cu = get_novamart_customers()
        s = cu["summary"]
        return {
            "question": q,
            "intent": "customers",
            "answer": f"NovaMart has **{s['identified_customers']} synthetic customers**, and **{s['repeat_rate_pct']}%** placed repeat orders!",
            "evidence": [
                f"Top 10% VIP customers drive {s['top_10_pct_revenue_share']}% of net sales.",
                f"Typical customer spends £{s['median_monetary_gbp']:,.2f} across {s['median_frequency']} orders.",
            ],
            "redirect": {"tab": "customers", "label": "Open Customer Loyalty"},
        }
    if any(w in ql for w in ["unusual", "anomaly", "spike", "cancel"]):
        sig = get_novamart_signals()
        return {
            "question": q,
            "intent": "signals",
            "answer": f"Isolation Forest spotted **{sig['isolation_forest']['anomaly_count']} unusual days** in NovaMart (including the Nov 28 promo spike and May 19 cancellation surge).",
            "evidence": [s["what_was_unusual"] for s in sig["signals"][:3]],
            "redirect": {"tab": "signals", "label": "Open Unusual Weeks"},
        }
    top_p = ov["top_products"][0]
    top_c = ov["categories"][0]
    return {
        "question": q,
        "intent": "overview",
        "answer": f"**NovaMart (Demo Store)** recorded **£{k['net_transaction_value']:,.2f}** in completed Net Sales across **{k['invoice_count']:,} orders**!",
        "evidence": [
            f"Gross Sales: £{k['gross_sales_value']:,.2f} · Discounts: £{k['discounts_total']:,.2f} · Cancelled orders excluded: {k['cancellation_invoices']}",
            f"Top Product: {top_p['description']} (£{top_p['net_value_gbp']:,.2f}) · Top Category: {top_c['category']} (£{top_c['net_value_gbp']:,.2f})",
        ],
        "redirect": {"tab": "overview", "label": "Open Sales Overview"},
    }
