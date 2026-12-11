"""Decision Simulator — Historical what-if scenario modeling with explicit assumptions."""

from __future__ import annotations

import pandas as pd

from backend.data_store import filter_transactions, get_transactions


def run_simulation(
    scenario_type: str = "volume_shift",
    start_date: str = "2011-01-01",
    end_date: str = "2011-12-09",
    country: str | None = None,
    stock_code: str | None = None,
    volume_change_pct: float = 10.0,
    target_uplift_gbp: float = 50000.0,
    prior_start_date: str = "2010-01-01",
    prior_end_date: str = "2010-12-09",
) -> dict:
    """Run a historical what-if simulation over cleaned merchandise transactions."""
    df = get_transactions()
    scope_df = filter_transactions(
        df,
        start_date=start_date,
        end_date=end_date,
        country=country,
        stock_code=None,  # keep full scope to measure portfolio impact
        merchandise_only=True,
    )

    baseline_net = round(float(scope_df["LineTotal"].sum()), 2)
    baseline_gross = round(float(scope_df.loc[~scope_df["IsCancellation"], "LineTotal"].sum()), 2)
    baseline_cancel = round(float(scope_df.loc[scope_df["IsCancellation"], "LineTotal"].sum()), 2)
    baseline_units = int(scope_df["Quantity"].sum())

    target_mask = pd.Series(True, index=scope_df.index)
    if stock_code and stock_code != "ALL":
        target_mask = scope_df["StockCode"] == stock_code

    target_net = float(scope_df.loc[target_mask, "LineTotal"].sum())
    target_units = int(scope_df.loc[target_mask, "Quantity"].sum())

    assumptions: list[str] = [
        "All simulations are counterfactual historical exercises on recorded transactions, not guaranteed future revenue or profit.",
        "Unit prices are held constant at historical realized averages; price elasticity and competitor responses are not modeled.",
        "Inventory availability and fulfillment capacity are assumed sufficient (stock-on-hand data is not in the dataset).",
    ]

    simulated_net = baseline_net
    simulated_units = baseline_units
    details: dict = {}

    if scenario_type == "exclude_cancellations":
        simulated_net = baseline_gross
        simulated_units = int(scope_df.loc[~scope_df["IsCancellation"], "Quantity"].sum())
        assumptions.insert(0, "Assumes all recorded 'C' cancellation invoices in the selected window were instead retained as fulfilled sales.")
        details = {
            "label": "Zero-Cancellation Upper Bound",
            "cancelled_value_recovered_gbp": round(abs(baseline_cancel), 2),
        }
    elif scenario_type == "volume_shift":
        factor = volume_change_pct / 100.0
        delta_val = target_net * factor
        delta_units = int(round(target_units * factor))
        simulated_net = round(baseline_net + delta_val, 2)
        simulated_units = baseline_units + delta_units
        assumptions.insert(
            0,
            f"Applies a {volume_change_pct:+.1f}% transaction volume shift to {'all merchandise' if not stock_code or stock_code == 'ALL' else f'StockCode {stock_code}'}.",
        )
        details = {
            "label": f"Volume Shift ({volume_change_pct:+.1f}%)",
            "target_baseline_gbp": round(target_net, 2),
            "target_delta_gbp": round(delta_val, 2),
        }
    elif scenario_type == "maintain_prior_volume":
        prior_df = filter_transactions(
            df,
            start_date=prior_start_date,
            end_date=prior_end_date,
            country=country,
            stock_code=stock_code,
            merchandise_only=True,
        )
        prior_net = float(prior_df["LineTotal"].sum())
        prior_units = int(prior_df["Quantity"].sum())
        delta_val = max(0.0, prior_net - target_net)
        delta_units = max(0, prior_units - target_units)
        simulated_net = round(baseline_net + delta_val, 2)
        simulated_units = baseline_units + delta_units
        assumptions.insert(
            0,
            f"Assumes selected scope maintained its prior-period ({prior_start_date} to {prior_end_date}) net sales level (£{prior_net:,.2f}).",
        )
        details = {
            "label": "Maintain Prior-Period Volume",
            "prior_period_net_gbp": round(prior_net, 2),
            "current_period_net_gbp": round(target_net, 2),
            "gap_closed_gbp": round(delta_val, 2),
        }
    elif scenario_type == "target_contribution":
        # Rank top products by net value and show how much each needs to grow to reach target_uplift_gbp
        top_p = (
            scope_df.groupby(["StockCode", "Description"])["LineTotal"]
            .sum()
            .reset_index()
            .sort_values("LineTotal", ascending=False)
            .head(10)
        )
        top_sum = float(top_p["LineTotal"].sum()) or 1.0
        contributors = [
            {
                "stock_code": str(r["StockCode"]),
                "description": str(r["Description"]),
                "baseline_gbp": round(float(r["LineTotal"]), 2),
                "required_uplift_gbp": round(float(r["LineTotal"] / top_sum * target_uplift_gbp), 2),
                "required_growth_pct": round(float((r["LineTotal"] / top_sum * target_uplift_gbp) / r["LineTotal"] * 100.0), 1)
                if r["LineTotal"] > 0
                else 0.0,
            }
            for _, r in top_p.iterrows()
        ]
        simulated_net = round(baseline_net + target_uplift_gbp, 2)
        assumptions.insert(
            0,
            f"Distributes a £{target_uplift_gbp:,.2f} target uplift proportionally across the top 10 revenue-generating products.",
        )
        details = {
            "label": f"Target Uplift Plan (+£{target_uplift_gbp:,.0f})",
            "top_contributors": contributors,
        }
    else:
        raise ValueError(f"Unsupported scenario_type: {scenario_type}")

    diff_gbp = round(simulated_net - baseline_net, 2)
    diff_pct = round((diff_gbp / abs(baseline_net)) * 100.0, 2) if baseline_net != 0 else 0.0

    return {
        "hypothetical_notice": "HYPOTHETICAL SIMULATION — Historical counterfactual only; not a forecast of future profit or cash flow.",
        "scenario_type": scenario_type,
        "scope": {
            "start_date": start_date,
            "end_date": end_date,
            "country": country or "ALL",
            "stock_code": stock_code or "ALL",
        },
        "baseline": {
            "net_value_gbp": baseline_net,
            "gross_value_gbp": baseline_gross,
            "units_net": baseline_units,
        },
        "simulated": {
            "net_value_gbp": simulated_net,
            "units_net": simulated_units,
        },
        "difference": {
            "net_value_gbp": diff_gbp,
            "net_value_pct": diff_pct,
            "units_net": simulated_units - baseline_units,
        },
        "details": details,
        "assumptions": assumptions,
    }
