"""Reproducible data ingestion, validation, and Truth Engine cleaning pipeline."""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import pandas as pd

from backend.config import (
    AUDIT_JSON_PATH,
    CLEAN_PARQUET_PATH,
    OPERATIONAL_STOCK_CODES,
    PROCESSED_DIR,
    RAW_ZIP_PATH,
)

logger = logging.getLogger("retailiq.pipeline")


def load_raw_workbook(zip_path: Path = RAW_ZIP_PATH) -> tuple[pd.DataFrame, dict]:
    """Load both worksheets from the unmodified UCI Online Retail II ZIP archive."""
    if not zip_path.exists():
        raise FileNotFoundError(f"Raw dataset archive not found at {zip_path}")

    sheet_stats: list[dict] = []
    frames: list[pd.DataFrame] = []

    with ZipFile(zip_path, "r") as zf:
        excel_names = [n for n in zf.namelist() if n.endswith(".xlsx")]
        if not excel_names:
            raise ValueError("No .xlsx workbook found inside raw ZIP archive.")
        with zf.open(excel_names[0]) as fh:
            xl = pd.ExcelFile(fh, engine="openpyxl")
            for sheet_name in xl.sheet_names:
                df_sheet = xl.parse(sheet_name)
                df_sheet["SourceSheet"] = sheet_name
                sheet_stats.append(
                    {
                        "sheet": sheet_name,
                        "rows": int(len(df_sheet)),
                        "date_min": str(df_sheet["InvoiceDate"].min()),
                        "date_max": str(df_sheet["InvoiceDate"].max()),
                        "missing_customer_id": int(df_sheet["Customer ID"].isna().sum()),
                        "missing_description": int(df_sheet["Description"].isna().sum()),
                    }
                )
                frames.append(df_sheet)

    raw_df = pd.concat(frames, ignore_index=True)
    raw_df = raw_df.rename(columns={"Customer ID": "CustomerID"})
    raw_df["Invoice"] = raw_df["Invoice"].astype(str).str.strip()
    raw_df["StockCode"] = raw_df["StockCode"].astype(str).str.strip()
    raw_df["Description"] = raw_df["Description"].where(raw_df["Description"].notna(), None)
    raw_df["Country"] = raw_df["Country"].astype(str).str.strip()
    raw_df["InvoiceDate"] = pd.to_datetime(raw_df["InvoiceDate"])
    raw_df["Quantity"] = pd.to_numeric(raw_df["Quantity"], errors="coerce").fillna(0).astype("int64")
    raw_df["Price"] = pd.to_numeric(raw_df["Price"], errors="coerce").fillna(0.0).astype("float64")
    raw_df["LineTotal"] = raw_df["Quantity"] * raw_df["Price"]

    meta = {
        "archive_name": zip_path.name,
        "archive_bytes": int(zip_path.stat().st_size),
        "sheets": sheet_stats,
        "raw_total_rows": int(len(raw_df)),
        "date_min": str(raw_df["InvoiceDate"].min()),
        "date_max": str(raw_df["InvoiceDate"].max()),
    }
    return raw_df, meta


def _compute_snapshot_metrics(df: pd.DataFrame) -> dict:
    """Compute standardized business metrics on a transaction dataframe."""
    inv = df["Invoice"].astype(str)
    is_cancel = inv.str.startswith("C", na=False)
    pos_sales = df[~is_cancel & (df["Quantity"] > 0) & (df["Price"] > 0)]
    cancel_rows = df[is_cancel]

    gross_sales = float(pos_sales["LineTotal"].sum())
    cancel_value = float(cancel_rows["LineTotal"].sum())  # typically negative
    net_value = float(df["LineTotal"].sum())
    units_gross = int(pos_sales["Quantity"].sum())
    units_net = int(df["Quantity"].sum())
    distinct_invoices = int(pos_sales["Invoice"].nunique())
    cancel_invoices = int(cancel_rows["Invoice"].nunique())
    aov = float(gross_sales / distinct_invoices) if distinct_invoices > 0 else 0.0
    cancel_rate_pct = float(abs(cancel_value) / gross_sales * 100.0) if gross_sales > 0 else 0.0

    return {
        "row_count": int(len(df)),
        "net_transaction_value": round(net_value, 2),
        "gross_sales_value": round(gross_sales, 2),
        "cancellation_value": round(cancel_value, 2),
        "units_sold_net": units_net,
        "units_sold_gross": units_gross,
        "distinct_invoices": distinct_invoices,
        "cancellation_invoices": cancel_invoices,
        "average_order_value": round(aov, 2),
        "active_products": int(df["StockCode"].nunique()),
        "identified_customers": int(df["CustomerID"].dropna().nunique()),
        "missing_customer_rows": int(df["CustomerID"].isna().sum()),
        "cancellation_rate_pct": round(cancel_rate_pct, 2),
    }


def run_pipeline(force: bool = False) -> dict:
    """Execute the full Truth Engine cleaning pipeline and persist Parquet + audit JSON."""
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    if not force and CLEAN_PARQUET_PATH.exists() and AUDIT_JSON_PATH.exists():
        with AUDIT_JSON_PATH.open("r", encoding="utf-8") as fh:
            return json.load(fh)

    logger.info("Loading raw UCI Online Retail II workbook...")
    raw_df, raw_meta = load_raw_workbook()
    raw_metrics = _compute_snapshot_metrics(raw_df)

    # Top products BEFORE cleaning (raw, including cancellations/overlaps/operational codes)
    raw_top_products = (
        raw_df.groupby(["StockCode", "Description"], dropna=False)["LineTotal"]
        .sum()
        .reset_index()
        .sort_values("LineTotal", ascending=False)
        .head(5)
    )
    raw_top_gross_only = (
        raw_df[raw_df["Quantity"] > 0]
        .groupby(["StockCode", "Description"], dropna=False)["LineTotal"]
        .sum()
        .reset_index()
        .sort_values("LineTotal", ascending=False)
        .head(5)
    )

    dedup_cols = ["Invoice", "StockCode", "Description", "Quantity", "InvoiceDate", "Price", "CustomerID", "Country"]
    audit_steps: list[dict] = []
    df = raw_df.copy()

    # Step 1: Remove exact duplicates (distinguishing cross-sheet Dec 1-9 2010 overlap vs intra-sheet)
    is_dup = df.duplicated(subset=dedup_cols, keep="first")
    dup_df = df[is_dup]
    # Check how many duplicates fall in the Dec 1-9, 2010 overlap window from Year 2010-2011
    overlap_mask = is_dup & (df["SourceSheet"] == "Year 2010-2011") & (df["InvoiceDate"] >= "2010-12-01") & (df["InvoiceDate"] <= "2010-12-09 23:59:59")
    audit_steps.append(
        {
            "rule_id": "R1_DEDUPLICATE_EXACT",
            "title": "Deduplicate Cross-Sheet Overlap & Exact Duplicate Lines",
            "description": (
                "Both Excel worksheets overlap on 1–9 Dec 2010 (~22.5k rows), plus intra-sheet exact duplicates. "
                "Keeping the first occurrence prevents double-counting December 2010 revenue."
            ),
            "rows_affected": int(is_dup.sum()),
            "overlap_dec2010_rows": int(overlap_mask.sum()),
            "intra_sheet_other_rows": int(is_dup.sum() - overlap_mask.sum()),
            "value_impact_gbp": round(float(dup_df["LineTotal"].sum()), 2),
            "action": "excluded",
        }
    )
    df = df[~is_dup].copy()

    # Step 2: Exclude negative prices (Adjust bad debt, StockCode B)
    neg_price_mask = df["Price"] < 0
    audit_steps.append(
        {
            "rule_id": "R2_EXCLUDE_NEGATIVE_PRICE",
            "title": "Exclude Negative-Price Bad-Debt Adjustments",
            "description": "Rows with Price < 0 (StockCode 'B', Adjust bad debt) are accounting write-offs, not product sales.",
            "rows_affected": int(neg_price_mask.sum()),
            "value_impact_gbp": round(float(df.loc[neg_price_mask, "LineTotal"].sum()), 2),
            "action": "excluded",
        }
    )
    df = df[~neg_price_mask].copy()

    # Step 3: Exclude zero-price lines
    zero_price_mask = df["Price"] == 0
    audit_steps.append(
        {
            "rule_id": "R3_EXCLUDE_ZERO_PRICE",
            "title": "Exclude Zero-Price & Unpriced Adjustment Lines",
            "description": "Lines with Price == 0 carry £0 transaction value (samples, damaged write-offs, unpriced entries) and distort AOV/unit-price averages.",
            "rows_affected": int(zero_price_mask.sum()),
            "value_impact_gbp": 0.0,
            "action": "excluded",
        }
    )
    df = df[~zero_price_mask].copy()

    # Step 4: Non-cancellation negative or zero quantities
    is_cancel = df["Invoice"].str.startswith("C", na=False)
    non_cancel_neg_qty = (~is_cancel) & (df["Quantity"] <= 0)
    audit_steps.append(
        {
            "rule_id": "R4_EXCLUDE_NON_CANCEL_NEG_QTY",
            "title": "Exclude Non-Cancellation Negative/Zero Quantities",
            "description": "Rows with Quantity <= 0 that lack a 'C' cancellation invoice prefix represent stock/system adjustments rather than customer returns.",
            "rows_affected": int(non_cancel_neg_qty.sum()),
            "value_impact_gbp": round(float(df.loc[non_cancel_neg_qty, "LineTotal"].sum()), 2),
            "action": "excluded",
        }
    )
    df = df[~non_cancel_neg_qty].copy()

    # Step 5: Flag operational / non-product StockCodes (keep in dataset with flag, exclude test/adjust from merchandise)
    sc_upper = df["StockCode"].str.upper()
    is_operational = sc_upper.isin(OPERATIONAL_STOCK_CODES) | sc_upper.str.startswith("TEST") | sc_upper.str.startswith("ADJUST")
    op_rows = df[is_operational]
    audit_steps.append(
        {
            "rule_id": "R5_FLAG_OPERATIONAL_CODES",
            "title": "Flag Non-Product Operational & Fee StockCodes",
            "description": "Codes such as POST, DOT, M (Manual), D (Discount), BANK CHARGES, AMAZONFEE, CRUK, TEST, and ADJUST are flagged as operational rather than retail merchandise.",
            "rows_affected": int(is_operational.sum()),
            "value_impact_gbp": round(float(op_rows["LineTotal"].sum()), 2),
            "action": "flagged",
        }
    )

    # Step 6: Preserve Cancellations ('C' invoices)
    df["IsCancellation"] = df["Invoice"].str.startswith("C", na=False)
    df["IsOperationalCode"] = is_operational
    df["HasCustomerID"] = df["CustomerID"].notna()
    df["IsValidMerchandise"] = (~df["IsOperationalCode"]) & (df["Price"] > 0)

    cancel_subset = df[df["IsCancellation"]]
    audit_steps.append(
        {
            "rule_id": "R6_PRESERVE_CANCELLATIONS",
            "title": "Preserve Cancellation Invoices ('C') for Net Revenue",
            "description": "Cancellation lines are retained with negative quantities so Net Transaction Value reflects true net demand after returns/cancellations.",
            "rows_affected": int(len(cancel_subset)),
            "value_impact_gbp": round(float(cancel_subset["LineTotal"].sum()), 2),
            "action": "retained_and_flagged",
        }
    )

    # Step 7: Preserve Missing CustomerID for overall totals, exclude only in Customer Intelligence
    missing_cust_df = df[~df["HasCustomerID"]]
    audit_steps.append(
        {
            "rule_id": "R7_PRESERVE_GUEST_ROWS",
            "title": "Preserve Unattributed (Missing CustomerID) Transactions",
            "description": "Rows missing CustomerID are kept for overall revenue, product, and country totals, and excluded ONLY in customer-level RFM/cohort views.",
            "rows_affected": int(len(missing_cust_df)),
            "value_impact_gbp": round(float(missing_cust_df["LineTotal"].sum()), 2),
            "action": "retained_and_flagged",
        }
    )

    # Clean up Description whitespace
    df["Description"] = df["Description"].fillna("Unspecified Product").astype(str).str.strip()
    df["YearMonth"] = df["InvoiceDate"].dt.to_period("M").astype(str)
    df["WeekStart"] = (df["InvoiceDate"] - pd.to_timedelta(df["InvoiceDate"].dt.weekday, unit="D")).dt.strftime("%Y-%m-%d")

    # Persist cleaned Parquet
    df.to_parquet(CLEAN_PARQUET_PATH, index=False)

    # Compute Clean metrics (all retained rows vs merchandise-only)
    clean_metrics = _compute_snapshot_metrics(df)
    merch_df = df[df["IsValidMerchandise"]]
    merch_metrics = _compute_snapshot_metrics(merch_df)

    # Top products AFTER cleaning (net merchandise)
    clean_top_products = (
        merch_df.groupby(["StockCode", "Description"], dropna=False)["LineTotal"]
        .sum()
        .reset_index()
        .sort_values("LineTotal", ascending=False)
        .head(5)
    )

    # Cleaning impact example: Product #23843 (PAPER CRAFT , LITTLE BIRDIE) and #23166 (MEDIUM CERAMIC TOP STORAGE JAR)
    def _product_impact(code: str) -> dict:
        r_gross = float(raw_df[(raw_df["StockCode"] == code) & (raw_df["Quantity"] > 0)]["LineTotal"].sum())
        r_net = float(raw_df[raw_df["StockCode"] == code]["LineTotal"].sum())
        c_net = float(merch_df[merch_df["StockCode"] == code]["LineTotal"].sum())
        desc_vals = merch_df.loc[merch_df["StockCode"] == code, "Description"].dropna().unique()
        desc = str(desc_vals[0]) if len(desc_vals) > 0 else code
        return {
            "stock_code": code,
            "description": desc,
            "gross_uncleaned_gbp": round(r_gross, 2),
            "net_after_cancellations_gbp": round(c_net, 2),
            "difference_gbp": round(r_gross - c_net, 2),
        }

    # Transparent Data Quality Score (0-100)
    raw_n = len(raw_df)
    dup_rate = float(is_dup.sum() / raw_n)
    invalid_price_qty_rate = float((raw_df["Price"] <= 0).sum() / raw_n)
    missing_cust_rate = float(raw_df["CustomerID"].isna().sum() / raw_n)
    missing_desc_rate = float(raw_df["Description"].isna().sum() / raw_n)
    op_code_rate = float(is_operational.sum() / len(df))

    # Weighted 100-point formula
    completeness_score = max(0.0, 100.0 * (1.0 - (0.75 * missing_cust_rate + 0.25 * missing_desc_rate)))
    uniqueness_score = max(0.0, 100.0 * (1.0 - dup_rate))
    validity_score = max(0.0, 100.0 * (1.0 - invalid_price_qty_rate))
    product_integrity_score = max(0.0, 100.0 * (1.0 - op_code_rate))
    overall_dq_score = round(
        0.30 * completeness_score
        + 0.30 * uniqueness_score
        + 0.25 * validity_score
        + 0.15 * product_integrity_score,
        1,
    )

    dq_formula = {
        "overall_score": overall_dq_score,
        "formula_description": (
            "Weighted average: 30% Completeness (CustomerID & Description non-null), "
            "30% Uniqueness (1 - duplicate/overlap rate), "
            "25% Validity (1 - zero/negative price rate), "
            "15% Product Integrity (1 - non-product operational code rate)."
        ),
        "components": [
            {"name": "Completeness", "weight": 0.30, "score": round(completeness_score, 1), "detail": f"{missing_cust_rate*100:.2f}% missing CustomerID, {missing_desc_rate*100:.2f}% missing Description"},
            {"name": "Uniqueness", "weight": 0.30, "score": round(uniqueness_score, 1), "detail": f"{dup_rate*100:.2f}% exact duplicate / cross-sheet overlap rows"},
            {"name": "Validity", "weight": 0.25, "score": round(validity_score, 1), "detail": f"{invalid_price_qty_rate*100:.2f}% zero or negative unit price rows"},
            {"name": "Product Integrity", "weight": 0.15, "score": round(product_integrity_score, 1), "detail": f"{op_code_rate*100:.2f}% non-merchandise operational StockCodes"},
        ],
    }

    warnings = [
        {
            "severity": "high",
            "title": "Cross-sheet Dec 1–9, 2010 Overlap Detected",
            "detail": f"{int(overlap_mask.sum()):,} duplicate rows in 'Year 2010-2011' overlap with 'Year 2009-2010' (1–9 Dec 2010). Deduplication removed £{round(float(dup_df['LineTotal'].sum()), 2):,.2f} in double-counted transactions.",
        },
        {
            "severity": "high",
            "title": "Mega-Order Immediate Cancellations Distort Gross Rankings",
            "detail": "StockCodes 23843 (£168,469.60) and 23166 (£77,183.60) had single-invoice bulk orders cancelled within 12–16 minutes. Counting gross sales without cancellations falsely ranks them as top performers.",
        },
        {
            "severity": "medium",
            "title": "22.77% of Raw Lines Lack CustomerID",
            "detail": "Unattributed transactions are preserved in total revenue/product metrics but excluded from customer-level RFM and cohort retention.",
        },
    ]

    audit_payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "raw_meta": raw_meta,
        "raw_metrics": raw_metrics,
        "clean_metrics": clean_metrics,
        "merchandise_metrics": merch_metrics,
        "audit_steps": audit_steps,
        "data_quality": dq_formula,
        "warnings": warnings,
        "cleaning_impact_examples": {
            "raw_top_gross_without_cancellations": [
                {"stock_code": str(r["StockCode"]), "description": str(r["Description"]), "value_gbp": round(float(r["LineTotal"]), 2)}
                for _, r in raw_top_gross_only.iterrows()
            ],
            "clean_top_net_merchandise": [
                {"stock_code": str(r["StockCode"]), "description": str(r["Description"]), "value_gbp": round(float(r["LineTotal"]), 2)}
                for _, r in clean_top_products.iterrows()
            ],
            "reversal_spotlights": [_product_impact("23843"), _product_impact("23166")],
        },
    }

    with AUDIT_JSON_PATH.open("w", encoding="utf-8") as fh:
        json.dump(audit_payload, fh, indent=2)

    logger.info("Pipeline complete. Clean rows: %s -> %s", f"{len(raw_df):,}", f"{len(df):,}")
    return audit_payload


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    result = run_pipeline(force=True)
    print(json.dumps({k: result[k] for k in ["raw_meta", "raw_metrics", "clean_metrics", "merchandise_metrics", "data_quality"]}, indent=2))
