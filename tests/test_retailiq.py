"""Automated tests for RETAILIQ pipeline, analytics engines, and FastAPI endpoints."""

from __future__ import annotations

from fastapi.testclient import TestClient

from backend.analytics.customers import get_customer_intelligence
from backend.analytics.forecast import run_forecast_lab
from backend.analytics.overview import get_overview
from backend.analytics.root_cause import investigate_root_cause
from backend.analytics.signals import detect_silent_signals
from backend.analytics.simulator import run_simulation
from backend.analytics.truth_engine import get_truth_engine_report
from backend.config import RAW_ZIP_PATH
from backend.data_store import get_transactions
from backend.main import app

client = TestClient(app)


def test_raw_archive_untouched_and_parquet_clean():
    assert RAW_ZIP_PATH.exists()
    assert RAW_ZIP_PATH.stat().st_size == 45622418
    df = get_transactions()
    assert len(df) == 1027017
    assert (df["Price"] <= 0).sum() == 0
    assert ((~df["IsCancellation"]) & (df["Quantity"] <= 0)).sum() == 0
    assert df["IsCancellation"].sum() > 0
    assert (~df["HasCustomerID"]).sum() > 0


def test_truth_engine_and_reversal_impact():
    report = get_truth_engine_report()
    assert report["raw_meta"]["raw_total_rows"] == 1067371
    assert 0 < report["data_quality"]["overall_score"] <= 100
    spotlights = report["cleaning_impact_examples"]["reversal_spotlights"]
    codes = {s["stock_code"]: s for s in spotlights}
    assert "23843" in codes
    assert codes["23843"]["gross_uncleaned_gbp"] > 100000
    assert codes["23843"]["net_after_cancellations_gbp"] < 1000


def test_root_cause_decomposition_identity():
    rc = investigate_root_cause(
        period_a_start="2010-09-01",
        period_a_end="2010-11-30",
        period_b_start="2011-09-01",
        period_b_end="2011-11-30",
    )
    decomp = rc["decomposition"]
    gross_delta = rc["period_b_summary"]["gross_value_gbp"] - rc["period_a_summary"]["gross_value_gbp"]
    assert abs((decomp["volume_effect_gbp"] + decomp["price_effect_gbp"]) - gross_delta) < 1.0
    assert len(rc["top_declines"]) > 0
    assert len(rc["top_gains"]) > 0
    assert len(rc["country_contributions"]) > 0


def test_simulator_scenarios():
    sim_cancel = run_simulation(scenario_type="exclude_cancellations")
    assert sim_cancel["simulated"]["net_value_gbp"] >= sim_cancel["baseline"]["net_value_gbp"]
    sim_vol = run_simulation(scenario_type="volume_shift", volume_change_pct=15.0)
    assert sim_vol["difference"]["net_value_gbp"] > 0


def test_signals_and_customers():
    sig = detect_silent_signals()
    assert sig["signal_count"] >= 3
    cust = get_customer_intelligence()
    assert not cust["empty"]
    assert cust["attribution"]["unattributed_row_pct"] > 20.0
    assert 0 < cust["summary"]["repeat_rate_pct"] < 100


def test_forecast_chronological_split():
    from pathlib import Path
    fc = run_forecast_lab(target="net_value_gbp", test_weeks=12)
    assert fc["split"]["test_weeks"] == 12
    test_points = [p for p in fc["series"] if p["split"] == "test"]
    train_points = [p for p in fc["series"] if p["split"] == "train"]
    assert len(test_points) == 12
    assert train_points[-1]["week"] < test_points[0]["week"]
    assert len(fc["models"]) == 5
    model_names = {m["name"] for m in fc["models"]}
    assert "Manchester United" in model_names
    assert "HistGradientBoosting Regressor" in model_names
    assert Path(fc["artifact_path"]).exists()
    sig = detect_silent_signals()
    assert sig["isolation_forest"]["anomaly_count"] > 0
    assert Path(sig["isolation_forest"]["artifact_path"]).exists()


def test_api_endpoints_and_exports():
    assert client.get("/api/health").status_code == 200
    assert client.get("/api/filters").status_code == 200
    assert client.get("/api/overview").status_code == 200
    assert client.get("/api/truth-engine").status_code == 200
    assert client.get("/api/root-cause").status_code == 200
    assert client.post("/api/simulator", json={"scenario_type": "volume_shift", "volume_change_pct": 10}).status_code == 200
    assert client.get("/api/signals").status_code == 200
    assert client.get("/api/customers").status_code == 200
    assert client.get("/api/forecast").status_code == 200
    basket_resp = client.get("/api/basket")
    assert basket_resp.status_code == 200
    assert len(basket_resp.json()["rules"]) > 0
    chat_resp = client.post("/api/chat", json={"question": "How did Germany perform?"})
    assert chat_resp.status_code == 200
    assert "Germany" in chat_resp.json()["answer"]
    assert chat_resp.json()["redirect"]["tab"] == "overview"
    hi_prod = client.post("/api/chat", json={"question": "Which product has the highest sale?"})
    assert hi_prod.status_code == 200
    assert hi_prod.json()["intent"] == "ranking_product"
    hi_month = client.post("/api/chat", json={"question": "Which month had the highest sale?"})
    assert hi_month.status_code == 200
    assert hi_month.json()["intent"] == "ranking_month"
    yr_resp = client.post("/api/chat", json={"question": "What were sales in 2011?"})
    assert yr_resp.status_code == 200
    assert yr_resp.json()["intent"] == "period_lookup"
    grow_resp = client.post("/api/chat", json={"question": "i am asking how can i increase"})
    assert grow_resp.status_code == 200
    assert grow_resp.json()["intent"] == "growth_advice"
    for q_text, expected_intent in [
        ("Top 5 products", "ranking_product"),
        ("Which product has most cancellations?", "ranking_cancelled"),
        ("What were sales in Q4 2011?", "period_lookup"),
        ("What is the average order value?", "averages"),
        ("How many products and orders?", "counts"),
        ("Compare 2010 and 2011 sales", "root_cause"),
        ("What is my profit?", "scope_limitation"),
        ("tell me the most commen complain", "complaints"),
    ]:
        r = client.post("/api/chat", json={"question": q_text})
        assert r.status_code == 200
        assert r.json()["intent"] == expected_intent
    assert client.get("/api/reports").status_code == 200

    csv_resp = client.get("/api/reports/export?format=csv")
    assert csv_resp.status_code == 200
    assert b"RETAILIQ Executive Report" in csv_resp.content

    pdf_resp = client.get("/api/reports/export?format=pdf")
    assert pdf_resp.status_code == 200
    assert pdf_resp.content.startswith(b"%PDF")
