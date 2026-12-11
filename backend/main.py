"""RETAILIQ FastAPI application — REST API + optional static frontend serving."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.analytics.basket import compute_market_basket
from backend.analytics.chatbot import answer_owner_question
from backend.analytics.customers import get_customer_intelligence
from backend.analytics.forecast import run_forecast_lab
from backend.analytics.overview import get_filter_options, get_overview
from backend.analytics.reports import build_executive_report, export_report_csv, export_report_pdf
from backend.analytics.root_cause import investigate_root_cause
from backend.analytics.signals import detect_silent_signals
from backend.analytics.truth_engine import get_truth_engine_report
from backend.analytics.simulator import run_simulation
from backend.config import ROOT_DIR

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("retailiq.api")

@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Pre-load Parquet and warm default analytical caches on startup for instant UI loads."""
    logger.info("Warming RETAILIQ analytical caches...")
    get_filter_options()
    get_truth_engine_report()
    get_overview()
    investigate_root_cause()
    compute_market_basket()
    detect_silent_signals()
    get_customer_intelligence()
    run_forecast_lab()
    logger.info("RETAILIQ caches warmed and ready.")
    yield


app = FastAPI(
    title="RETAILIQ API",
    description="From Raw Transactions to Confident Business Decisions — Online Retail II Decision Intelligence.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class SimulationRequest(BaseModel):
    scenario_type: str = Field(default="volume_shift", pattern="^(volume_shift|exclude_cancellations|maintain_prior_volume|target_contribution)$")
    start_date: str = "2011-01-01"
    end_date: str = "2011-12-09"
    country: str | None = None
    stock_code: str | None = None
    volume_change_pct: float = Field(default=10.0, ge=-100.0, le=500.0)
    target_uplift_gbp: float = Field(default=50000.0, ge=0.0, le=10000000.0)
    prior_start_date: str = "2010-01-01"
    prior_end_date: str = "2010-12-09"


class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=500)


@app.post("/api/chat")
def api_chat(req: ChatRequest) -> dict:
    try:
        return answer_owner_question(req.question)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "service": "RETAILIQ"}


@app.get("/api/filters")
def api_filters() -> dict:
    return get_filter_options()


@app.get("/api/overview")
def api_overview(
    start_date: str | None = None,
    end_date: str | None = None,
    country: str | None = None,
    stock_code: str | None = None,
    customer_id: int | None = None,
    include_operational: bool = False,
) -> dict:
    return get_overview(
        start_date=start_date,
        end_date=end_date,
        country=country,
        stock_code=stock_code,
        customer_id=customer_id,
        include_operational=include_operational,
    )


@app.get("/api/truth-engine")
def api_truth_engine() -> dict:
    return get_truth_engine_report()


@app.get("/api/root-cause")
def api_root_cause(
    period_a_start: str = "2010-09-01",
    period_a_end: str = "2010-11-30",
    period_b_start: str = "2011-09-01",
    period_b_end: str = "2011-11-30",
    stock_code: str | None = None,
    country: str | None = None,
) -> dict:
    try:
        return investigate_root_cause(
            period_a_start=period_a_start,
            period_a_end=period_a_end,
            period_b_start=period_b_start,
            period_b_end=period_b_end,
            stock_code=stock_code,
            country=country,
        )
    except Exception as exc:
        logger.exception("Root cause investigation failed")
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/simulator")
def api_simulator(req: SimulationRequest) -> dict:
    try:
        return run_simulation(**req.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/signals")
def api_signals(z_threshold: float = Query(default=2.8, ge=1.5, le=6.0)) -> dict:
    return detect_silent_signals(z_threshold=z_threshold)


@app.get("/api/customers")
def api_customers(
    start_date: str | None = None,
    end_date: str | None = None,
    country: str | None = None,
) -> dict:
    return get_customer_intelligence(start_date=start_date, end_date=end_date, country=country)


@app.get("/api/forecast")
def api_forecast(
    target: str = Query(default="net_value_gbp", pattern="^(net_value_gbp|units_net)$"),
    test_weeks: int = Query(default=12, ge=6, le=26),
) -> dict:
    return run_forecast_lab(target=target, test_weeks=test_weeks)


@app.get("/api/basket")
def api_basket(
    stock_code: str | None = None,
    min_support_invoices: int = Query(default=40, ge=10, le=500),
    top_n: int = Query(default=20, ge=5, le=50),
) -> dict:
    return compute_market_basket(
        stock_code=stock_code,
        min_support_invoices=min_support_invoices,
        top_n=top_n,
    )


@app.get("/api/reports")
def api_reports(
    question: str = "Why did net merchandise sales change between Sep–Nov 2010 and Sep–Nov 2011?",
    period_a_start: str = "2010-09-01",
    period_a_end: str = "2010-11-30",
    period_b_start: str = "2011-09-01",
    period_b_end: str = "2011-11-30",
    country: str | None = None,
    stock_code: str | None = None,
    forecast_target: str = Query(default="net_value_gbp", pattern="^(net_value_gbp|units_net)$"),
) -> dict:
    return build_executive_report(
        question=question,
        period_a_start=period_a_start,
        period_a_end=period_a_end,
        period_b_start=period_b_start,
        period_b_end=period_b_end,
        country=country,
        stock_code=stock_code,
        forecast_target=forecast_target,
    )


@app.get("/api/reports/export")
def api_reports_export(
    format: str = Query(default="csv", pattern="^(csv|pdf)$"),
    question: str = "Why did net merchandise sales change between Sep–Nov 2010 and Sep–Nov 2011?",
    period_a_start: str = "2010-09-01",
    period_a_end: str = "2010-11-30",
    period_b_start: str = "2011-09-01",
    period_b_end: str = "2011-11-30",
    country: str | None = None,
    stock_code: str | None = None,
    forecast_target: str = Query(default="net_value_gbp", pattern="^(net_value_gbp|units_net)$"),
) -> Response:
    report = build_executive_report(
        question=question,
        period_a_start=period_a_start,
        period_a_end=period_a_end,
        period_b_start=period_b_start,
        period_b_end=period_b_end,
        country=country,
        stock_code=stock_code,
        forecast_target=forecast_target,
    )
    if format == "csv":
        data = export_report_csv(report)
        return Response(
            content=data,
            media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="retailiq_executive_report.csv"'},
        )
    data = export_report_pdf(report)
    return Response(
        content=data,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="retailiq_executive_report.pdf"'},
    )


# Serve built React frontend if present
FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend")
