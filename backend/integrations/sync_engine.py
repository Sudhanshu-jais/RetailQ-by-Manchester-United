"""Background synchronization engine, idempotent webhook processor, and reconciliation."""

from __future__ import annotations

import json
import logging
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any

import httpx

from backend.integrations.adapters import NormalizedPage, get_adapter
from backend.integrations.db import get_db, utcnow_iso
from backend.integrations.security import decrypt_dict, decrypt_secret

logger = logging.getLogger("retailiq.integrations.sync")

_EXECUTOR = ThreadPoolExecutor(max_workers=4, thread_name_prefix="retailiq-sync")


def _upsert_normalized_page(tenant_id: str, store_id: str, page: NormalizedPage) -> int:
    """Persist normalized customers, products, orders, and order_items idempotently."""
    now = utcnow_iso()
    written = 0
    with get_db() as conn:
        for c in page.customers:
            conn.execute(
                """
                INSERT INTO live_customers (tenant_id, store_id, source_customer_id, customer_name, city, country, registration_date, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(tenant_id, store_id, source_customer_id) DO UPDATE SET
                    customer_name = excluded.customer_name,
                    city = excluded.city,
                    country = excluded.country,
                    updated_at = excluded.updated_at
                """,
                (
                    tenant_id,
                    store_id,
                    c["source_customer_id"],
                    c["customer_name"],
                    c.get("city", "Unknown"),
                    c.get("country", "Unknown"),
                    c.get("registration_date"),
                    now,
                ),
            )
            written += 1

        for p in page.products:
            conn.execute(
                """
                INSERT INTO live_products (tenant_id, store_id, source_product_id, sku, product_name, category, unit_price, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(tenant_id, store_id, source_product_id) DO UPDATE SET
                    sku = excluded.sku,
                    product_name = excluded.product_name,
                    category = excluded.category,
                    unit_price = excluded.unit_price,
                    updated_at = excluded.updated_at
                """,
                (
                    tenant_id,
                    store_id,
                    p["source_product_id"],
                    p["sku"],
                    p["product_name"],
                    p.get("category", "Uncategorized"),
                    float(p.get("unit_price", 0.0)),
                    now,
                ),
            )
            written += 1

        for o in page.orders:
            conn.execute(
                """
                INSERT INTO live_orders (
                    tenant_id, store_id, source_order_id, order_number, source_customer_id,
                    order_date, order_status, payment_status, payment_method, currency,
                    gross_amount, discount_amount, refunded_amount, net_amount, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(tenant_id, store_id, source_order_id) DO UPDATE SET
                    order_number = excluded.order_number,
                    source_customer_id = excluded.source_customer_id,
                    order_date = excluded.order_date,
                    order_status = excluded.order_status,
                    payment_status = excluded.payment_status,
                    payment_method = excluded.payment_method,
                    currency = excluded.currency,
                    gross_amount = excluded.gross_amount,
                    discount_amount = excluded.discount_amount,
                    refunded_amount = excluded.refunded_amount,
                    net_amount = excluded.net_amount,
                    updated_at = excluded.updated_at
                """,
                (
                    tenant_id,
                    store_id,
                    o["source_order_id"],
                    o["order_number"],
                    o.get("source_customer_id"),
                    o["order_date"],
                    o["order_status"],
                    o.get("payment_status", "paid"),
                    o.get("payment_method", "Online"),
                    o.get("currency", "INR"),
                    float(o["gross_amount"]),
                    float(o["discount_amount"]),
                    float(o["refunded_amount"]),
                    float(o["net_amount"]),
                    now,
                ),
            )
            written += 1

        # Replace order items per order when order items are supplied
        if page.order_items:
            order_ids = {li["source_order_id"] for li in page.order_items}
            for oid in order_ids:
                conn.execute(
                    "DELETE FROM live_order_items WHERE tenant_id = ? AND store_id = ? AND source_order_id = ?",
                    (tenant_id, store_id, oid),
                )
            for li in page.order_items:
                conn.execute(
                    """
                    INSERT INTO live_order_items (
                        tenant_id, store_id, source_line_id, source_order_id,
                        source_product_id, product_name, quantity, unit_price, line_total
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        tenant_id,
                        store_id,
                        li["source_line_id"],
                        li["source_order_id"],
                        li["source_product_id"],
                        li["product_name"],
                        int(li["quantity"]),
                        float(li["unit_price"]),
                        float(li["line_total"]),
                    ),
                )

        # Refresh store entity counts
        orders_cnt = conn.execute(
            "SELECT COUNT(*) AS cnt FROM live_orders WHERE tenant_id = ? AND store_id = ?",
            (tenant_id, store_id),
        ).fetchone()["cnt"]
        products_cnt = conn.execute(
            "SELECT COUNT(*) AS cnt FROM live_products WHERE tenant_id = ? AND store_id = ?",
            (tenant_id, store_id),
        ).fetchone()["cnt"]
        customers_cnt = conn.execute(
            "SELECT COUNT(*) AS cnt FROM live_customers WHERE tenant_id = ? AND store_id = ?",
            (tenant_id, store_id),
        ).fetchone()["cnt"]
        conn.execute(
            """
            UPDATE store_connections
            SET imported_orders_count = ?, imported_products_count = ?, imported_customers_count = ?, updated_at = ?
            WHERE id = ? AND tenant_id = ?
            """,
            (orders_cnt, products_cnt, customers_cnt, now, store_id, tenant_id),
        )
    return written


def _run_sync_job_sync(
    job_id: str,
    tenant_id: str,
    store_id: str,
    *,
    http_client: httpx.Client | None = None,
) -> dict[str, Any]:
    """Execute a historical import, incremental sync, or reconciliation job with checkpoints."""
    with get_db() as conn:
        store = conn.execute(
            "SELECT * FROM store_connections WHERE id = ? AND tenant_id = ?",
            (store_id, tenant_id),
        ).fetchone()
        job = conn.execute(
            "SELECT * FROM sync_jobs WHERE id = ? AND tenant_id = ? AND store_id = ?",
            (job_id, tenant_id, store_id),
        ).fetchone()
        if not store or not job:
            raise ValueError("Store or sync job not found.")
        store_d = dict(store)
        job_d = dict(job)
        if store_d["status"] == "disconnected":
            conn.execute(
                "UPDATE sync_jobs SET status = 'failed', error_message = 'Store is disconnected.', completed_at = ? WHERE id = ?",
                (utcnow_iso(), job_id),
            )
            return {"status": "failed"}

        conn.execute(
            "UPDATE sync_jobs SET status = 'running', started_at = ? WHERE id = ?",
            (utcnow_iso(), job_id),
        )
        conn.execute(
            "UPDATE store_connections SET status = 'syncing', updated_at = ? WHERE id = ?",
            (utcnow_iso(), store_id),
        )

    creds = decrypt_dict(store_d["credentials_encrypted"])
    adapter = get_adapter(store_d["platform"], store_d["store_url"], creds, http_client=http_client)
    cursor_state = json.loads(store_d.get("cursor_json") or "{}")
    date_from = job_d.get("date_from")
    date_to = job_d.get("date_to")

    processed_pages = 0
    records_imported = 0

    try:
        # 1. Products
        prod_cursor = None if job_d["job_type"] == "historical_import" else cursor_state.get("products_cursor")
        while True:
            page = adapter.fetch_products_page(cursor=prod_cursor)
            records_imported += _upsert_normalized_page(tenant_id, store_id, page)
            processed_pages += 1
            prod_cursor = page.next_cursor
            cursor_state["products_cursor"] = prod_cursor
            with get_db() as conn:
                conn.execute(
                    "UPDATE sync_jobs SET processed_pages = ?, records_imported = ? WHERE id = ?",
                    (processed_pages, records_imported, job_id),
                )
            if not prod_cursor:
                break

        # 2. Customers
        cust_cursor = None if job_d["job_type"] == "historical_import" else cursor_state.get("customers_cursor")
        while True:
            page = adapter.fetch_customers_page(cursor=cust_cursor)
            records_imported += _upsert_normalized_page(tenant_id, store_id, page)
            processed_pages += 1
            cust_cursor = page.next_cursor
            cursor_state["customers_cursor"] = cust_cursor
            with get_db() as conn:
                conn.execute(
                    "UPDATE sync_jobs SET processed_pages = ?, records_imported = ? WHERE id = ?",
                    (processed_pages, records_imported, job_id),
                )
            if not cust_cursor:
                break

        # 3. Orders (supports date range + checkpoint cursor)
        ord_cursor = None if job_d["job_type"] == "historical_import" else cursor_state.get("orders_cursor")
        while True:
            page = adapter.fetch_orders_page(date_from=date_from, date_to=date_to, cursor=ord_cursor)
            records_imported += _upsert_normalized_page(tenant_id, store_id, page)
            processed_pages += 1
            ord_cursor = page.next_cursor
            cursor_state["orders_cursor"] = ord_cursor
            cursor_state["last_reconciled_at"] = utcnow_iso()
            with get_db() as conn:
                conn.execute(
                    "UPDATE sync_jobs SET processed_pages = ?, total_pages = ?, records_imported = ? WHERE id = ?",
                    (processed_pages, page.total_pages or processed_pages, records_imported, job_id),
                )
                conn.execute(
                    "UPDATE store_connections SET cursor_json = ? WHERE id = ?",
                    (json.dumps(cursor_state), store_id),
                )
            if not ord_cursor:
                break

        now = utcnow_iso()
        with get_db() as conn:
            conn.execute(
                """
                UPDATE sync_jobs
                SET status = 'completed', processed_pages = ?, records_imported = ?, completed_at = ?
                WHERE id = ?
                """,
                (processed_pages, records_imported, now, job_id),
            )
            conn.execute(
                """
                UPDATE store_connections
                SET status = 'connected', last_sync_at = ?, last_sync_status = 'completed',
                    last_error = NULL, cursor_json = ?, updated_at = ?
                WHERE id = ?
                """,
                (now, json.dumps(cursor_state), now, store_id),
            )

        # Threshold-based ML retraining (never after a single order, only when >=25 new orders or no model yet)
        from backend.integrations.live_analytics import maybe_retrain_store_models
        maybe_retrain_store_models(tenant_id, store_id, force=(job_d["job_type"] == "historical_import"))
        return {"status": "completed", "records_imported": records_imported, "processed_pages": processed_pages}

    except Exception as exc:
        now = utcnow_iso()
        err_msg = str(exc)[:400]
        logger.warning("Sync job %s failed for store %s: %s", job_id, store_id, err_msg)
        with get_db() as conn:
            conn.execute(
                "UPDATE sync_jobs SET status = 'failed', error_message = ?, completed_at = ? WHERE id = ?",
                (err_msg, now, job_id),
            )
            conn.execute(
                """
                UPDATE store_connections
                SET status = 'error', last_sync_status = 'failed', last_error = ?, updated_at = ?
                WHERE id = ?
                """,
                (err_msg, now, store_id),
            )
        return {"status": "failed", "error": err_msg}


def enqueue_sync_job(
    tenant_id: str,
    store_id: str,
    *,
    job_type: str = "incremental_sync",
    date_from: str | None = None,
    date_to: str | None = None,
    run_async: bool = True,
    http_client: httpx.Client | None = None,
) -> dict[str, Any]:
    job_id = str(uuid.uuid4())
    now = utcnow_iso()
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO sync_jobs (id, tenant_id, store_id, job_type, status, date_from, date_to, created_at)
            VALUES (?, ?, ?, ?, 'queued', ?, ?, ?)
            """,
            (job_id, tenant_id, store_id, job_type, date_from, date_to, now),
        )
    if run_async and http_client is None:
        _EXECUTOR.submit(_run_sync_job_sync, job_id, tenant_id, store_id)
        return {"job_id": job_id, "status": "queued"}
    result = _run_sync_job_sync(job_id, tenant_id, store_id, http_client=http_client)
    return {"job_id": job_id, **result}


def process_webhook_event(event_row_id: str, *, max_attempts: int = 3) -> dict[str, Any]:
    """Process a queued webhook event with bounded retry backoff and dead-letter recording."""
    with get_db() as conn:
        ev = conn.execute("SELECT * FROM webhook_events WHERE id = ?", (event_row_id,)).fetchone()
        if not ev:
            return {"status": "missing"}
        ev_d = dict(ev)
        store = conn.execute(
            "SELECT * FROM store_connections WHERE id = ? AND tenant_id = ?",
            (ev_d["store_id"], ev_d["tenant_id"]),
        ).fetchone()
        if not store or store["status"] == "disconnected":
            conn.execute(
                "UPDATE webhook_events SET status = 'failed', error_message = 'Store disconnected.' WHERE id = ?",
                (event_row_id,),
            )
            return {"status": "failed"}

    creds = decrypt_dict(store["credentials_encrypted"])
    adapter = get_adapter(store["platform"], store["store_url"], creds)
    payload = json.loads(ev_d["payload_json"])
    topic = ev_d["topic"]

    delay = 0.25
    last_error = ""
    for attempt in range(1, max_attempts + 1):
        try:
            # Support explicit test failure injection only when payload asks for transient simulation
            if payload.get("_simulate_transient_error") and attempt <= int(payload.get("_fail_attempts", 1)):
                raise RuntimeError("Simulated temporary processing failure.")
            page = adapter.normalize_webhook_payload(topic, payload)
            _upsert_normalized_page(ev_d["tenant_id"], ev_d["store_id"], page)
            now = utcnow_iso()
            with get_db() as conn:
                conn.execute(
                    """
                    UPDATE webhook_events
                    SET status = 'processed', attempts = ?, error_message = NULL, processed_at = ?
                    WHERE id = ?
                    """,
                    (attempt, now, event_row_id),
                )
                conn.execute(
                    "UPDATE store_connections SET last_sync_at = ?, last_sync_status = 'webhook_ok', updated_at = ? WHERE id = ?",
                    (now, now, ev_d["store_id"]),
                )
            from backend.integrations.live_analytics import maybe_retrain_store_models
            maybe_retrain_store_models(ev_d["tenant_id"], ev_d["store_id"], force=False)
            return {"status": "processed", "attempts": attempt}
        except Exception as exc:
            last_error = str(exc)[:400]
            with get_db() as conn:
                conn.execute("UPDATE webhook_events SET attempts = ? WHERE id = ?", (attempt, event_row_id))
            if attempt < max_attempts:
                time.sleep(delay)
                delay *= 2

    with get_db() as conn:
        conn.execute(
            "UPDATE webhook_events SET status = 'failed', error_message = ? WHERE id = ?",
            (last_error, event_row_id),
        )
    return {"status": "failed", "error": last_error}


def ingest_webhook_event(
    store_id: str,
    raw_body: bytes,
    headers: dict[str, str],
    *,
    topic_override: str | None = None,
    event_id_override: str | None = None,
    run_async: bool = True,
) -> tuple[int, dict[str, Any]]:
    """Verify HMAC signature, enforce idempotency, and enqueue webhook event."""
    with get_db() as conn:
        store = conn.execute("SELECT * FROM store_connections WHERE id = ?", (store_id,)).fetchone()
    if not store or store["status"] == "disconnected":
        return 404, {"detail": "Active store connection not found."}

    store_d = dict(store)
    creds = decrypt_dict(store_d["credentials_encrypted"])
    webhook_secret = decrypt_secret(store_d["webhook_secret_encrypted"])
    adapter = get_adapter(store_d["platform"], store_d["store_url"], creds)

    if not adapter.verify_webhook_signature(raw_body, headers, webhook_secret):
        return 401, {"detail": "Invalid webhook signature."}

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except json.JSONDecodeError:
        return 400, {"detail": "Invalid JSON webhook payload."}

    lower_headers = {k.lower(): v for k, v in headers.items()}
    topic = (
        topic_override
        or lower_headers.get("x-shopify-topic")
        or lower_headers.get("x-wc-webhook-topic")
        or lower_headers.get("x-retailiq-topic")
        or str(payload.get("topic") or "orders/updated")
    )
    event_id = (
        event_id_override
        or lower_headers.get("x-shopify-webhook-id")
        or lower_headers.get("x-wc-webhook-delivery-id")
        or lower_headers.get("x-retailiq-delivery-id")
        or str(payload.get("event_id") or "")
    )
    if not event_id:
        event_id = f"{topic}:{payload.get('id') or payload.get('order_id') or uuid.uuid4()}"

    row_id = str(uuid.uuid4())
    now = utcnow_iso()
    with get_db() as conn:
        existing = conn.execute(
            "SELECT id, status FROM webhook_events WHERE store_id = ? AND event_id = ?",
            (store_id, event_id),
        ).fetchone()
        if existing:
            return 200, {"status": "duplicate", "idempotent": True, "event_id": event_id}

        conn.execute(
            """
            INSERT INTO webhook_events (
                id, tenant_id, store_id, platform, event_id, topic,
                signature_valid, status, attempts, payload_json, received_at
            )
            VALUES (?, ?, ?, ?, ?, ?, 1, 'queued', 0, ?, ?)
            """,
            (row_id, store_d["tenant_id"], store_id, store_d["platform"], event_id, topic, raw_body.decode("utf-8"), now),
        )

    if run_async:
        _EXECUTOR.submit(process_webhook_event, row_id)
        return 202, {"status": "queued", "event_id": event_id, "record_id": row_id}

    res = process_webhook_event(row_id)
    return 200 if res["status"] == "processed" else 202, {"event_id": event_id, "record_id": row_id, **res}


def replay_webhook_event(tenant_id: str, store_id: str, event_record_id: str, *, run_async: bool = False) -> dict[str, Any]:
    with get_db() as conn:
        row = conn.execute(
            "SELECT id FROM webhook_events WHERE id = ? AND tenant_id = ? AND store_id = ?",
            (event_record_id, tenant_id, store_id),
        ).fetchone()
        if not row:
            raise ValueError("Webhook event not found.")
        conn.execute(
            "UPDATE webhook_events SET status = 'queued', error_message = NULL WHERE id = ?",
            (event_record_id,),
        )
    if run_async:
        _EXECUTOR.submit(process_webhook_event, event_record_id)
        return {"status": "queued", "record_id": event_record_id}
    return process_webhook_event(event_record_id)


def reconcile_due_stores() -> int:
    """Periodic reconciliation / polling fallback for connected stores due for sync."""
    now = datetime.now(timezone.utc)
    triggered = 0
    with get_db() as conn:
        stores = conn.execute(
            "SELECT id, tenant_id, sync_mode, sync_interval_minutes, last_sync_at FROM store_connections WHERE status = 'connected'"
        ).fetchall()
    for s in stores:
        if s["sync_mode"] not in ("polling", "hybrid"):
            continue
        last_at = s["last_sync_at"]
        due = True
        if last_at:
            try:
                prev = datetime.fromisoformat(last_at.replace("Z", "+00:00"))
                elapsed_min = (now - prev).total_seconds() / 60.0
                due = elapsed_min >= max(1, int(s["sync_interval_minutes"] or 15))
            except ValueError:
                due = True
        if due:
            enqueue_sync_job(s["tenant_id"], s["id"], job_type="reconciliation", run_async=True)
            triggered += 1
    return triggered


def recover_interrupted_jobs() -> dict[str, int]:
    """Resume any queued/running sync jobs and queued webhook events after a server restart."""
    resumed_jobs = 0
    resumed_events = 0
    with get_db() as conn:
        jobs = conn.execute(
            "SELECT id, tenant_id, store_id, status FROM sync_jobs WHERE status IN ('queued', 'running')"
        ).fetchall()
        events = conn.execute(
            "SELECT id FROM webhook_events WHERE status = 'queued'"
        ).fetchall()
        for j in jobs:
            if j["status"] == "running":
                conn.execute("UPDATE sync_jobs SET status = 'queued' WHERE id = ?", (j["id"],))
    for j in jobs:
        _EXECUTOR.submit(_run_sync_job_sync, j["id"], j["tenant_id"], j["store_id"])
        resumed_jobs += 1
    for ev in events:
        _EXECUTOR.submit(process_webhook_event, ev["id"])
        resumed_events += 1
    return {"resumed_jobs": resumed_jobs, "resumed_events": resumed_events}
