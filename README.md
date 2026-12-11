# RETAILIQ — Retail Decision Intelligence Platform

**Tagline:** *From Raw Transactions to Confident Business Decisions.*

Built for **Synapse_8 — PS-08: Online Retail Intelligence (Machine Learning)** using the unmodified UCI Online Retail II dataset (`data/raw/online_retail_II.zip`).

## Quick Start

### 1. Backend Setup & Pipeline
```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe -m backend.pipeline
```

### 2. Frontend Build
```powershell
cd frontend
npm.cmd install
npm.cmd run build
cd ..
```

### 3. Run RETAILIQ (Unified FastAPI + React App)
```powershell
.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```
Open <http://127.0.0.1:8000> in your browser.

### 4. Run Automated Tests
```powershell
.venv\Scripts\python.exe -m pytest -v
```

## Documentation
- [Architecture](docs/ARCHITECTURE.md)
- [Dataset Inspection & Truth Engine Cleaning](docs/DATASET_AND_CLEANING.md)
- [Forecast Model Evaluation](docs/MODEL_EVALUATION.md)
- [Competition Demo Walkthrough](docs/DEMO_WALKTHROUGH.md)

## Known Scope Limits
This historical benchmark (Dec 2009 – Dec 2011, single UK giftware retailer) contains no unit costs, COGS, stock-on-hand, supplier lead times, operating expenses, payroll, taxes, bank balances, or marketing spend. RETAILIQ therefore never claims to establish profit, cash flow, stockout risk, or safe reorder quantities.
