# RETAILIQ Architecture

## System Overview
RETAILIQ is an integrated retail decision-intelligence platform built on top of the UCI Online Retail II dataset (`data/raw/online_retail_II.zip`).

```
data/raw/online_retail_II.zip (untouched)
   │
   ▼
backend/pipeline.py  ──► data/processed/transactions_clean.parquet
                     ──► data/processed/truth_engine_audit.json
   │
   ▼
backend/data_store.py (in-memory LRU cache)
   │
   ▼
backend/analytics/
  ├── overview.py      (Executive KPIs, trends, products, countries)
  ├── truth_engine.py  (DQ score, audit trail, before/after comparison)
  ├── root_cause.py    (Midpoint volume/price/cancellation decomposition)
  ├── simulator.py     (Historical counterfactual scenarios)
  ├── signals.py       (Modified Z-Score & IQR anomaly detection)
  ├── customers.py     (RFM segmentation & monthly cohort retention)
  ├── forecast.py      (Chronological train/test split & Ridge seasonal model)
  └── reports.py       (Evidence-based JSON, CSV, and PDF exports)
   │
   ▼
backend/main.py (FastAPI REST API + static React dist serving)
   │
   ▼
frontend/ (React 19 + TypeScript + Tailwind CSS v4 + Recharts + Lucide)
```

## Design Boundaries
- **Raw Data Isolation**: `data/raw/online_retail_II.zip` is never modified or extracted in-place; all processed outputs live in `data/processed/`.
- **Single Source of Truth**: Metric definitions (`backend/config.py`) and scope limitations are shared across API responses, UI tooltips, and exported PDF/CSV reports.
- **No Unnecessary Database**: Reading a 1.03M-row columnar Parquet file into memory via PyArrow takes <1s and enables sub-50ms analytical aggregations without PostgreSQL overhead.
