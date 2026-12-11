"""Thoroughly inspect data/raw/online_retail_II.zip without modifying the raw archive."""

from __future__ import annotations

import json
from pathlib import Path
from zipfile import ZipFile

import openpyxl
import pandas as pd

RAW_ZIP = Path(__file__).resolve().parents[1] / "data" / "raw" / "online_retail_II.zip"


def main() -> None:
    if not RAW_ZIP.exists():
        raise FileNotFoundError(f"Missing raw archive: {RAW_ZIP}")

    with ZipFile(RAW_ZIP) as zf:
        names = zf.namelist()
        print(f"Archive entries: {names}")
        with zf.open(names[0]) as fh:
            xl = pd.ExcelFile(fh, engine="openpyxl")
            print(f"Worksheets: {xl.sheet_names}")
            sheets = {}
            for name in xl.sheet_names:
                df = xl.parse(name)
                df["__sheet"] = name
                sheets[name] = df
                print(
                    f"\n--- Sheet: {name} ---\n"
                    f"Shape: {df.shape}\n"
                    f"Columns: {list(df.columns)}\n"
                    f"Dtypes:\n{df.dtypes}\n"
                    f"Date range: {df['InvoiceDate'].min()} -> {df['InvoiceDate'].max()}\n"
                    f"Null counts:\n{df.isna().sum()}"
                )

    combined = pd.concat(sheets.values(), ignore_index=True)
    print(f"\n=== COMBINED RAW ===")
    print(f"Total rows: {len(combined):,}")
    print(f"Date range: {combined['InvoiceDate'].min()} -> {combined['InvoiceDate'].max()}")

    # Check overlap between sheets
    s_names = list(sheets.keys())
    if len(s_names) == 2:
        s0, s1 = sheets[s_names[0]], sheets[s_names[1]]
        overlap_start = max(s0["InvoiceDate"].min(), s1["InvoiceDate"].min())
        overlap_end = min(s0["InvoiceDate"].max(), s1["InvoiceDate"].max())
        print(f"Sheet date overlap: {overlap_start} -> {overlap_end}")
        s0_ov = s0[(s0["InvoiceDate"] >= overlap_start) & (s0["InvoiceDate"] <= overlap_end)]
        s1_ov = s1[(s1["InvoiceDate"] >= overlap_start) & (s1["InvoiceDate"] <= overlap_end)]
        print(f"Rows in overlap window: sheet0={len(s0_ov):,}, sheet1={len(s1_ov):,}")

    # Normalize Invoice and StockCode to string for inspection
    inv_str = combined["Invoice"].astype(str).str.strip()
    sc_str = combined["StockCode"].astype(str).str.strip()

    is_cancel = inv_str.str.startswith("C", na=False)
    print(f"\nCancellation rows (Invoice starts with C): {is_cancel.sum():,}")
    print(f"Cancellation with Qty < 0: {(is_cancel & (combined['Quantity'] < 0)).sum():,}")
    print(f"Cancellation with Qty >= 0: {(is_cancel & (combined['Quantity'] >= 0)).sum():,}")
    print(f"Non-cancellation with Qty <= 0: {(~is_cancel & (combined['Quantity'] <= 0)).sum():,}")
    print(f"Price <= 0: {(combined['Price'] <= 0).sum():,}")
    print(f"Price < 0: {(combined['Price'] < 0).sum():,}")
    if (combined["Price"] < 0).sum() > 0:
        print("Negative price sample:")
        print(combined[combined["Price"] < 0][["Invoice", "StockCode", "Description", "Quantity", "Price", "Country"]].head(10))

    # Exact duplicates
    cols = [c for c in combined.columns if c != "__sheet"]
    exact_dups = combined.duplicated(subset=cols, keep="first").sum()
    print(f"\nExact duplicate rows across combined (excluding __sheet): {exact_dups:,}")
    for sname, sdf in sheets.items():
        sdups = sdf.duplicated(subset=cols, keep="first").sum()
        print(f"  Within {sname}: {sdups:,}")

    # Missing Customer ID
    missing_cust = combined["Customer ID"].isna().sum()
    print(f"\nMissing Customer ID: {missing_cust:,} ({missing_cust / len(combined) * 100:.2f}%)")
    print(f"Unique Customer IDs (non-null): {combined['Customer ID'].nunique():,}")

    # Non-numeric stock codes (not 5 digits + optional letters)
    standard_sc = sc_str.str.match(r"^\d{5}[A-Za-z]*$")
    non_std = combined[~standard_sc]
    print(f"\nNon-standard StockCode rows: {len(non_std):,}")
    print("Top non-standard StockCodes:")
    print(non_std["StockCode"].astype(str).value_counts().head(20))

    # Countries
    print(f"\nUnique Countries: {combined['Country'].nunique()}")
    print("Top 10 Countries by row count:")
    print(combined["Country"].value_counts().head(10))

    # Extreme line values
    combined["LineTotal"] = combined["Quantity"] * combined["Price"]
    print("\nTop 5 positive LineTotal rows:")
    print(combined.nlargest(5, "LineTotal")[["Invoice", "StockCode", "Description", "Quantity", "Price", "LineTotal", "InvoiceDate", "Customer ID"]])
    print("\nTop 5 most negative LineTotal rows:")
    print(combined.nsmallest(5, "LineTotal")[["Invoice", "StockCode", "Description", "Quantity", "Price", "LineTotal", "InvoiceDate", "Customer ID"]])


if __name__ == "__main__":
    main()
