"""Executive Intelligence Dashboard analytics (vectorized for fast responses)."""

from __future__ import annotations

from functools import lru_cache

from backend.config import DATASET_LIMITATIONS, METRIC_DEFINITIONS
from backend.data_store import filter_transactions, get_audit_report, get_transactions


@lru_cache(maxsize=1)
def get_filter_options() -> dict:
    """Return available date bounds, countries, and top products for UI filters."""
    df = get_transactions()
    merch = df[df["IsValidMerchandise"]]
    countries = (
        merch.groupby("Country", sort=False)["LineTotal"]
        .sum()
        .sort_values(ascending=False)
        .index.tolist()
    )
    top_products = (
        merch.groupby(["StockCode", "Description"], sort=False)["LineTotal"]
        .sum()
        .reset_index()
        .sort_values("LineTotal", ascending=False)
        .head(200)
    )
    return {
        "date_min": str(df["InvoiceDate"].min().date()),
        "date_max": str(df["InvoiceDate"].max().date()),
        "countries": countries,
        "products": [
            {
                "stock_code": str(r["StockCode"]),
                "description": str(r["Description"]),
                "net_value_gbp": round(float(r["LineTotal"]), 2),
            }
            for _, r in top_products.iterrows()
        ],
    }


@lru_cache(maxsize=32)
def get_overview(
    start_date: str | None = None,
    end_date: str | None = None,
    country: str | None = None,
    stock_code: str | None = None,
    customer_id: float | int | None = None,
    include_operational: bool = False,
) -> dict:
    """Compute Executive Intelligence Dashboard KPIs, trends, products, and countries."""
    df = get_transactions()
    filtered = filter_transactions(
        df,
        start_date=start_date,
        end_date=end_date,
        country=country,
        stock_code=stock_code,
        customer_id=customer_id,
        merchandise_only=not include_operational,
    )

    if filtered.empty:
        return {
            "empty": True,
            "kpis": {},
            "metric_definitions": METRIC_DEFINITIONS,
            "trend": [],
            "top_products": [],
            "countries": [],
            "data_quality": get_audit_report()["data_quality"],
            "limitations": DATASET_LIMITATIONS,
        }

    is_cancel = filtered["IsCancellation"]
    pos = filtered[~is_cancel]
    cancels = filtered[is_cancel]

    gross_sales = float(pos["LineTotal"].sum())
    cancel_value = float(cancels["LineTotal"].sum())
    net_value = float(filtered["LineTotal"].sum())
    units_net = int(filtered["Quantity"].sum())
    units_gross = int(pos["Quantity"].sum())
    invoices = int(pos["Invoice"].nunique())
    cancel_invoices = int(cancels["Invoice"].nunique())
    aov = gross_sales / invoices if invoices > 0 else 0.0
    cancel_rate = abs(cancel_value) / gross_sales * 100.0 if gross_sales > 0 else 0.0
    identified_customers = int(filtered["CustomerID"].dropna().nunique())
    unattributed_rows = int((~filtered["HasCustomerID"]).sum())

    kpis = {
        "net_transaction_value": round(net_value, 2),
        "gross_sales_value": round(gross_sales, 2),
        "cancellation_value": round(cancel_value, 2),
        "units_sold": units_net,
        "units_gross": units_gross,
        "invoice_count": invoices,
        "cancellation_invoices": cancel_invoices,
        "average_order_value": round(aov, 2),
        "active_products": int(pos["StockCode"].nunique()),
        "identified_customers": identified_customers,
        "unattributed_rows": unattributed_rows,
        "unattributed_pct": round(unattributed_rows / len(filtered) * 100.0, 2),
        "cancellation_rate": round(cancel_rate, 2),
        "row_count": int(len(filtered)),
    }

    # Vectorized monthly trend (zero Python lambdas)
    trend_grp = (
        filtered.groupby("YearMonth", sort=True)
        .agg(
            net_value=("LineTotal", "sum"),
            gross_value=("GrossLineTotal", "sum"),
            cancel_value=("CancelAbsTotal", "sum"),
            units_net=("Quantity", "sum"),
            invoices=("FulfilledInvoice", "nunique"),
        )
        .reset_index()
    )
    trend = [
        {
            "period": str(r["YearMonth"]),
            "net_value_gbp": round(float(r["net_value"]), 2),
            "gross_value_gbp": round(float(r["gross_value"]), 2),
            "cancel_value_gbp": round(float(r["cancel_value"]), 2),
            "units_net": int(r["units_net"]),
            "invoices": int(r["invoices"]),
        }
        for _, r in trend_grp.iterrows()
    ]

    # Vectorized top products
    prod_grp = (
        filtered.groupby(["StockCode", "Description"], sort=False)
        .agg(
            net_value=("LineTotal", "sum"),
            gross_value=("GrossLineTotal", "sum"),
            cancel_value=("CancelAbsTotal", "sum"),
            units_net=("Quantity", "sum"),
            invoices=("FulfilledInvoice", "nunique"),
        )
        .reset_index()
        .sort_values("net_value", ascending=False)
        .head(15)
    )
    top_products = [
        {
            "stock_code": str(r["StockCode"]),
            "description": str(r["Description"]),
            "net_value_gbp": round(float(r["net_value"]), 2),
            "gross_value_gbp": round(float(r["gross_value"]), 2),
            "cancel_value_gbp": round(float(r["cancel_value"]), 2),
            "units_net": int(r["units_net"]),
            "invoices": int(r["invoices"]),
            "avg_unit_price": round(float(r["net_value"] / r["units_net"]), 2) if r["units_net"] > 0 else 0.0,
        }
        for _, r in prod_grp.iterrows()
    ]

    # Vectorized country performance
    ctry_grp = (
        filtered.groupby("Country", sort=False)
        .agg(
            net_value=("LineTotal", "sum"),
            units_net=("Quantity", "sum"),
            invoices=("FulfilledInvoice", "nunique"),
            customers=("CustomerID", "nunique"),
        )
        .reset_index()
        .sort_values("net_value", ascending=False)
    )
    total_net = float(ctry_grp["net_value"].sum()) or 1.0
    countries = [
        {
            "country": str(r["Country"]),
            "net_value_gbp": round(float(r["net_value"]), 2),
            "share_pct": round(float(r["net_value"] / total_net * 100.0), 2),
            "units_net": int(r["units_net"]),
            "invoices": int(r["invoices"]),
            "identified_customers": int(r["customers"]),
        }
        for _, r in ctry_grp.head(15).iterrows()
    ]

    return {
        "empty": False,
        "kpis": kpis,
        "metric_definitions": METRIC_DEFINITIONS,
        "trend": trend,
        "top_products": top_products,
        "countries": countries,
        "data_quality": get_audit_report()["data_quality"],
        "limitations": DATASET_LIMITATIONS,
    }
