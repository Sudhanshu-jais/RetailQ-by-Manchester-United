"""Root Cause Investigator — Comparable-period decomposition, price/volume/cancellation attribution."""

from __future__ import annotations

from functools import lru_cache

import pandas as pd

from backend.data_store import filter_transactions, get_transactions


def _period_summary(df: pd.DataFrame) -> dict:
    pos = df[~df["IsCancellation"]]
    cancels = df[df["IsCancellation"]]
    gross_val = float(pos["LineTotal"].sum())
    cancel_val = float(cancels["LineTotal"].sum())
    net_val = float(df["LineTotal"].sum())
    gross_units = int(pos["Quantity"].sum())
    net_units = int(df["Quantity"].sum())
    invoices = int(pos["Invoice"].nunique())
    avg_price = gross_val / gross_units if gross_units > 0 else 0.0
    cancel_rate = abs(cancel_val) / gross_val * 100.0 if gross_val > 0 else 0.0
    return {
        "net_value_gbp": round(net_val, 2),
        "gross_value_gbp": round(gross_val, 2),
        "cancel_value_gbp": round(cancel_val, 2),
        "net_units": net_units,
        "gross_units": gross_units,
        "invoices": invoices,
        "avg_unit_price_gbp": round(avg_price, 4),
        "cancellation_rate_pct": round(cancel_rate, 2),
    }


@lru_cache(maxsize=32)
def investigate_root_cause(
    period_a_start: str = "2010-09-01",
    period_a_end: str = "2010-11-30",
    period_b_start: str = "2011-09-01",
    period_b_end: str = "2011-11-30",
    stock_code: str | None = None,
    country: str | None = None,
) -> dict:
    """Investigate why net transaction value changed between Period A (baseline) and Period B (comparison)."""
    df = get_transactions()

    df_a = filter_transactions(
        df,
        start_date=period_a_start,
        end_date=period_a_end,
        country=country,
        stock_code=stock_code,
        merchandise_only=True,
    )
    df_b = filter_transactions(
        df,
        start_date=period_b_start,
        end_date=period_b_end,
        country=country,
        stock_code=stock_code,
        merchandise_only=True,
    )

    sum_a = _period_summary(df_a)
    sum_b = _period_summary(df_b)

    net_delta = round(sum_b["net_value_gbp"] - sum_a["net_value_gbp"], 2)
    net_delta_pct = (
        round((net_delta / abs(sum_a["net_value_gbp"])) * 100.0, 2)
        if sum_a["net_value_gbp"] != 0
        else 0.0
    )

    # Exact midpoint decomposition of Gross Sales Change = Volume Effect + Price Effect (full precision)
    q_a, q_b = sum_a["gross_units"], sum_b["gross_units"]
    p_a = (sum_a["gross_value_gbp"] / q_a) if q_a > 0 else 0.0
    p_b = (sum_b["gross_value_gbp"] / q_b) if q_b > 0 else 0.0
    p_mid = (p_a + p_b) / 2.0
    q_mid = (q_a + q_b) / 2.0

    volume_effect = round((q_b - q_a) * p_mid, 2)
    price_effect = round((p_b - p_a) * q_mid, 2)
    cancellation_effect = round(sum_b["cancel_value_gbp"] - sum_a["cancel_value_gbp"], 2)

    # Product-level contribution (only when not filtered to a single stock_code)
    prod_a = df_a.groupby(["StockCode", "Description"])["LineTotal"].sum()
    prod_b = df_b.groupby(["StockCode", "Description"])["LineTotal"].sum()
    prod_comp = (
        pd.DataFrame({"period_a": prod_a, "period_b": prod_b})
        .fillna(0.0)
        .reset_index()
    )
    prod_comp["delta"] = prod_comp["period_b"] - prod_comp["period_a"]

    # Deduplicate StockCode if description varied slightly across periods
    prod_comp = (
        prod_comp.groupby("StockCode", as_index=False)
        .agg(
            description=("Description", "first"),
            period_a=("period_a", "sum"),
            period_b=("period_b", "sum"),
            delta=("delta", "sum"),
        )
    )

    top_declines = prod_comp.sort_values("delta", ascending=True).head(8)
    top_gains = prod_comp.sort_values("delta", ascending=False).head(8)

    # Country-level contribution
    ctry_a = df_a.groupby("Country")["LineTotal"].sum()
    ctry_b = df_b.groupby("Country")["LineTotal"].sum()
    ctry_comp = pd.DataFrame({"period_a": ctry_a, "period_b": ctry_b}).fillna(0.0).reset_index()
    ctry_comp["delta"] = ctry_comp["period_b"] - ctry_comp["period_a"]
    ctry_comp = ctry_comp.sort_values("delta", key=lambda s: s.abs(), ascending=False).head(10)

    # Weekly trajectory across both periods
    def _weekly_series(sub: pd.DataFrame, label: str) -> list[dict]:
        if sub.empty:
            return []
        grp = (
            sub.groupby("WeekStart")["LineTotal"]
            .sum()
            .reset_index()
            .sort_values("WeekStart")
        )
        return [
            {"week": str(r["WeekStart"]), "net_value_gbp": round(float(r["LineTotal"]), 2), "period": label}
            for _, r in grp.iterrows()
        ]

    # Cleaning sensitivity check: compare vs including operational codes & gross-only
    df_a_all = filter_transactions(df, start_date=period_a_start, end_date=period_a_end, country=country, stock_code=stock_code, merchandise_only=False)
    df_b_all = filter_transactions(df, start_date=period_b_start, end_date=period_b_end, country=country, stock_code=stock_code, merchandise_only=False)
    gross_only_delta = round(sum_b["gross_value_gbp"] - sum_a["gross_value_gbp"], 2)
    with_op_delta = round(float(df_b_all["LineTotal"].sum() - df_a_all["LineTotal"].sum()), 2)

    direction = "increased" if net_delta > 0 else ("declined" if net_delta < 0 else "remained flat")
    primary_driver = (
        "unit volume" if abs(volume_effect) >= abs(price_effect) else "average realized price"
    )

    findings = [
        f"Net merchandise transaction value {direction} by £{abs(net_delta):,.2f} ({net_delta_pct:+.2f}%) from £{sum_a['net_value_gbp']:,.2f} to £{sum_b['net_value_gbp']:,.2f}.",
        f"Gross demand decomposition attributes £{volume_effect:+,.2f} to unit volume changes ({q_a:,} -> {q_b:,} units) and £{price_effect:+,.2f} to average realized price changes (£{p_a:.2f} -> £{p_b:.2f}/unit), making {primary_driver} the primary driver.",
        f"Cancellations shifted by £{cancellation_effect:+,.2f} (cancellation rate moved from {sum_a['cancellation_rate_pct']:.2f}% to {sum_b['cancellation_rate_pct']:.2f}%).",
    ]
    if not top_declines.empty and net_delta < 0:
        lead_drop = top_declines.iloc[0]
        findings.append(
            f"Largest single-product drag: {lead_drop['StockCode']} ({lead_drop['description']}) at £{lead_drop['delta']:+,.2f}."
        )
    elif not top_gains.empty and net_delta >= 0:
        lead_gain = top_gains.iloc[0]
        findings.append(
            f"Largest single-product growth contributor: {lead_gain['StockCode']} ({lead_gain['description']}) at £{lead_gain['delta']:+,.2f}."
        )

    next_actions = [
        "Audit the top 3 negative-delta StockCodes to check whether demand fell due to price changes, fewer repeat buyers, or increased cancellations.",
        "Verify whether top-declining products experienced higher cancellation rates in Period B before adjusting purchasing.",
        "Cross-check country-level shifts against shipping/postage records (POST/DOT) and customer retention in Customer Intelligence.",
        "Do not infer stockouts or profit margin changes from this view alone—stock-on-hand and unit cost data are not present in the transaction export.",
    ]

    return {
        "scope": {
            "period_a": {"start": period_a_start, "end": period_a_end},
            "period_b": {"start": period_b_start, "end": period_b_end},
            "stock_code": stock_code or "ALL",
            "country": country or "ALL",
        },
        "period_a_summary": sum_a,
        "period_b_summary": sum_b,
        "headline": {
            "net_delta_gbp": net_delta,
            "net_delta_pct": net_delta_pct,
            "direction": direction,
        },
        "decomposition": {
            "volume_effect_gbp": volume_effect,
            "price_effect_gbp": price_effect,
            "cancellation_effect_gbp": cancellation_effect,
            "net_delta_gbp": net_delta,
        },
        "cleaning_sensitivity": {
            "net_merchandise_delta_gbp": net_delta,
            "gross_without_cancellations_delta_gbp": gross_only_delta,
            "including_operational_codes_delta_gbp": with_op_delta,
            "explanation": (
                "Comparing net merchandise against gross-only and operational-included deltas shows how cancellation "
                "reversals and non-product fees (POST/M/D) alter the apparent period change."
            ),
        },
        "top_declines": [
            {
                "stock_code": str(r["StockCode"]),
                "description": str(r["description"]),
                "period_a_gbp": round(float(r["period_a"]), 2),
                "period_b_gbp": round(float(r["period_b"]), 2),
                "delta_gbp": round(float(r["delta"]), 2),
            }
            for _, r in top_declines.iterrows()
        ],
        "top_gains": [
            {
                "stock_code": str(r["StockCode"]),
                "description": str(r["description"]),
                "period_a_gbp": round(float(r["period_a"]), 2),
                "period_b_gbp": round(float(r["period_b"]), 2),
                "delta_gbp": round(float(r["delta"]), 2),
            }
            for _, r in top_gains.iterrows()
        ],
        "country_contributions": [
            {
                "country": str(r["Country"]),
                "period_a_gbp": round(float(r["period_a"]), 2),
                "period_b_gbp": round(float(r["period_b"]), 2),
                "delta_gbp": round(float(r["delta"]), 2),
            }
            for _, r in ctry_comp.iterrows()
        ],
        "weekly_trajectory": {
            "period_a": _weekly_series(df_a, "Period A"),
            "period_b": _weekly_series(df_b, "Period B"),
        },
        "findings": findings,
        "next_actions": next_actions,
    }
