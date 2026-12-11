"""Truth Engine — Data Quality Intelligence and Cleaning Impact Analytics."""

from __future__ import annotations

from backend.data_store import get_audit_report, get_transactions


def get_truth_engine_report() -> dict:
    """Return the complete Truth Engine audit, before/after comparison, and December 2010 overlap proof."""
    audit = get_audit_report()
    df = get_transactions()

    # Compute before/after comparison table for easy UI rendering
    raw_m = audit["raw_metrics"]
    clean_m = audit["clean_metrics"]
    merch_m = audit["merchandise_metrics"]

    comparison_rows = [
        {
            "metric": "Transaction Lines",
            "unit": "Rows",
            "raw": raw_m["row_count"],
            "clean_all": clean_m["row_count"],
            "clean_merchandise": merch_m["row_count"],
            "delta_raw_to_merch": merch_m["row_count"] - raw_m["row_count"],
        },
        {
            "metric": "Net Transaction Value",
            "unit": "GBP (£)",
            "raw": raw_m["net_transaction_value"],
            "clean_all": clean_m["net_transaction_value"],
            "clean_merchandise": merch_m["net_transaction_value"],
            "delta_raw_to_merch": round(merch_m["net_transaction_value"] - raw_m["net_transaction_value"], 2),
        },
        {
            "metric": "Gross Sales Value",
            "unit": "GBP (£)",
            "raw": raw_m["gross_sales_value"],
            "clean_all": clean_m["gross_sales_value"],
            "clean_merchandise": merch_m["gross_sales_value"],
            "delta_raw_to_merch": round(merch_m["gross_sales_value"] - raw_m["gross_sales_value"], 2),
        },
        {
            "metric": "Cancellation Value",
            "unit": "GBP (£)",
            "raw": raw_m["cancellation_value"],
            "clean_all": clean_m["cancellation_value"],
            "clean_merchandise": merch_m["cancellation_value"],
            "delta_raw_to_merch": round(merch_m["cancellation_value"] - raw_m["cancellation_value"], 2),
        },
        {
            "metric": "Distinct Fulfilled Invoices",
            "unit": "Invoices",
            "raw": raw_m["distinct_invoices"],
            "clean_all": clean_m["distinct_invoices"],
            "clean_merchandise": merch_m["distinct_invoices"],
            "delta_raw_to_merch": merch_m["distinct_invoices"] - raw_m["distinct_invoices"],
        },
        {
            "metric": "Average Order Value (AOV)",
            "unit": "GBP (£)",
            "raw": raw_m["average_order_value"],
            "clean_all": clean_m["average_order_value"],
            "clean_merchandise": merch_m["average_order_value"],
            "delta_raw_to_merch": round(merch_m["average_order_value"] - raw_m["average_order_value"], 2),
        },
        {
            "metric": "Active Products",
            "unit": "StockCodes",
            "raw": raw_m["active_products"],
            "clean_all": clean_m["active_products"],
            "clean_merchandise": merch_m["active_products"],
            "delta_raw_to_merch": merch_m["active_products"] - raw_m["active_products"],
        },
    ]

    # Operational code breakdown from clean parquet
    op_df = df[df["IsOperationalCode"]]
    op_summary = (
        op_df.groupby("StockCode")
        .agg(rows=("LineTotal", "count"), net_value=("LineTotal", "sum"))
        .reset_index()
        .sort_values("rows", ascending=False)
        .head(10)
    )

    return {
        "generated_at": audit["generated_at"],
        "raw_meta": audit["raw_meta"],
        "data_quality": audit["data_quality"],
        "audit_steps": audit["audit_steps"],
        "comparison_table": comparison_rows,
        "warnings": audit["warnings"],
        "cleaning_impact_examples": audit["cleaning_impact_examples"],
        "operational_code_breakdown": [
            {
                "stock_code": str(r["StockCode"]),
                "rows": int(r["rows"]),
                "net_value_gbp": round(float(r["net_value"]), 2),
            }
            for _, r in op_summary.iterrows()
        ],
    }
