# RETAILIQ — Retail Decision Intelligence Platform

**Tagline:** *From Raw Transactions to Confident Business Decisions.*

Built for **Synapse_8 — PS-08: Online Retail Intelligence (Machine Learning)**.

## Dual-Dataset Architecture

RETAILIQ supports two strictly isolated datasets selectable from the top header:

1. **Demo Store — NovaMart (Default, Synthetic)**
   - **Notice:** **100% synthetic demo data** generated with fixed seed `42` via [novamart_generator.py](backend/novamart_generator.py) (`data/novamart/`). Never represents real customer transactions.
   - **Scale:** 12 months (`2025-01-01` → `2025-12-31`), **500** fictional customers, **50** products across **12** categories, **5,000** orders (**4,657** Completed, **343** Cancelled), **10,938** order items.
   - **Revenue Formula:** `Net Sales = Gross Sales − Discounts` across **Completed** orders only. Cancelled orders are excluded (`£0`). Revenue is never called profit.
   - **Isolated Local ML:** [novamart_ml.py](backend/novamart_ml.py) trains daily & weekly sales forecasters, product demand trend predictors, and `IsolationForest` anomaly detectors saved to `data/models/novamart_*.joblib`.

2. **Original Dataset — UCI Online Retail II**
   - Unmodified official archive at `data/raw/online_retail_II.zip` (**1,067,371** raw rows across 2 worksheets, `2009-12-01` → `2011-12-09`).
   - Cleaned via [pipeline.py](backend/pipeline.py) (`data/processed/transactions_clean.parquet`) and modeled locally via [ml_train.py](backend/ml_train.py).

## Quick Start

### 1. Backend Setup, Data & Local ML Training
```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe -m backend.novamart_generator
.venv\Scripts\python.exe -m backend.novamart_ml
.venv\Scripts\python.exe -m backend.pipeline
.venv\Scripts\python.exe -m backend.ml_train
```

### 2. Frontend Build
```powershell
cd frontend
npm.cmd install
npm.cmd run build
cd ..
```

### 3. Run RETAILIQ
```powershell
.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```
Open <http://127.0.0.1:8000> in your browser.

### 4. Run Automated Tests
```powershell
.venv\Scripts\python.exe -m pytest -v
```
