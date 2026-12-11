# Dataset Inspection & Truth Engine Cleaning Documentation

## Source Dataset
- **Archive**: `data/raw/online_retail_II.zip` (45,622,418 bytes, unmodified)
- **Worksheets**:
  - `Year 2009-2010`: 525,461 rows (`2009-12-01 07:45:00` → `2010-12-09 20:01:00`)
  - `Year 2010-2011`: 541,910 rows (`2010-12-01 08:26:00` → `2011-12-09 12:50:00`)
- **Combined Raw Total**: 1,067,371 rows

## Key Empirical Findings
1. **Cross-Sheet Overlap (1–9 Dec 2010)**: Both worksheets overlap on `2010-12-01` through `2010-12-09` (22,523 rows in each sheet). Naive concatenation double-counts December 2010 revenue.
2. **Exact Duplicates**: 34,335 exact duplicate rows across the combined dataset (cross-sheet overlap + intra-sheet duplicates).
3. **Bad-Debt Negative Prices**: 5 rows with `Price < 0` (StockCode `B`, `Adjust bad debt`), totaling `-£158,676.14`.
4. **Zero-Price Lines**: 6,202 rows with `Price == 0` (damaged write-offs, free samples, unpriced entries).
5. **Non-Cancellation Negative/Zero Quantities**: 3,457 rows with `Quantity <= 0` lacking a `'C'` invoice prefix.
6. **Operational StockCodes**: Non-merchandise codes (`POST`, `DOT`, `M`, `D`, `BANK CHARGES`, `AMAZONFEE`, `CRUK`, `C2`, `PADS`, `ADJUST`, `TEST*`) distort product-level return rates—over half of raw "cancellation value" (`~£745k`) comes from operational/manual entries rather than merchandise returns (`£716,495.53`).
7. **Missing CustomerID**: 243,007 raw rows (`22.77%`) lack `CustomerID`. Preserved for overall sales/product/country totals; excluded only from customer-level RFM and cohort retention.

## Cleaning Impact Example (Where Cleaning Changes the Answer)
- **SKU `23843` (PAPER CRAFT , LITTLE BIRDIE)**: Uncleaned gross sales = `£168,469.60` (single invoice `581483` for 80,995 units on `2011-12-09 09:15`, cancelled 12 minutes later by `C581484`). True net merchandise = `£0.00`.
- **SKU `23166` (MEDIUM CERAMIC TOP STORAGE JAR)**: Uncleaned gross sales = `£81,416.73` (dominated by invoice `541431` for 74,215 units on `2011-01-18 10:01`, cancelled 16 minutes later by `C541433`). True net merchandise = `£4,233.13`.

## Transparent Data Quality Score Formula (93.7 / 100)
$$\text{DQ Score} = 0.30 \cdot \text{Completeness} + 0.30 \cdot \text{Uniqueness} + 0.25 \cdot \text{Validity} + 0.15 \cdot \text{Product Integrity}$$
