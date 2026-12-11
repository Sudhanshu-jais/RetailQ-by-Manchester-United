"""Cached in-memory data store with pre-vectorized columns for sub-100ms analytical queries."""

from __future__ import annotations

import json
from functools import lru_cache

import numpy as np
import pandas as pd

from backend.config import AUDIT_JSON_PATH, CLEAN_PARQUET_PATH
from backend.pipeline import run_pipeline


@lru_cache(maxsize=1)
def get_transactions() -> pd.DataFrame:
    """Return the cleaned transactions DataFrame with vectorized helper columns."""
    if not CLEAN_PARQUET_PATH.exists():
        run_pipeline(force=False)
    df = pd.read_parquet(CLEAN_PARQUET_PATH)
    df["InvoiceDate"] = pd.to_datetime(df["InvoiceDate"])

    # Pre-compute vectorized columns to avoid slow Python lambdas inside groupby.agg()
    is_cancel = df["IsCancellation"].to_numpy(dtype=bool)
    line_total = df["LineTotal"].to_numpy(dtype=float)
    df["GrossLineTotal"] = np.where(~is_cancel, line_total, 0.0)
    df["CancelAbsTotal"] = np.where(is_cancel, np.abs(line_total), 0.0)
    df["FulfilledInvoice"] = df["Invoice"].where(~is_cancel, None)
    return df


@lru_cache(maxsize=1)
def get_audit_report() -> dict:
    """Return the Truth Engine audit JSON."""
    if not AUDIT_JSON_PATH.exists():
        run_pipeline(force=False)
    with AUDIT_JSON_PATH.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def filter_transactions(
    df: pd.DataFrame,
    start_date: str | None = None,
    end_date: str | None = None,
    country: str | None = None,
    stock_code: str | None = None,
    customer_id: float | int | None = None,
    merchandise_only: bool = True,
) -> pd.DataFrame:
    """Apply standard dashboard filters without mutating the cached DataFrame."""
    mask = pd.Series(True, index=df.index)
    if merchandise_only:
        mask &= df["IsValidMerchandise"]
    if start_date:
        mask &= df["InvoiceDate"] >= pd.to_datetime(start_date)
    if end_date:
        end_dt = pd.to_datetime(end_date) + pd.Timedelta(days=1) - pd.Timedelta(seconds=1)
        mask &= df["InvoiceDate"] <= end_dt
    if country and country != "ALL":
        mask &= df["Country"] == country
    if stock_code and stock_code != "ALL":
        mask &= df["StockCode"] == stock_code
    if customer_id is not None:
        mask &= df["CustomerID"] == float(customer_id)
    return df.loc[mask]
