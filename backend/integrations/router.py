"""FastAPI router for Multi-Tenant Auth, Store Connections, Sync Jobs, and Webhooks."""

from __future__ import annotations

import json
import secrets
import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field

from backend.integrations.adapters import AdapterError, get_adapter
from backend.integrations.db import get_db, utcnow_iso
from backend.integrations.security import (
    TenantContext,
    create_access_token,
    encrypt_dict,
    encrypt_secret,
    get_current_tenant,
    hash_password,
    verify_password,
    verify_store_ownership,
)
from backend.integrations.sync_engine import (
    enqueue_sync_job,
    ingest_webhook_event,
    replay_webhook_event,
)

router = APIRouter(tags=["Live Store Integrations"])


# ---------------------------------------------------------------------------
# Auth Models & Endpoints
# ---------------------------------------------------------------------------

class RegisterRequest(BaseModel):
    business_name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=160)
    password: str = Field(min_length=6, max_length=128)


class LoginRequest(BaseModel):
    email: str = Field(min_length=5, max_length=160)
    password: str = Field(min_length=1, max_length=128)


@router.post("/api/auth/register")
def register_tenant(req: RegisterRequest) -> dict[str, Any]:
    email_norm = req.email.strip().lower()
    tenant_id = str(uuid.uuid4())
    now = utcnow_iso()
    pw_hash = hash_password(req.password)
    with get_db() as conn:
        existing = conn.execute("SELECT id FROM tenants WHERE email = ?", (email_norm,)).fetchone()
        if existing:
            raise HTTPException(status_code=409, detail="An account with this email already exists. Please sign in.")
        conn.execute(
            "INSERT INTO tenants (id, business_name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
            (tenant_id, req.business_name.strip(), email_norm, pw_hash, now),
        )
    token = create_access_token(tenant_id, email_norm, req.business_name.strip())
    return {
        "token": token,
        "tenant": {"tenant_id": tenant_id, "business_name": req.business_name.strip(), "email": email_norm},
    }


@router.post("/api/auth/login")
def login_tenant(req: LoginRequest) -> dict[str, Any]:
    email_norm = req.email.strip().lower()
    with get_db() as conn:
        row = conn.execute("SELECT * FROM tenants WHERE email = ?", (email_norm,)).fetchone()
    if not row or not verify_password(req.password, row["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password.")
    token = create_access_token(row["id"], row["email"], row["business_name"])
    return {
        "token": token,
        "tenant": {"tenant_id": row["id"], "business_name": row["business_name"], "email": row["email"]},
    }


@router.get("/api/auth/me")
def get_me(tenant: TenantContext = Depends(get_current_tenant)) -> dict[str, Any]:
    return {"tenant": {"tenant_id": tenant.tenant_id, "business_name": tenant.business_name, "email": tenant.email}}


# ---------------------------------------------------------------------------
# Store Connections Models & Endpoints
# ---------------------------------------------------------------------------

class ConnectStoreRequest(BaseModel):
    store_name: str = Field(min_length=2, max_length=120)
    platform: Literal["shopify", "woocommerce", "custom"]
    store_url: str = Field(min_length=4, max_length=300)
    credentials: dict[str, Any] = Field(default_factory=dict)
    webhook_secret: str | None = None
    sync_mode: Literal["webhook", "polling", "hybrid"] = "hybrid"
    sync_interval_minutes: int = Field(default=15, ge=1, le=1440)
    date_from: str | None = None
    date_to: str | None = None
    verify_remote: bool = False
    auto_import: bool = False


class SyncTriggerRequest(BaseModel):
    job_type: Literal["historical_import", "incremental_sync", "reconciliation"] = "incremental_sync"
    date_from: str | None = None
    date_to: str | None = None


class DisconnectRequest(BaseModel):
    purge_data: bool = False


def _sanitize_store_row(row: dict[str, Any]) -> dict[str, Any]:
    """Strip encrypted credentials/secrets before returning store metadata to frontend."""
    return {
        "id": row["id"],
        "store_name": row["store_name"],
        "platform": row["platform"],
        "store_url": row["store_url"],
        "status": row["status"],
        "sync_mode": row["sync_mode"],
        "sync_interval_minutes": row["sync_interval_minutes"],
        "last_sync_at": row["last_sync_at"],
        "last_sync_status": row["last_sync_status"],
        "last_error": row["last_error"],
        "imported_orders_count": row["imported_orders_count"],
        "imported_products_count": row["imported_products_count"],
        "imported_customers_count": row["imported_customers_count"],
        "webhook_url": f"/api/webhooks/{row['platform']}/{row['id']}",
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


@router.get("/api/integrations/stores")
def list_stores(tenant: TenantContext = Depends(get_current_tenant)) -> dict[str, Any]:
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM store_connections WHERE tenant_id = ? ORDER BY created_at DESC",
            (tenant.tenant_id,),
        ).fetchall()
    return {"stores": [_sanitize_store_row(dict(r)) for r in rows]}


@router.post("/api/integrations/stores", status_code=201)
def connect_store(req: ConnectStoreRequest, tenant: TenantContext = Depends(get_current_tenant)) -> dict[str, Any]:
    if req.verify_remote:
        try:
            adapter = get_adapter(req.platform, req.store_url, req.credentials)
            adapter.test_connection()
        except AdapterError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    store_id = str(uuid.uuid4())
    now = utcnow_iso()
    wh_secret = (req.webhook_secret or "").strip() or secrets.token_hex(24)

    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO store_connections (
                id, tenant_id, store_name, platform, store_url,
                credentials_encrypted, webhook_secret_encrypted,
                status, sync_mode, sync_interval_minutes,
                created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, 'connected', ?, ?, ?, ?)
            """,
            (
                store_id,
                tenant.tenant_id,
                req.store_name.strip(),
                req.platform,
                req.store_url.strip(),
                encrypt_dict(req.credentials),
                encrypt_secret(wh_secret),
                req.sync_mode,
                req.sync_interval_minutes,
                now,
                now,
            ),
        )
        row = dict(conn.execute("SELECT * FROM store_connections WHERE id = ?", (store_id,)).fetchone())

    job_info = None
    if req.auto_import:
        job_info = enqueue_sync_job(
            tenant.tenant_id,
            store_id,
            job_type="historical_import",
            date_from=req.date_from,
            date_to=req.date_to,
            run_async=True,
        )

    return {
        "store": _sanitize_store_row(row),
        "webhook_secret_once": wh_secret,
        "initial_job": job_info,
        "read_only_notice": "RETAILIQ only reads orders, products, and customers. It never modifies your live store.",
    }


@router.get("/api/integrations/stores/{store_id}")
def get_store_detail(store_id: str, tenant: TenantContext = Depends(get_current_tenant)) -> dict[str, Any]:
    row = verify_store_ownership(tenant.tenant_id, store_id)
    with get_db() as conn:
        jobs = [
            dict(j)
            for j in conn.execute(
                "SELECT * FROM sync_jobs WHERE tenant_id = ? AND store_id = ? ORDER BY created_at DESC LIMIT 15",
                (tenant.tenant_id, store_id),
            ).fetchall()
        ]
        events = [
            {
                "id": e["id"],
                "event_id": e["event_id"],
                "topic": e["topic"],
                "status": e["status"],
                "attempts": e["attempts"],
                "error_message": e["error_message"],
                "received_at": e["received_at"],
                "processed_at": e["processed_at"],
            }
            for e in conn.execute(
                "SELECT id, event_id, topic, status, attempts, error_message, received_at, processed_at FROM webhook_events WHERE tenant_id = ? AND store_id = ? ORDER BY received_at DESC LIMIT 20",
                (tenant.tenant_id, store_id),
            ).fetchall()
        ]
        ml_model = conn.execute(
            "SELECT model_version, trained_at, training_orders_count, metrics_json FROM store_ml_models WHERE tenant_id = ? AND store_id = ? ORDER BY model_version DESC LIMIT 1",
            (tenant.tenant_id, store_id),
        ).fetchone()

    return {
        "store": _sanitize_store_row(row),
        "sync_jobs": jobs,
        "webhook_events": events,
        "ml_model": {
            "model_version": ml_model["model_version"],
            "trained_at": ml_model["trained_at"],
            "training_orders_count": ml_model["training_orders_count"],
            "metrics": json.loads(ml_model["metrics_json"]),
        }
        if ml_model
        else None,
    }


@router.post("/api/integrations/stores/{store_id}/sync")
def trigger_store_sync(
    store_id: str,
    req: SyncTriggerRequest,
    tenant: TenantContext = Depends(get_current_tenant),
) -> dict[str, Any]:
    row = verify_store_ownership(tenant.tenant_id, store_id)
    if row["status"] == "disconnected":
        raise HTTPException(status_code=400, detail="Store is disconnected. Reconnect before syncing.")
    return enqueue_sync_job(
        tenant.tenant_id,
        store_id,
        job_type=req.job_type,
        date_from=req.date_from,
        date_to=req.date_to,
        run_async=True,
    )


@router.post("/api/integrations/stores/{store_id}/disconnect")
def disconnect_store(
    store_id: str,
    req: DisconnectRequest,
    tenant: TenantContext = Depends(get_current_tenant),
) -> dict[str, Any]:
    verify_store_ownership(tenant.tenant_id, store_id)
    now = utcnow_iso()
    with get_db() as conn:
        conn.execute(
            """
            UPDATE store_connections
            SET status = 'disconnected', credentials_encrypted = '', webhook_secret_encrypted = '', updated_at = ?
            WHERE id = ? AND tenant_id = ?
            """,
            (now, store_id, tenant.tenant_id),
        )
        if req.purge_data:
            conn.execute("DELETE FROM live_order_items WHERE tenant_id = ? AND store_id = ?", (tenant.tenant_id, store_id))
            conn.execute("DELETE FROM live_orders WHERE tenant_id = ? AND store_id = ?", (tenant.tenant_id, store_id))
            conn.execute("DELETE FROM live_products WHERE tenant_id = ? AND store_id = ?", (tenant.tenant_id, store_id))
            conn.execute("DELETE FROM live_customers WHERE tenant_id = ? AND store_id = ?", (tenant.tenant_id, store_id))
            conn.execute(
                "UPDATE store_connections SET imported_orders_count = 0, imported_products_count = 0, imported_customers_count = 0 WHERE id = ?",
                (store_id,),
            )
    return {"status": "disconnected", "credentials_revoked": True, "data_purged": req.purge_data}


@router.post("/api/integrations/stores/{store_id}/events/{event_record_id}/replay")
def replay_failed_event(
    store_id: str,
    event_record_id: str,
    tenant: TenantContext = Depends(get_current_tenant),
) -> dict[str, Any]:
    verify_store_ownership(tenant.tenant_id, store_id)
    try:
        return replay_webhook_event(tenant.tenant_id, store_id, event_record_id, run_async=False)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/api/integrations/stores/{store_id}/orders")
def list_store_orders(
    store_id: str,
    limit: int = Query(default=25, ge=1, le=200),
    tenant: TenantContext = Depends(get_current_tenant),
) -> dict[str, Any]:
    verify_store_ownership(tenant.tenant_id, store_id)
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT o.source_order_id, o.order_number, COALESCE(c.customer_name, 'Guest Customer') AS customer_name,
                   o.order_date, o.order_status, o.payment_method,
                   o.gross_amount, o.discount_amount, o.refunded_amount, o.net_amount
            FROM live_orders o
            LEFT JOIN live_customers c
              ON o.tenant_id = c.tenant_id AND o.store_id = c.store_id AND o.source_customer_id = c.source_customer_id
            WHERE o.tenant_id = ? AND o.store_id = ?
            ORDER BY o.order_date DESC
            LIMIT ?
            """,
            (tenant.tenant_id, store_id, limit),
        ).fetchall()
    return {"orders": [dict(r) for r in rows]}


# ---------------------------------------------------------------------------
# Webhook Receiver (HMAC-authenticated per store)
# ---------------------------------------------------------------------------

@router.post("/api/webhooks/{platform}/{store_id}")
async def receive_webhook(platform: str, store_id: str, request: Request) -> dict[str, Any]:
    raw_body = await request.body()
    headers = dict(request.headers)
    status_code, body = ingest_webhook_event(store_id, raw_body, headers, run_async=True)
    if status_code >= 400:
        raise HTTPException(status_code=status_code, detail=body.get("detail", "Webhook rejected"))
    return body
