# Local Machine Learning Training & Model Evaluation

All models in RETAILIQ are **trained and evaluated locally** using `scikit-learn==1.5.2` on `data/processed/transactions_clean.parquet` via [backend/ml_train.py](file:///d:/application/Synapse_8-main/backend/ml_train.py). **Zero external AI/ML APIs are used.**

## 1. Weekly Sales Forecasting (`RandomForestRegressor`, `HistGradientBoostingRegressor`, `Ridge`)
- **Target**: Weekly Net Merchandise Value (`net_value_gbp`) and Weekly Net Units (`units_net`) across full weeks (≥ 30 fulfilled invoices).
- **Engineered Features (12 features, strictly past observations `<= t-1`)**:
  - **Lags**: `lag_1`, `lag_2`, `lag_4`, `lag_8`
  - **Rolling Statistics**: `rolling_mean_4`, `rolling_std_4`, `rolling_mean_8`
  - **Calendar / Seasonality**: `week_of_year`, `month`, `sin_woy`, `cos_woy`, `is_q4`
- **Chronological Split**: First `84` feature weeks train, final `12` later weeks holdout test (zero random shuffling).
- **Saved Artifacts**: `data/models/forecast_net_value_gbp.joblib`, `data/models/forecast_units_net.joblib`.

### Out-of-Sample Benchmark (`net_value_gbp`, 12-Week Holdout)
| Model | MAE (£) | RMSE (£) | MAPE (%) | WAPE (%) |
|---|---:|---:|---:|---:|
| **Manchester United** | **45,761.44** | **55,923.65** | 17.23% | **15.96%** |
| 4-Week Moving Average (Baseline) | 47,926.99 | 64,243.19 | **15.88%** | 16.72% |
| HistGradientBoosting Regressor | 57,272.16 | 64,070.20 | 21.21% | 19.98% |
| Naive Last-Week (Baseline) | 59,421.87 | 69,781.97 | 22.63% | 20.73% |
| Ridge Regression (Lags + Calendar) | 59,985.64 | 66,883.03 | 21.03% | 20.93% |

**Result**: The locally trained **Random Forest Regressor (200 trees)** outperformed both baselines on MAE (`£45,761.44` vs `£47,926.99`), RMSE (`£55,923.65` vs `£64,243.19`), and WAPE (`15.96%` vs `16.72%`).

## 2. Multivariate Anomaly Detection (`IsolationForest`)
- **Algorithm**: `IsolationForest(n_estimators=200, contamination=0.06, random_state=42)` with `StandardScaler`.
- **Features**: `net_value_gbp`, `cancel_rate_pct`, `invoices`, `aov_gbp`, `wow_pct`.
- **Saved Artifact**: `data/models/isolation_forest_weekly.joblib` + `data/models/training_manifest.json`.
- **Result**: Flagged **7** multivariate anomalous weeks out of 104 full weeks, integrated directly into **Silent Signals**.
