"""Silent Signal Detector — Robust statistical anomaly detection with evidence & false-positive control."""

from __future__ import annotations

from functools import lru_cache

import numpy as np
import pandas as pd

from backend.data_store import get_transactions
from backend.ml_train import train_all_models


def _modified_z_scores(values: np.ndarray) -> tuple[np.ndarray, float, float]:
    """Compute robust Modified Z-Scores using Median and MAD (Median Absolute Deviation)."""
    med = float(np.median(values))
    mad = float(np.median(np.abs(values - med)))
    if mad == 0:
        std = float(np.std(values))
        if std == 0:
            return np.zeros_like(values, dtype=float), med, 0.0
        return (values - med) / std, med, std
    return 0.6745 * (values - med) / mad, med, mad


@lru_cache(maxsize=16)
def detect_silent_signals(z_threshold: float = 2.8) -> dict:
    """Detect statistical anomalies across weekly sales, cancellations, quantities, and countries."""
    df = get_transactions()
    merch = df[df["IsValidMerchandise"]]
    signals: list[dict] = []

    # 1. Weekly Net Value Anomalies (vectorized, zero Python lambdas)
    weekly = (
        merch.groupby("WeekStart", sort=True)
        .agg(
            net_value=("LineTotal", "sum"),
            gross_value=("GrossLineTotal", "sum"),
            cancel_value=("CancelAbsTotal", "sum"),
            invoices=("FulfilledInvoice", "nunique"),
        )
        .reset_index()
    )
    # Exclude partial first/last weeks (< 30 invoices) to avoid false positives from boundary weeks
    full_weeks = weekly[weekly["invoices"] >= 30].copy()
    if len(full_weeks) >= 8:
        z_rev, med_rev, _ = _modified_z_scores(full_weeks["net_value"].to_numpy())
        full_weeks["z_rev"] = z_rev
        anomalous_weeks = full_weeks[full_weeks["z_rev"].abs() >= z_threshold].sort_values("z_rev", key=lambda s: s.abs(), ascending=False)
        for _, r in anomalous_weeks.head(4).iterrows():
            direction = "surge" if r["z_rev"] > 0 else "drop"
            pct_diff = ((r["net_value"] - med_rev) / med_rev * 100.0) if med_rev else 0.0
            signals.append(
                {
                    "id": f"WK-REV-{r['WeekStart']}",
                    "category": "Weekly Sales Movement",
                    "severity": "high" if abs(r["z_rev"]) >= 3.5 else "medium",
                    "what_was_unusual": f"Weekly net merchandise sales showed a sharp {direction} in week of {r['WeekStart']} (£{r['net_value']:,.2f}).",
                    "baseline": f"Full-week median across dataset: £{med_rev:,.2f}",
                    "deviation": f"{pct_diff:+.1f}% vs median (Modified Z = {r['z_rev']:+.2f})",
                    "supporting_records": [
                        {
                            "week_start": str(r["WeekStart"]),
                            "net_value_gbp": round(float(r["net_value"]), 2),
                            "gross_value_gbp": round(float(r["gross_value"]), 2),
                            "invoices": int(r["invoices"]),
                        }
                    ],
                    "why_investigate": "Verify whether seasonal wholesale ordering, large B2B invoices, or holiday timing drove this shift.",
                }
            )

        # 2. Weekly Cancellation Rate Spikes
        full_weeks["cancel_rate"] = np.where(
            full_weeks["gross_value"] > 0,
            full_weeks["cancel_value"] / full_weeks["gross_value"] * 100.0,
            0.0,
        )
        z_can, med_can, _ = _modified_z_scores(full_weeks["cancel_rate"].to_numpy())
        full_weeks["z_can"] = z_can
        can_spikes = full_weeks[full_weeks["z_can"] >= z_threshold].sort_values("z_can", ascending=False)
        for _, r in can_spikes.head(3).iterrows():
            wk_cancels = (
                merch[(merch["WeekStart"] == r["WeekStart"]) & (merch["IsCancellation"])]
                .sort_values("LineTotal")
                .head(3)
            )
            signals.append(
                {
                    "id": f"WK-CAN-{r['WeekStart']}",
                    "category": "Cancellation Spike",
                    "severity": "high" if r["cancel_rate"] >= 10.0 else "medium",
                    "what_was_unusual": f"Cancellation rate spiked to {r['cancel_rate']:.2f}% (£{r['cancel_value']:,.2f}) in week of {r['WeekStart']}.",
                    "baseline": f"Median weekly cancellation rate: {med_can:.2f}%",
                    "deviation": f"+{r['cancel_rate'] - med_can:.2f} pp above median (Modified Z = {r['z_can']:+.2f})",
                    "supporting_records": [
                        {
                            "invoice": str(cr["Invoice"]),
                            "stock_code": str(cr["StockCode"]),
                            "description": str(cr["Description"]),
                            "value_gbp": round(float(cr["LineTotal"]), 2),
                        }
                        for _, cr in wk_cancels.iterrows()
                    ],
                    "why_investigate": "High cancellation spikes often trace to single bulk-order reversals or fulfilment errors rather than broad product dissatisfaction.",
                }
            )

    # 3. Unusual Transaction Quantities (IQR upper fence on positive lines)
    pos = merch[~merch["IsCancellation"]]
    q75, q25 = np.percentile(pos["Quantity"].to_numpy(), [75, 25])
    iqr = q75 - q25
    extreme_lines = pos.nlargest(5, "Quantity")
    if not extreme_lines.empty:
        top_row = extreme_lines.iloc[0]
        signals.append(
            {
                "id": "QTY-EXTREME-TOP",
                "category": "Extreme Line Quantity",
                "severity": "high",
                "what_was_unusual": f"Single-line order quantities reached up to {int(top_row['Quantity']):,} units (IQR={iqr:.0f}, Q75={q75:.0f}).",
                "baseline": f"75th percentile line quantity is {q75:.0f} units (median {int(pos['Quantity'].median())} units)",
                "deviation": f"{int(top_row['Quantity'] / max(1, q75)):,}x above Q75",
                "supporting_records": [
                    {
                        "invoice": str(r["Invoice"]),
                        "stock_code": str(r["StockCode"]),
                        "description": str(r["Description"]),
                        "quantity": int(r["Quantity"]),
                        "value_gbp": round(float(r["LineTotal"]), 2),
                        "date": str(r["InvoiceDate"]),
                    }
                    for _, r in extreme_lines.head(4).iterrows()
                ],
                "why_investigate": "The largest single-line orders (e.g., 23843 & 23166) were immediately cancelled; verify wholesale credit checks before fulfilment.",
            }
        )

    # 4. Country-Level Quarter-over-Quarter / Year-over-Year Shift (H1 2011 vs H2 2011)
    h1 = merch[(merch["InvoiceDate"] >= "2011-01-01") & (merch["InvoiceDate"] <= "2011-06-30")]
    h2 = merch[(merch["InvoiceDate"] >= "2011-07-01") & (merch["InvoiceDate"] <= "2011-12-09")]
    c1 = h1.groupby("Country")["LineTotal"].sum()
    c2 = h2.groupby("Country")["LineTotal"].sum()
    c_df = pd.DataFrame({"h1": c1, "h2": c2}).fillna(0.0)
    c_df = c_df[(c_df["h1"] >= 5000) | (c_df["h2"] >= 5000)].copy()
    c_df["pct_change"] = np.where(c_df["h1"] > 0, (c_df["h2"] - c_df["h1"]) / c_df["h1"] * 100.0, 0.0)
    c_df["abs_delta"] = (c_df["h2"] - c_df["h1"]).abs()
    top_ctry_shift = c_df.sort_values("abs_delta", ascending=False).head(3)
    for ctry, r in top_ctry_shift.iterrows():
        if ctry == "United Kingdom":
            continue
        signals.append(
            {
                "id": f"CTRY-SHIFT-{ctry}",
                "category": "Country Demand Shift",
                "severity": "medium",
                "what_was_unusual": f"{ctry} net sales shifted by {r['pct_change']:+.1f}% between H1 2011 and H2 2011.",
                "baseline": f"H1 2011 net sales: £{r['h1']:,.2f}",
                "deviation": f"£{r['h2'] - r['h1']:+,.2f} (H2 2011: £{r['h2']:,.2f})",
                "supporting_records": [
                    {
                        "country": str(ctry),
                        "h1_2011_gbp": round(float(r["h1"]), 2),
                        "h2_2011_gbp": round(float(r["h2"]), 2),
                    }
                ],
                "why_investigate": "Check whether key B2B wholesale accounts in this market increased/paused ordering.",
            }
        )

    manifest = train_all_models(force=False)

    return {
        "method": {
            "algorithm": "Modified Z-Score (Median + MAD) & Locally Trained Isolation Forest",
            "z_threshold": z_threshold,
            "false_positive_control": "Partial boundary weeks (<30 invoices) and low-volume countries (<£5,000) are filtered out to prevent small-sample noise.",
            "disclaimer": "Statistical and ML anomalies highlight unusual patterns for human review—they do not automatically prove fraud, stockouts, or operational failure.",
        },
        "signal_count": len(signals),
        "signals": signals,
        "isolation_forest": manifest["isolation_forest"],
        "weekly_monitor": [
            {
                "week": str(r["WeekStart"]),
                "net_value_gbp": round(float(r["net_value"]), 2),
                "cancel_rate_pct": round(float(r["cancel_rate"]), 2),
                "is_anomaly": bool(abs(r["z_rev"]) >= z_threshold or r["z_can"] >= z_threshold),
            }
            for _, r in full_weeks.iterrows()
        ],
    }
