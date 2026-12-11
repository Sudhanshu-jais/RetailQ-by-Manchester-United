# RETAILIQ Live E-Commerce Store Integration Guide

RETAILIQ supports connecting live production e-commerce stores alongside **Demo Store — NovaMart** and **UCI Online Retail II**.

## Supported Platforms (Read-Only)

1. **Shopify**
   - Uses official Shopify Admin REST API (`2024-10`) with **read-only** scopes (`read_orders`, `read_products`, `read_customers`).
   - Pagination via `Link` header cursor and automatic `429 Retry-After` rate-limit backoff.
   - Webhook verification via `X-Shopify-Hmac-Sha256` (base64 HMAC-SHA256).

2. **WooCommerce**
   - Uses official WooCommerce REST API v3 (`/wp-json/wc/v3/orders`, `/products`, `/customers`) with **Read** Consumer Key & Consumer Secret.
   - Pagination via `X-WP-TotalPages` and automatic `429` backoff.
   - Webhook verification via `X-WC-Webhook-Signature` (base64 HMAC-SHA256).

3. **Custom E-Commerce Website**
   - Exposes read-only endpoints:
     - `GET /health`
     - `GET /orders?page=1&limit=50&date_from=YYYY-MM-DD&date_to=YYYY-MM-DD`
     - `GET /products?page=1&limit=50`
     - `GET /customers?page=1&limit=50`
   - Authenticated with `Authorization: Bearer <api_key>` / `X-API-Key`.
   - Webhooks sent to `POST /api/webhooks/custom/{store_id}` signed with `X-RetailIQ-Signature: sha256=<hex_hmac>`.

## Security & Multi-Tenant Isolation

- **Encryption at rest**: All store API keys, tokens, and webhook secrets are encrypted using Fernet AEAD (`cryptography`).
- **Tenant isolation**: Every store, order, product, customer, sync job, webhook event, and ML model is scoped by `(tenant_id, store_id)`.
- **Read-only guarantee**: RETAILIQ only sends `GET` requests to external stores and never modifies merchant orders, prices, or store content.
- **Idempotency & Replay**: Webhook events are deduplicated by `(store_id, event_id)`, retried up to 3 times on transient errors, and failed events can be replayed from the Store Connections UI.

## Environment Variables (Backend / Render)

- `RETAILIQ_ENCRYPTION_KEY`: 32-byte URL-safe base64 Fernet key (or passphrase) used to encrypt store credentials at rest.
- `RETAILIQ_AUTH_SECRET`: Secret key used to sign workspace bearer tokens.
- `RETAILIQ_INTEGRATIONS_DIR`: Persistent directory for SQLite WAL DB and per-store ML artifacts (default: `data/integrations`).
- `RETAILIQ_DB_PATH`: Path to durable SQLite database file (mount a Render Persistent Disk here in production).
