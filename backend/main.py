"""RETAILIQ FastAPI application — NovaMart Demo, Online Retail II, & Live Store Integrations."""

from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.analytics.basket import compute_market_basket
from backend.analytics.chatbot import answer_owner_question
from backend.analytics.customers import get_customer_intelligence
from backend.analytics.forecast import run_forecast_lab
from backend.analytics.novamart_service import (
    answer_novamart_question,
    build_novamart_report,
    get_novamart_basket,
    get_novamart_customers,
    get_novamart_filters,
    get_novamart_forecast,
    get_novamart_overview,
    get_novamart_signals,
    get_novamart_truth_engine,
    investigate_novamart_root_cause,
    run_novamart_simulation,
)
from backend.analytics.overview import get_filter_options, get_overview
from backend.analytics.reports import build_executive_report, export_report_csv, export_report_pdf
from backend.analytics.root_cause import investigate_root_cause
from backend.analytics.signals import detect_silent_signals
from backend.analytics.simulator import run_simulation
from backend.analytics.truth_engine import get_truth_engine_report
from backend.config import ROOT_DIR
from backend.integrations.db import get_db, init_db, is_postgres
from backend.integrations.live_analytics import (
    answer_live_question,
    build_live_report,
    export_live_csv,
    export_live_pdf,
    get_live_basket,
    get_live_customers,
    get_live_filters,
    get_live_forecast,
    get_live_overview,
    get_live_signals,
    get_live_truth_engine,
    investigate_live_root_cause,
    run_live_simulation,
)
from backend.integrations.router import router as integrations_router
from backend.integrations.security import TenantContext, get_optional_tenant, verify_store_ownership
from backend.integrations.sync_engine import reconcile_due_stores, recover_interrupted_jobs

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("retailiq.api")


async def _reconciliation_loop() -> None:
    """Periodic background reconciliation & polling fallback for live stores."""
    while True:
        try:
            await asyncio.sleep(60)
            triggered = reconcile_due_stores()
            if triggered:
                logger.info("Periodic reconciliation triggered for %d store(s).", triggered)
        except asyncio.CancelledError:
            break
        except Exception:
            logger.exception("Error in periodic store reconciliation loop")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Initialize durable integration DB and pre-warm analytical caches on startup."""
    if os.environ.get("RENDER") or os.environ.get("RETAILIQ_ENV") == "production":
        if not os.environ.get("RETAILIQ_ENCRYPTION_KEY") or not os.environ.get("RETAILIQ_AUTH_SECRET"):
            logger.warning(
                "PRODUCTION WARNING: RETAILIQ_ENCRYPTION_KEY and RETAILIQ_AUTH_SECRET should be set in Render environment variables."
            )
    init_db()
    recovered = recover_interrupted_jobs()
    if recovered["resumed_jobs"] or recovered["resumed_events"]:
        logger.info("Recovered interrupted background work: %s", recovered)
    logger.info("Warming lightweight NovaMart demo caches (Online Retail II lazy-loaded on demand to fit 512 MB RAM)...")
    get_novamart_filters()
    get_novamart_overview()
    get_novamart_truth_engine()
    get_novamart_forecast()
    reconcile_task = asyncio.create_task(_reconciliation_loop())
    logger.info("RETAILIQ caches warmed and ready.")
    try:
        yield
    finally:
        reconcile_task.cancel()


app = FastAPI(
    title="RETAILIQ API",
    description="Retail Decision Intelligence Platform — NovaMart Demo, UCI Online Retail II & Live Connected Stores.",
    version="3.0.0",
    lifespan=lifespan,
)

_cors_raw = os.environ.get("RETAILIQ_CORS_ORIGINS", "*").strip()
_cors_origins = [o.strip() for o in _cors_raw.split(",") if o.strip()] if _cors_raw != "*" else ["*"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=_cors_origins != ["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(integrations_router)


def _resolve_live_store(dataset: str, tenant: TenantContext | None) -> tuple[str, str] | None:
    if dataset in ("novamart", "online_retail_ii"):
        return None
    if dataset.startswith("live:"):
        if tenant is None:
            raise HTTPException(status_code=401, detail="Sign in to your business workspace to view live store analytics.")
        store_id = dataset.split(":", 1)[1].strip()
        if not store_id:
            raise HTTPException(status_code=400, detail="Missing store ID in dataset selector.")
        verify_store_ownership(tenant.tenant_id, store_id)
        return tenant.tenant_id, store_id
    raise HTTPException(status_code=400, detail=f"Unsupported dataset '{dataset}'.")


class SimulationRequest(BaseModel):
    dataset: str = "novamart"
    scenario_type: str = Field(default="volume_shift", pattern="^(volume_shift|exclude_cancellations|maintain_prior_volume|target_contribution)$")
    start_date: str = "2025-01-01"
    end_date: str = "2025-12-31"
    country: str | None = None
    stock_code: str | None = None
    volume_change_pct: float = Field(default=10.0, ge=-100.0, le=500.0)
    target_uplift_gbp: float = Field(default=20000.0, ge=0.0, le=10000000.0)
    prior_start_date: str = "2010-01-01"
    prior_end_date: str = "2010-12-09"


class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    dataset: str = "novamart"


@app.post("/api/chat")
def api_chat(req: ChatRequest, tenant: TenantContext | None = Depends(get_optional_tenant)) -> dict:
    try:
        live = _resolve_live_store(req.dataset, tenant)
        if live:
            return answer_live_question(live[0], live[1], req.question)
        if req.dataset == "novamart":
            return answer_novamart_question(req.question)
        return answer_owner_question(req.question)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/health")
def health() -> dict:
    db_ok = False
    try:
        with get_db() as conn:
            conn.execute("SELECT 1").fetchone()
            db_ok = True
    except Exception:
        logger.exception("Health check DB probe failed")
    return {
        "status": "ok" if db_ok else "degraded",
        "db_ok": db_ok,
        "database": "supabase_postgres" if is_postgres() else "sqlite",
        "service": "RETAILIQ",
        "datasets": ["novamart", "online_retail_ii", "live:<store_id>"],
    }


@app.get("/api/filters")
def api_filters(dataset: str = "novamart", tenant: TenantContext | None = Depends(get_optional_tenant)) -> dict:
    live = _resolve_live_store(dataset, tenant)
    if live:
        return get_live_filters(live[0], live[1])
    return get_novamart_filters() if dataset == "novamart" else get_filter_options()


@app.get("/api/overview")
def api_overview(
    dataset: str = "novamart",
    start_date: str | None = None,
    end_date: str | None = None,
    country: str | None = None,
    stock_code: str | None = None,
    customer_id: int | None = None,
    include_operational: bool = False,
    granularity: str = Query(default="monthly", pattern="^(daily|weekly|monthly)$"),
    tenant: TenantContext | None = Depends(get_optional_tenant),
) -> dict:
    live = _resolve_live_store(dataset, tenant)
    if live:
        return get_live_overview(
            live[0], live[1], start_date=start_date, end_date=end_date, country=country, stock_code=stock_code, granularity=granularity
        )
    if dataset == "novamart":
        return get_novamart_overview(
            start_date=start_date,
            end_date=end_date,
            country=country,
            stock_code=stock_code,
            granularity=granularity,
        )
    return get_overview(
        start_date=start_date,
        end_date=end_date,
        country=country,
        stock_code=stock_code,
        customer_id=customer_id,
        include_operational=include_operational,
    )


@app.get("/api/truth-engine")
def api_truth_engine(dataset: str = "novamart", tenant: TenantContext | None = Depends(get_optional_tenant)) -> dict:
    live = _resolve_live_store(dataset, tenant)
    if live:
        return get_live_truth_engine(live[0], live[1])
    return get_novamart_truth_engine() if dataset == "novamart" else get_truth_engine_report()


@app.get("/api/root-cause")
def api_root_cause(
    dataset: str = "novamart",
    period_a_start: str | None = None,
    period_a_end: str | None = None,
    period_b_start: str | None = None,
    period_b_end: str | None = None,
    stock_code: str | None = None,
    country: str | None = None,
    tenant: TenantContext | None = Depends(get_optional_tenant),
) -> dict:
    try:
        live = _resolve_live_store(dataset, tenant)
        if live:
            return investigate_live_root_cause(
                live[0], live[1],
                period_a_start=period_a_start, period_a_end=period_a_end,
                period_b_start=period_b_start, period_b_end=period_b_end,
                stock_code=stock_code, country=country,
            )
        if dataset == "novamart":
            return investigate_novamart_root_cause(
                period_a_start=period_a_start or "2025-01-01",
                period_a_end=period_a_end or "2025-06-30",
                period_b_start=period_b_start or "2025-07-01",
                period_b_end=period_b_end or "2025-12-31",
                stock_code=stock_code,
                country=country,
            )
        return investigate_root_cause(
            period_a_start=period_a_start or "2010-09-01",
            period_a_end=period_a_end or "2010-11-30",
            period_b_start=period_b_start or "2011-09-01",
            period_b_end=period_b_end or "2011-11-30",
            stock_code=stock_code,
            country=country,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Root cause investigation failed")
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/simulator")
def api_simulator(req: SimulationRequest, tenant: TenantContext | None = Depends(get_optional_tenant)) -> dict:
    try:
        live = _resolve_live_store(req.dataset, tenant)
        if live:
            return run_live_simulation(live[0], live[1], req.model_dump(exclude={"dataset"}))
        if req.dataset == "novamart":
            return run_novamart_simulation(
                scenario_type=req.scenario_type,
                start_date=req.start_date,
                end_date=req.end_date,
                country=req.country,
                stock_code=req.stock_code,
                volume_change_pct=req.volume_change_pct,
                target_uplift_gbp=req.target_uplift_gbp,
            )
        payload = req.model_dump(exclude={"dataset"})
        return run_simulation(**payload)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/signals")
def api_signals(
    dataset: str = "novamart",
    z_threshold: float = Query(default=2.8, ge=1.5, le=6.0),
    tenant: TenantContext | None = Depends(get_optional_tenant),
) -> dict:
    live = _resolve_live_store(dataset, tenant)
    if live:
        return get_live_signals(live[0], live[1])
    return get_novamart_signals(z_threshold=z_threshold) if dataset == "novamart" else detect_silent_signals(z_threshold=z_threshold)


@app.get("/api/customers")
def api_customers(
    dataset: str = "novamart",
    start_date: str | None = None,
    end_date: str | None = None,
    country: str | None = None,
    tenant: TenantContext | None = Depends(get_optional_tenant),
) -> dict:
    live = _resolve_live_store(dataset, tenant)
    if live:
        return get_live_customers(live[0], live[1], country=country)
    if dataset == "novamart":
        return get_novamart_customers(country=country)
    return get_customer_intelligence(start_date=start_date, end_date=end_date, country=country)


@app.get("/api/forecast")
def api_forecast(
    dataset: str = "novamart",
    target: str = Query(default="net_value_gbp", pattern="^(net_value_gbp|units_net|daily|weekly)$"),
    test_weeks: int = Query(default=12, ge=6, le=26),
    tenant: TenantContext | None = Depends(get_optional_tenant),
) -> dict:
    live = _resolve_live_store(dataset, tenant)
    if live:
        return get_live_forecast(live[0], live[1], target=target)
    if dataset == "novamart":
        horizon = "weekly" if target == "weekly" else "daily"
        return get_novamart_forecast(horizon=horizon)
    orig_target = "units_net" if target == "units_net" else "net_value_gbp"
    return run_forecast_lab(target=orig_target, test_weeks=test_weeks)


@app.get("/api/basket")
def api_basket(
    dataset: str = "novamart",
    stock_code: str | None = None,
    min_support_invoices: int = Query(default=20, ge=5, le=500),
    top_n: int = Query(default=20, ge=5, le=50),
    tenant: TenantContext | None = Depends(get_optional_tenant),
) -> dict:
    live = _resolve_live_store(dataset, tenant)
    if live:
        return get_live_basket(live[0], live[1], top_n=top_n)
    if dataset == "novamart":
        return get_novamart_basket(stock_code=stock_code, min_support_invoices=min_support_invoices, top_n=top_n)
    return compute_market_basket(stock_code=stock_code, min_support_invoices=max(25, min_support_invoices), top_n=top_n)


@app.get("/api/reports")
def api_reports(
    dataset: str = "novamart",
    question: str = "How did sales perform, and what should we review before the next meeting?",
    period_a_start: str | None = None,
    period_a_end: str | None = None,
    period_b_start: str | None = None,
    period_b_end: str | None = None,
    country: str | None = None,
    stock_code: str | None = None,
    forecast_target: str = Query(default="net_value_gbp", pattern="^(net_value_gbp|units_net|daily|weekly)$"),
    tenant: TenantContext | None = Depends(get_optional_tenant),
) -> dict:
    live = _resolve_live_store(dataset, tenant)
    if live:
        return build_live_report(live[0], live[1], start_date=period_a_start, end_date=period_b_end)
    if dataset == "novamart":
        return build_novamart_report(
            question=question,
            period_a_start=period_a_start or "2025-01-01",
            period_a_end=period_a_end or "2025-06-30",
            period_b_start=period_b_start or "2025-07-01",
            period_b_end=period_b_end or "2025-12-31",
            country=country,
            stock_code=stock_code,
            forecast_target=forecast_target,
        )
    return build_executive_report(
        question=question,
        period_a_start=period_a_start or "2010-09-01",
        period_a_end=period_a_end or "2010-11-30",
        period_b_start=period_b_start or "2011-09-01",
        period_b_end=period_b_end or "2011-11-30",
        country=country,
        stock_code=stock_code,
        forecast_target="units_net" if forecast_target == "units_net" else "net_value_gbp",
    )


@app.get("/api/reports/export")
def api_reports_export(
    dataset: str = "novamart",
    format: str = Query(default="csv", pattern="^(csv|pdf)$"),
    question: str = "How did sales perform, and what should we review before the next meeting?",
    period_a_start: str | None = None,
    period_a_end: str | None = None,
    period_b_start: str | None = None,
    period_b_end: str | None = None,
    country: str | None = None,
    stock_code: str | None = None,
    forecast_target: str = Query(default="net_value_gbp", pattern="^(net_value_gbp|units_net|daily|weekly)$"),
    tenant: TenantContext | None = Depends(get_optional_tenant),
) -> Response:
    live = _resolve_live_store(dataset, tenant)
    if live:
        if format == "csv":
            return Response(
                content=export_live_csv(live[0], live[1], start_date=period_a_start, end_date=period_b_end),
                media_type="text/csv",
                headers={"Content-Disposition": f'attachment; filename="retailiq_live_{live[1][:8]}_report.csv"'},
            )
        return Response(
            content=export_live_pdf(live[0], live[1], start_date=period_a_start, end_date=period_b_end),
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="retailiq_live_{live[1][:8]}_report.pdf"'},
        )

    report = api_reports(
        dataset=dataset,
        question=question,
        period_a_start=period_a_start,
        period_a_end=period_a_end,
        period_b_start=period_b_start,
        period_b_end=period_b_end,
        country=country,
        stock_code=stock_code,
        forecast_target=forecast_target,
        tenant=tenant,
    )
    if format == "csv":
        return Response(
            content=export_report_csv(report),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="retailiq_{dataset}_report.csv"'},
        )
    return Response(
        content=export_report_pdf(report),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="retailiq_{dataset}_report.pdf"'},
    )


FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend")
