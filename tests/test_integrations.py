"""Automated tests for Live E-Commerce Store Integrations, Multi-Tenant Security, Webhooks, Sync & ML."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.integrations.adapters import CustomRestAdapter
from backend.integrations.db import get_db, init_db
from backend.integrations.live_analytics import get_live_forecast, get_live_overview, maybe_retrain_store_models
from backend.integrations.sync_engine import enqueue_sync_job, ingest_webhook_event, process_webhook_event, replay_webhook_event
from backend.main import app


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("RETAILIQ_INTEGRATIONS_DIR", str(tmp_path / "integrations"))
    monkeypatch.setenv("RETAILIQ_DB_PATH", str(tmp_path / "integrations" / "test_live.db"))
    monkeypatch.setenv("RETAILIQ_ENCRYPTION_KEY", "test-passphrase-for-retailiq-encryption")
    monkeypatch.setenv("RETAILIQ_AUTH_SECRET", "test-auth-secret-for-retailiq")
    init_db()
    return tmp_path


def _register_and_login(client: TestClient, name: str, email: str) -> tuple[str, str]:
    res = client.post(
        "/api/auth/register",
        json={"business_name": name, "email": email, "password": "secure-password-123"},
    )
    assert res.status_code == 200
    body = res.json()
    return body["token"], body["tenant"]["tenant_id"]


def test_tenant_isolation_and_credential_encryption(isolated_env: Path):
    client = TestClient(app)

    # Unauthenticated requests must be rejected
    assert client.get("/api/integrations/stores").status_code == 401
    assert client.get("/api/overview?dataset=live:some-store").status_code == 401

    token_a, _ = _register_and_login(client, "Alpha Store", "alpha@example.com")
    token_b, _ = _register_and_login(client, "Beta Store", "beta@example.com")

    # Tenant A connects a Shopify store
    res = client.post(
        "/api/integrations/stores",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "store_name": "Alpha Shopify",
            "platform": "shopify",
            "store_url": "https://alpha-shop.myshopify.com",
            "credentials": {"access_token": "shpat_secret_alpha_token"},
            "webhook_secret": "whsec_alpha_123",
            "sync_mode": "hybrid",
            "auto_import": False,
        },
    )
    assert res.status_code == 201
    store_id = res.json()["store"]["id"]
    assert "shpat_secret_alpha_token" not in json.dumps(res.json())

    # Verify credentials are encrypted at rest in SQLite
    with get_db() as conn:
        row = conn.execute("SELECT credentials_encrypted, webhook_secret_encrypted FROM store_connections WHERE id = ?", (store_id,)).fetchone()
        assert "shpat_secret_alpha_token" not in row["credentials_encrypted"]
        assert "whsec_alpha_123" not in row["webhook_secret_encrypted"]

    # Tenant B cannot see or query Tenant A's store or live analytics
    assert client.get("/api/integrations/stores", headers={"Authorization": f"Bearer {token_b}"}).json()["stores"] == []
    assert client.get(f"/api/integrations/stores/{store_id}", headers={"Authorization": f"Bearer {token_b}"}).status_code == 404
    assert client.get(f"/api/overview?dataset=live:{store_id}", headers={"Authorization": f"Bearer {token_b}"}).status_code == 404


def test_webhook_hmac_verification_idempotency_and_replay(isolated_env: Path):
    client = TestClient(app)
    token, tenant_id = _register_and_login(client, "Webhook Shop", "wh@example.com")

    # 1. Custom store webhook HMAC-SHA256 verification + idempotency + refund math
    res = client.post(
        "/api/integrations/stores",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "store_name": "Custom Shop",
            "platform": "custom",
            "store_url": "https://custom.example.com/api",
            "credentials": {"api_key": "cust_key_1"},
            "webhook_secret": "custom_wh_secret",
            "auto_import": False,
        },
    )
    store_id = res.json()["store"]["id"]

    order_payload = json.dumps({
        "event_id": "evt-1001",
        "topic": "orders/create",
        "order_id": "ORD-1",
        "order_number": "#1001",
        "customer_id": "CUST-1",
        "order_date": "2025-11-10T10:00:00Z",
        "status": "completed",
        "gross_amount": 1000.0,
        "discount_amount": 100.0,
        "refunded_amount": 0.0,
        "items": [{"line_id": "L1", "product_id": "P1", "product_name": "Ceramic Mug", "quantity": 2, "unit_price": 500.0}],
    }).encode("utf-8")

    # Invalid signature must return 401
    code_bad, _ = ingest_webhook_event(store_id, order_payload, {"X-RetailIQ-Signature": "sha256=deadbeef"}, run_async=False)
    assert code_bad == 401

    # Valid signature succeeds
    valid_sig = "sha256=" + hmac.new(b"custom_wh_secret", order_payload, hashlib.sha256).hexdigest()
    code_ok, body_ok = ingest_webhook_event(store_id, order_payload, {"X-RetailIQ-Signature": valid_sig}, run_async=False)
    assert code_ok == 200
    assert body_ok["status"] == "processed"

    # Duplicate delivery with same event_id is idempotent
    code_dup, body_dup = ingest_webhook_event(store_id, order_payload, {"X-RetailIQ-Signature": valid_sig}, run_async=False)
    assert code_dup == 200
    assert body_dup["status"] == "duplicate"
    assert body_dup["idempotent"] is True

    # Partial refund, cancelled order, and fully refunded order
    for evt_id, oid, status_val, gross, disc, ref in [
        ("evt-1002", "ORD-2", "partially_refunded", 1000.0, 0.0, 250.0),
        ("evt-1003", "ORD-3", "cancelled", 800.0, 0.0, 0.0),
        ("evt-1004", "ORD-4", "refunded", 600.0, 0.0, 600.0),
    ]:
        p = json.dumps({
            "event_id": evt_id, "topic": "orders/updated", "order_id": oid, "order_number": oid,
            "order_date": "2025-11-11T12:00:00Z", "status": status_val,
            "gross_amount": gross, "discount_amount": disc, "refunded_amount": ref,
            "items": [{"line_id": f"L-{oid}", "product_id": "P1", "product_name": "Ceramic Mug", "quantity": 1, "unit_price": gross}],
        }).encode("utf-8")
        sig = "sha256=" + hmac.new(b"custom_wh_secret", p, hashlib.sha256).hexdigest()
        c, _ = ingest_webhook_event(store_id, p, {"X-RetailIQ-Signature": sig}, run_async=False)
        assert c == 200

    ov = get_live_overview(tenant_id, store_id)
    # Completed ORD-1 (900) + Partially Refunded ORD-2 (750) = 1650.0; Cancelled/Refunded = 0
    assert ov["kpis"]["net_transaction_value"] == 1650.0
    assert ov["kpis"]["invoice_count"] == 2
    assert ov["kpis"]["cancellation_invoices"] == 2

    # Failed webhook event + manual replay
    fail_payload = json.dumps({
        "event_id": "evt-fail-1", "topic": "orders/create", "order_id": "ORD-5", "order_number": "#1005",
        "order_date": "2025-11-12T10:00:00Z", "status": "completed", "gross_amount": 500.0,
        "_simulate_transient_error": True, "_fail_attempts": 5,
    }).encode("utf-8")
    fail_sig = "sha256=" + hmac.new(b"custom_wh_secret", fail_payload, hashlib.sha256).hexdigest()
    _, fail_res = ingest_webhook_event(store_id, fail_payload, {"X-RetailIQ-Signature": fail_sig}, run_async=False)
    assert fail_res["status"] == "failed"

    # Clear simulated failure in stored payload and replay via API
    with get_db() as conn:
        fixed = json.loads(fail_payload.decode("utf-8"))
        fixed["_fail_attempts"] = 0
        conn.execute("UPDATE webhook_events SET payload_json = ? WHERE id = ?", (json.dumps(fixed), fail_res["record_id"]))
    rep = client.post(
        f"/api/integrations/stores/{store_id}/events/{fail_res['record_id']}/replay",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert rep.status_code == 200
    assert rep.json()["status"] == "processed"


def test_shopify_woocommerce_hmac_and_paginated_import_with_rate_limit(isolated_env: Path):
    client = TestClient(app)
    token, tenant_id = _register_and_login(client, "Paginated Shop", "page@example.com")

    # Shopify HMAC check
    res_s = client.post(
        "/api/integrations/stores",
        headers={"Authorization": f"Bearer {token}"},
        json={"store_name": "S1", "platform": "shopify", "store_url": "https://s1.myshopify.com", "credentials": {"access_token": "tok"}, "webhook_secret": "shop_sec"},
    )
    s_id = res_s.json()["store"]["id"]
    body = json.dumps({"id": 999, "name": "#999", "created_at": "2025-10-01T00:00:00Z", "financial_status": "paid", "total_line_items_price": "200.00", "total_discounts": "0.00", "line_items": []}).encode("utf-8")
    good_hmac = base64.b64encode(hmac.new(b"shop_sec", body, hashlib.sha256).digest()).decode("ascii")
    c_ok, _ = ingest_webhook_event(s_id, body, {"X-Shopify-Hmac-Sha256": good_hmac, "X-Shopify-Topic": "orders/create", "X-Shopify-Webhook-Id": "sh-1"}, run_async=False)
    assert c_ok == 200

    # Custom REST paginated import with 429 Retry-After
    res_c = client.post(
        "/api/integrations/stores",
        headers={"Authorization": f"Bearer {token}"},
        json={"store_name": "C1", "platform": "custom", "store_url": "https://mock.store", "credentials": {"api_key": "k1"}},
    )
    c_id = res_c.json()["store"]["id"]

    call_counts = {"orders": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/products"):
            return httpx.Response(200, json={"products": [{"product_id": "P1", "name": "Tea", "category": "Beverages", "unit_price": 300.0}], "has_more": False})
        if request.url.path.endswith("/customers"):
            return httpx.Response(200, json={"customers": [{"customer_id": "C1", "name": "Asha", "city": "Mumbai"}], "has_more": False})
        if request.url.path.endswith("/orders"):
            call_counts["orders"] += 1
            if call_counts["orders"] == 1:
                return httpx.Response(429, headers={"Retry-After": "0.05"})
            page = request.url.params.get("page", "1")
            if page == "1":
                return httpx.Response(200, json={"orders": [{"order_id": "O1", "order_number": "#1", "customer_id": "C1", "order_date": "2025-10-01", "status": "completed", "gross_amount": 300.0, "items": []}], "has_more": True, "next_page": 2, "total_pages": 2})
            return httpx.Response(200, json={"orders": [{"order_id": "O2", "order_number": "#2", "customer_id": "C1", "order_date": "2025-10-02", "status": "completed", "gross_amount": 400.0, "items": []}], "has_more": False, "total_pages": 2})
        return httpx.Response(404)

    mock_client = httpx.Client(transport=httpx.MockTransport(handler))
    sync_res = enqueue_sync_job(tenant_id, c_id, job_type="historical_import", run_async=False, http_client=mock_client)
    assert sync_res["status"] == "completed"
    ov = get_live_overview(tenant_id, c_id)
    assert ov["kpis"]["invoice_count"] == 2
    assert ov["kpis"]["net_transaction_value"] == 700.0

    # Insufficient data honesty check (<28 days)
    fc_short = get_live_forecast(tenant_id, c_id)
    assert fc_short["data_sufficient"] is False
    assert "days" in fc_short["limitation_reason"].lower()

    # Secure disconnect revokes credentials
    disc = client.post(f"/api/integrations/stores/{c_id}/disconnect", headers={"Authorization": f"Bearer {token}"}, json={"purge_data": False})
    assert disc.status_code == 200
    assert disc.json()["credentials_revoked"] is True


def test_live_store_isolated_ml_training(isolated_env: Path):
    client = TestClient(app)
    token, tenant_id = _register_and_login(client, "ML Shop", "ml@example.com")
    res = client.post(
        "/api/integrations/stores",
        headers={"Authorization": f"Bearer {token}"},
        json={"store_name": "ML Store", "platform": "custom", "store_url": "https://ml.store", "credentials": {"api_key": "k"}},
    )
    store_id = res.json()["store"]["id"]

    # Seed 36 days of orders
    start = datetime(2025, 10, 1, tzinfo=timezone.utc)
    with get_db() as conn:
        for i in range(36):
            dt = (start + timedelta(days=i)).isoformat()
            amt = 1200.0 + (i % 7) * 150.0
            conn.execute(
                """
                INSERT INTO live_orders (
                    tenant_id, store_id, source_order_id, order_number, source_customer_id,
                    order_date, order_status, payment_status, payment_method, currency,
                    gross_amount, discount_amount, refunded_amount, net_amount, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'Completed', 'paid', 'UPI', 'INR', ?, 0, 0, ?, ?)
                """,
                (tenant_id, store_id, f"O-{i}", f"#{100+i}", f"C-{i%5}", dt, amt, amt, dt),
            )
            conn.execute(
                """
                INSERT INTO live_order_items (
                    tenant_id, store_id, source_line_id, source_order_id, source_product_id,
                    product_name, quantity, unit_price, line_total
                ) VALUES (?, ?, ?, ?, 'P-1', 'Cotton Kurta', 2, ?, ?)
                """,
                (tenant_id, store_id, f"L-{i}", f"O-{i}", amt / 2, amt),
            )

    bundle = maybe_retrain_store_models(tenant_id, store_id, force=True)
    assert bundle["data_sufficient"] is True
    assert "Manchester United (HGBR)" in bundle["metrics"]
    assert len(bundle["series"]) > 30

    fc_res = client.get(f"/api/forecast?dataset=live:{store_id}", headers={"Authorization": f"Bearer {token}"})
    assert fc_res.status_code == 200
    assert fc_res.json()["data_sufficient"] is True
