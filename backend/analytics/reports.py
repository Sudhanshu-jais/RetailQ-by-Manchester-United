"""Evidence-Based Reports — Custom-scoped JSON, CSV, and PDF executive report generation."""

from __future__ import annotations

import csv
import io
from datetime import datetime, timezone

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from backend.analytics.forecast import run_forecast_lab
from backend.analytics.overview import get_overview
from backend.analytics.root_cause import investigate_root_cause
from backend.analytics.truth_engine import get_truth_engine_report
from backend.config import DATASET_LIMITATIONS, METRIC_DEFINITIONS


def build_executive_report(
    question: str = "Why did net merchandise sales change between Sep–Nov 2010 and Sep–Nov 2011?",
    period_a_start: str = "2010-09-01",
    period_a_end: str = "2010-11-30",
    period_b_start: str = "2011-09-01",
    period_b_end: str = "2011-11-30",
    country: str | None = None,
    stock_code: str | None = None,
    forecast_target: str = "net_value_gbp",
) -> dict:
    """Assemble a custom-scoped evidence-based executive report from live analytical modules."""
    overview_full = get_overview(country=country, stock_code=stock_code)
    overview_period_b = get_overview(
        start_date=period_b_start,
        end_date=period_b_end,
        country=country,
        stock_code=stock_code,
    )
    truth = get_truth_engine_report()
    rc = investigate_root_cause(
        period_a_start=period_a_start,
        period_a_end=period_a_end,
        period_b_start=period_b_start,
        period_b_end=period_b_end,
        stock_code=stock_code,
        country=country,
    )
    fc = run_forecast_lab(target=forecast_target)

    scope_label = f"Country: {country or 'All'} | Product: {stock_code or 'All Merchandise'}"
    if overview_full.get("empty"):
        summary_text = (
            f"No clean merchandise transactions matched the custom scope ({scope_label}). "
            "Try widening the date range or clearing product/country filters."
        )
    else:
        summary_text = (
            f"For custom scope ({scope_label}), overall clean merchandise net value is "
            f"£{overview_full['kpis']['net_transaction_value']:,.2f} across "
            f"{overview_full['kpis']['invoice_count']:,} fulfilled invoices "
            f"(Data Quality Score: {truth['data_quality']['overall_score']}/100). "
            f"Comparing {period_a_start}..{period_a_end} vs {period_b_start}..{period_b_end}, "
            f"net sales {rc['headline']['direction']} by £{abs(rc['headline']['net_delta_gbp']):,.2f} "
            f"({rc['headline']['net_delta_pct']:+.2f}%)."
        )

    top_products_in_scope = overview_period_b.get("top_products", [])[:10] if not overview_period_b.get("empty") else []

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "title": "RETAILIQ — Executive Decision Intelligence Report",
        "business_question": question,
        "scope": rc["scope"],
        "executive_summary": summary_text,
        "metric_definitions": METRIC_DEFINITIONS,
        "key_findings": rc["findings"],
        "top_products_in_scope": top_products_in_scope,
        "data_cleaning_impact": {
            "raw_rows": truth["raw_meta"]["raw_total_rows"],
            "dq_score": truth["data_quality"]["overall_score"],
            "steps": truth["audit_steps"],
            "reversal_spotlights": truth["cleaning_impact_examples"]["reversal_spotlights"],
        },
        "root_cause_decomposition": rc["decomposition"],
        "forecast_evaluation": {
            "target": fc["target_label"],
            "verdict": fc["verdict"],
            "models": fc["models"],
        },
        "recommended_actions": rc["next_actions"],
        "limitations": DATASET_LIMITATIONS,
    }


def export_report_csv(report: dict) -> bytes:
    """Serialize custom report sections into a clean, auditor-friendly CSV."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["RETAILIQ Executive Report", report["generated_at"]])
    writer.writerow(["Business Question", report["business_question"]])
    writer.writerow([
        "Custom Scope",
        f"Period A: {report['scope']['period_a']['start']}..{report['scope']['period_a']['end']} | "
        f"Period B: {report['scope']['period_b']['start']}..{report['scope']['period_b']['end']} | "
        f"Country: {report['scope']['country']} | Product: {report['scope']['stock_code']}",
    ])
    writer.writerow(["Executive Summary", report["executive_summary"]])
    writer.writerow([])

    writer.writerow(["=== ROOT CAUSE DECOMPOSITION ==="])
    for k, v in report["root_cause_decomposition"].items():
        writer.writerow([k, v])
    writer.writerow([])

    writer.writerow(["=== KEY FINDINGS ==="])
    for idx, f in enumerate(report["key_findings"], start=1):
        writer.writerow([f"Finding {idx}", f])
    writer.writerow([])

    if report.get("top_products_in_scope"):
        writer.writerow(["=== TOP PRODUCTS IN COMPARISON PERIOD (PERIOD B) ==="])
        writer.writerow(["StockCode", "Description", "Net Value (GBP)", "Cancellations (GBP)", "Net Units", "Invoices"])
        for p in report["top_products_in_scope"]:
            writer.writerow([p["stock_code"], p["description"], p["net_value_gbp"], p["cancel_value_gbp"], p["units_net"], p["invoices"]])
        writer.writerow([])

    writer.writerow(["=== TRUTH ENGINE CLEANING AUDIT ==="])
    writer.writerow(["Rule ID", "Title", "Rows Affected", "Value Impact (GBP)", "Action"])
    for s in report["data_cleaning_impact"]["steps"]:
        writer.writerow([s["rule_id"], s["title"], s["rows_affected"], s["value_impact_gbp"], s["action"]])
    writer.writerow([])

    writer.writerow([f"=== FORECAST BENCHMARK ({report['forecast_evaluation'].get('target', 'Weekly Net')}) ==="])
    writer.writerow(["Model", "MAE", "RMSE", "MAPE (%)"])
    for m in report["forecast_evaluation"]["models"]:
        writer.writerow([m["name"], m["mae"], m["rmse"], m["mape_pct"]])
    writer.writerow([])

    writer.writerow(["=== RECOMMENDED NEXT ACTIONS ==="])
    for idx, a in enumerate(report["recommended_actions"], start=1):
        writer.writerow([f"Action {idx}", a])
    writer.writerow([])

    writer.writerow(["=== DATASET LIMITATIONS ==="])
    for idx, lim in enumerate(report["limitations"], start=1):
        writer.writerow([f"Limitation {idx}", lim])

    return buf.getvalue().encode("utf-8")


def export_report_pdf(report: dict) -> bytes:
    """Generate a clean, board-ready PDF report using ReportLab."""
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=42, rightMargin=42, topMargin=42, bottomMargin=42)
    styles = getSampleStyleSheet()
    story = []

    story.append(Paragraph("RETAILIQ — Executive Decision Intelligence Report", styles["Title"]))
    story.append(Paragraph(f"Generated: {report['generated_at'][:19]} UTC", styles["Normal"]))
    story.append(
        Paragraph(
            f"Scope: Period A ({report['scope']['period_a']['start']} to {report['scope']['period_a']['end']}) vs "
            f"Period B ({report['scope']['period_b']['start']} to {report['scope']['period_b']['end']}) | "
            f"Country: {report['scope']['country']} | Product: {report['scope']['stock_code']}",
            styles["Normal"],
        )
    )
    story.append(Spacer(1, 10))

    story.append(Paragraph("Business Question", styles["Heading2"]))
    story.append(Paragraph(report["business_question"], styles["Normal"]))
    story.append(Spacer(1, 8))

    story.append(Paragraph("Executive Summary", styles["Heading2"]))
    story.append(Paragraph(report["executive_summary"], styles["Normal"]))
    story.append(Spacer(1, 10))

    story.append(Paragraph("Key Findings", styles["Heading2"]))
    for f in report["key_findings"]:
        story.append(Paragraph(f"• {f}", styles["Normal"]))
    story.append(Spacer(1, 10))

    if report.get("top_products_in_scope"):
        story.append(Paragraph("Top Products in Comparison Period (Period B)", styles["Heading2"]))
        prod_data = [["SKU", "Description", "Net (£)", "Units"]]
        for p in report["top_products_in_scope"][:8]:
            prod_data.append([p["stock_code"], p["description"][:38], f"{p['net_value_gbp']:,.2f}", f"{p['units_net']:,}"])
        pt = Table(prod_data, colWidths=[70, 230, 85, 75])
        pt.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#111111")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("FONTSIZE", (0, 0), (-1, -1), 8),
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#E8E6E1")),
                ]
            )
        )
        story.append(pt)
        story.append(Spacer(1, 10))

    story.append(Paragraph("Truth Engine Cleaning Audit", styles["Heading2"]))
    table_data = [["Rule", "Rows Affected", "Value Impact (£)", "Action"]]
    for s in report["data_cleaning_impact"]["steps"]:
        table_data.append([s["rule_id"], f"{s['rows_affected']:,}", f"{s['value_impact_gbp']:,.2f}", s["action"]])
    t = Table(table_data, colWidths=[165, 90, 110, 95])
    t.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#111111")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTSIZE", (0, 0), (-1, -1), 8),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#E8E6E1")),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F5F4F0")]),
            ]
        )
    )
    story.append(t)
    story.append(Spacer(1, 10))

    story.append(Paragraph(f"Forecast Model Evaluation ({report['forecast_evaluation'].get('target', 'Weekly Net')})", styles["Heading2"]))
    story.append(Paragraph(report["forecast_evaluation"]["verdict"], styles["Normal"]))
    story.append(Spacer(1, 6))
    fc_data = [["Model", "MAE", "RMSE", "MAPE (%)"]]
    for m in report["forecast_evaluation"]["models"]:
        fc_data.append([m["name"], f"{m['mae']:,.2f}", f"{m['rmse']:,.2f}", f"{m['mape_pct']:.2f}%"])
    ft = Table(fc_data, colWidths=[220, 80, 80, 80])
    ft.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#242424")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTSIZE", (0, 0), (-1, -1), 8),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#E8E6E1")),
            ]
        )
    )
    story.append(ft)
    story.append(Spacer(1, 10))

    story.append(Paragraph("Recommended Next Actions", styles["Heading2"]))
    for a in report["recommended_actions"]:
        story.append(Paragraph(f"• {a}", styles["Normal"]))
    story.append(Spacer(1, 10))

    story.append(Paragraph("Dataset Limitations & Scope Boundaries", styles["Heading2"]))
    for lim in report["limitations"]:
        story.append(Paragraph(f"• {lim}", styles["Normal"]))

    doc.build(story)
    return buf.getvalue()
