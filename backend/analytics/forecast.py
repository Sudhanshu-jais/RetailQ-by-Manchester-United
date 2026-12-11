"""Forecast Lab — Serves locally trained RandomForest, HistGradientBoosting, Ridge, and baselines."""

from __future__ import annotations

from backend.ml_train import train_all_models


def run_forecast_lab(target: str = "net_value_gbp", test_weeks: int = 12) -> dict:
    """Return chronological evaluation & predictions from locally trained models in data/models/."""
    if target not in {"net_value_gbp", "units_net"}:
        raise ValueError("target must be 'net_value_gbp' or 'units_net'")

    manifest = train_all_models(force=False)
    res = manifest["forecast_targets"][target]

    return {
        "target": target,
        "target_label": "Weekly Net Merchandise Value (£)" if target == "net_value_gbp" else "Weekly Net Units Sold",
        "unit": "GBP (£)" if target == "net_value_gbp" else "Units",
        "trained_at": manifest["trained_at"],
        "artifact_path": res["artifact_path"],
        "split": res["split"],
        "features": res["features"],
        "feature_importances": res["feature_importances"],
        "models": res["models"],
        "verdict": res["verdict"],
        "beats_baseline": res["beats_baseline"],
        "series": res["series"],
        "limitations": [
            "Only 2 years (~104 weeks) of historical data are available, limiting multi-year holiday seasonality learning.",
            "Large B2B wholesale spikes in Q4 create high variance that cannot be predicted from transaction history alone.",
            "Forecasts demand only—cannot prescribe reorder quantities without stock-on-hand and supplier lead times.",
        ],
    }
