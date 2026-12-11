"""Customer Intelligence — RFM segmentation, repeat-purchase, and cohort retention."""

from __future__ import annotations

from functools import lru_cache

import numpy as np
import pandas as pd

from backend.data_store import filter_transactions, get_transactions


@lru_cache(maxsize=32)
def get_customer_intelligence(
    start_date: str | None = None,
    end_date: str | None = None,
    country: str | None = None,
) -> dict:
    """Compute customer-level analytics on identified CustomerIDs only, reporting missing-ID impact."""
    df = get_transactions()
    merch = filter_transactions(
        df,
        start_date=start_date,
        end_date=end_date,
        country=country,
        merchandise_only=True,
    )

    total_rows = len(merch)
    total_net = float(merch["LineTotal"].sum())
    unattributed = merch[~merch["HasCustomerID"]]
    identified = merch[merch["HasCustomerID"]].copy()

    unattr_rows = len(unattributed)
    unattr_net = float(unattributed["LineTotal"].sum())

    if identified.empty:
        return {
            "empty": True,
            "attribution": {
                "total_rows": total_rows,
                "unattributed_rows": unattr_rows,
                "unattributed_row_pct": 100.0 if total_rows else 0.0,
                "unattributed_net_gbp": round(unattr_net, 2),
                "unattributed_net_pct": 100.0 if total_net else 0.0,
            },
        }

    ref_date = identified["InvoiceDate"].max() + pd.Timedelta(days=1)

    # Order-level aggregation per customer (vectorized, zero Python lambdas)
    cust_agg = (
        identified.groupby("CustomerID", sort=False)
        .agg(
            last_purchase=("InvoiceDate", "max"),
            first_purchase=("InvoiceDate", "min"),
            frequency=("FulfilledInvoice", "nunique"),
            monetary_net=("LineTotal", "sum"),
            units_net=("Quantity", "sum"),
            country=("Country", "first"),
        )
        .reset_index()
    )
    cust_agg["recency_days"] = (ref_date - cust_agg["last_purchase"]).dt.days
    cust_agg = cust_agg[cust_agg["frequency"] > 0].copy()

    n_customers = len(cust_agg)
    repeat_customers = int((cust_agg["frequency"] >= 2).sum())
    repeat_rate_pct = round(repeat_customers / n_customers * 100.0, 2) if n_customers > 0 else 0.0

    # Frequency buckets
    freq_bins = [
        ("1 Order (One-time)", int((cust_agg["frequency"] == 1).sum())),
        ("2–3 Orders", int(((cust_agg["frequency"] >= 2) & (cust_agg["frequency"] <= 3)).sum())),
        ("4–10 Orders", int(((cust_agg["frequency"] >= 4) & (cust_agg["frequency"] <= 10)).sum())),
        ("11+ Orders (High Frequency)", int((cust_agg["frequency"] >= 11).sum())),
    ]

    # RFM scoring via rank quantiles (1-5)
    cust_agg["r_score"] = pd.qcut(cust_agg["recency_days"].rank(method="first"), 5, labels=[5, 4, 3, 2, 1]).astype(int)
    cust_agg["f_score"] = pd.qcut(cust_agg["frequency"].rank(method="first"), 5, labels=[1, 2, 3, 4, 5]).astype(int)
    cust_agg["m_score"] = pd.qcut(cust_agg["monetary_net"].rank(method="first"), 5, labels=[1, 2, 3, 4, 5]).astype(int)

    def _segment(row: pd.Series) -> str:
        r, f, m = row["r_score"], row["f_score"], row["m_score"]
        if r >= 4 and f >= 4 and m >= 4:
            return "Champions"
        if f >= 3 and m >= 3 and r >= 3:
            return "Loyal Customers"
        if r >= 4 and f <= 2:
            return "Recent / New"
        if r <= 2 and (f >= 3 or m >= 4):
            return "At-Risk High Value"
        if r <= 2 and f <= 2:
            return "Hibernating"
        return "Potential Loyalists"

    cust_agg["segment"] = cust_agg.apply(_segment, axis=1)

    seg_summary = (
        cust_agg.groupby("segment")
        .agg(
            customers=("CustomerID", "count"),
            net_value=("monetary_net", "sum"),
            avg_frequency=("frequency", "mean"),
            avg_recency_days=("recency_days", "mean"),
        )
        .reset_index()
        .sort_values("net_value", ascending=False)
    )
    total_ident_net = float(cust_agg["monetary_net"].sum()) or 1.0

    # Value concentration (Pareto)
    sorted_m = cust_agg.sort_values("monetary_net", ascending=False)
    top_10_n = max(1, int(np.ceil(0.10 * n_customers)))
    top_20_n = max(1, int(np.ceil(0.20 * n_customers)))
    top_10_share = round(float(sorted_m.head(top_10_n)["monetary_net"].sum() / total_ident_net * 100.0), 2)
    top_20_share = round(float(sorted_m.head(top_20_n)["monetary_net"].sum() / total_ident_net * 100.0), 2)

    # At-Risk High Value spotlight
    at_risk = (
        cust_agg[cust_agg["segment"] == "At-Risk High Value"]
        .sort_values("monetary_net", ascending=False)
        .head(10)
    )

    # Monthly Cohort Retention (for positive purchase invoices, recent 12 cohorts, horizons 0..5)
    pos_ident = identified[~identified["IsCancellation"]].copy()
    pos_ident["OrderMonth"] = pos_ident["InvoiceDate"].dt.to_period("M")
    first_month = pos_ident.groupby("CustomerID")["OrderMonth"].min().rename("CohortMonth")
    pos_ident = pos_ident.join(first_month, on="CustomerID")
    pos_ident["CohortIndex"] = (pos_ident["OrderMonth"] - pos_ident["CohortMonth"]).apply(lambda x: x.n)

    cohort_counts = (
        pos_ident[pos_ident["CohortIndex"].between(0, 5)]
        .groupby(["CohortMonth", "CohortIndex"])["CustomerID"]
        .nunique()
        .unstack(fill_value=0)
    )
    cohort_rows: list[dict] = []
    for cohort_m, row in cohort_counts.tail(12).iterrows():
        base = int(row.get(0, 0))
        if base == 0:
            continue
        cohort_rows.append(
            {
                "cohort": str(cohort_m),
                "size": base,
                "m0": 100.0,
                "m1": round(float(row.get(1, 0) / base * 100.0), 1) if 1 in row else None,
                "m2": round(float(row.get(2, 0) / base * 100.0), 1) if 2 in row else None,
                "m3": round(float(row.get(3, 0) / base * 100.0), 1) if 3 in row else None,
                "m4": round(float(row.get(4, 0) / base * 100.0), 1) if 4 in row else None,
                "m5": round(float(row.get(5, 0) / base * 100.0), 1) if 5 in row else None,
            }
        )

    return {
        "empty": False,
        "attribution": {
            "total_rows": total_rows,
            "identified_rows": len(identified),
            "unattributed_rows": unattr_rows,
            "unattributed_row_pct": round(unattr_rows / total_rows * 100.0, 2) if total_rows else 0.0,
            "total_net_gbp": round(total_net, 2),
            "identified_net_gbp": round(total_ident_net, 2),
            "unattributed_net_gbp": round(unattr_net, 2),
            "unattributed_net_pct": round(unattr_net / total_net * 100.0, 2) if total_net else 0.0,
            "note": "Unattributed rows lack CustomerID and are excluded from RFM/cohort metrics rather than merged into a synthetic customer.",
        },
        "summary": {
            "identified_customers": n_customers,
            "repeat_customers": repeat_customers,
            "repeat_rate_pct": repeat_rate_pct,
            "median_frequency": int(cust_agg["frequency"].median()),
            "median_monetary_gbp": round(float(cust_agg["monetary_net"].median()), 2),
            "top_10_pct_revenue_share": top_10_share,
            "top_20_pct_revenue_share": top_20_share,
        },
        "frequency_distribution": [{"bucket": b, "customers": c} for b, c in freq_bins],
        "rfm_segments": [
            {
                "segment": str(r["segment"]),
                "customers": int(r["customers"]),
                "customer_share_pct": round(float(r["customers"] / n_customers * 100.0), 1),
                "net_value_gbp": round(float(r["net_value"]), 2),
                "revenue_share_pct": round(float(r["net_value"] / total_ident_net * 100.0), 1),
                "avg_frequency": round(float(r["avg_frequency"]), 1),
                "avg_recency_days": round(float(r["avg_recency_days"]), 1),
            }
            for _, r in seg_summary.iterrows()
        ],
        "at_risk_customers": [
            {
                "customer_id": int(r["CustomerID"]),
                "country": str(r["country"]),
                "frequency": int(r["frequency"]),
                "recency_days": int(r["recency_days"]),
                "net_value_gbp": round(float(r["monetary_net"]), 2),
            }
            for _, r in at_risk.iterrows()
        ],
        "cohorts": cohort_rows,
    }
