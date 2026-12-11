"""Read-only platform adapters for Shopify, WooCommerce, and Custom E-Commerce APIs.

STRICT READ-ONLY POLICY:
- Only HTTP GET requests are ever sent to merchant stores.
- Never modifies or deletes orders, products, customers, or store content.
- Handles pagination, 429 rate-limit backoff, webhook HMAC verification, and
  normalization into RETAILIQ's common human-readable retail schema.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import re
import time
from contextlib import AbstractContextManager, nullcontext
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

import httpx


class AdapterError(RuntimeError):
    """Raised when a store API request fails or returns invalid data."""


class RateLimitError(AdapterError):
    """Raised when rate limits persist after bounded retries."""


@dataclass
class NormalizedPage:
    orders: list[dict[str, Any]] = field(default_factory=list)
    order_items: list[dict[str, Any]] = field(default_factory=list)
    products: list[dict[str, Any]] = field(default_factory=list)
    customers: list[dict[str, Any]] = field(default_factory=list)
    next_cursor: str | None = None
    total_pages: int | None = None


def _safe_float(val: Any, default: float = 0.0) -> float:
    try:
        if val is None or val == "":
            return default
        return float(val)
    except (TypeError, ValueError):
        return default


def _safe_int(val: Any, default: int = 0) -> int:
    try:
        if val is None or val == "":
            return default
        return int(float(val))
    except (TypeError, ValueError):
        return default


def _iso_date(val: Any) -> str:
    if not val:
        return datetime.now(timezone.utc).isoformat()
    s = str(val).strip()
    try:
        # Normalize common ISO timestamps
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.isoformat()
    except ValueError:
        return s[:19]


def _request_get_with_retry(
    client: httpx.Client,
    url: str,
    *,
    headers: dict[str, str] | None = None,
    params: dict[str, Any] | None = None,
    auth: tuple[str, str] | None = None,
    max_retries: int = 3,
) -> httpx.Response:
    """Execute a read-only GET request with bounded 429/5xx backoff."""
    delay = 0.5
    last_exc: Exception | None = None
    for attempt in range(max_retries + 1):
        try:
            resp = client.get(url, headers=headers, params=params, auth=auth, timeout=20.0)
            if resp.status_code == 429:
                retry_after = _safe_float(resp.headers.get("Retry-After"), delay)
                if attempt < max_retries:
                    time.sleep(min(retry_after, 5.0))
                    delay *= 2
                    continue
                raise RateLimitError(f"Rate limit exceeded (429) from {url}")
            if resp.status_code in (500, 502, 503, 504) and attempt < max_retries:
                time.sleep(delay)
                delay *= 2
                continue
            if resp.status_code == 401 or resp.status_code == 403:
                raise AdapterError(f"Authentication failed ({resp.status_code}). Check read-only API credentials.")
            if resp.status_code >= 400:
                raise AdapterError(f"Store API returned HTTP {resp.status_code}: {resp.text[:200]}")
            return resp
        except httpx.RequestError as exc:
            last_exc = exc
            if attempt < max_retries:
                time.sleep(delay)
                delay *= 2
                continue
            raise AdapterError(f"Network error contacting store API: {exc}") from exc
    raise AdapterError(f"Failed GET {url}: {last_exc}")


class BaseStoreAdapter:
    platform: str = "custom"

    def __init__(
        self,
        store_url: str,
        credentials: dict[str, Any],
        http_client: httpx.Client | None = None,
    ):
        self.store_url = store_url.strip().rstrip("/")
        if not self.store_url.startswith(("http://", "https://")):
            self.store_url = f"https://{self.store_url}"
        self.credentials = credentials
        self._external_client = http_client

    def _client(self) -> AbstractContextManager[httpx.Client]:
        if self._external_client is not None:
            return nullcontext(self._external_client)
        return httpx.Client()

    def test_connection(self) -> dict[str, Any]:
        raise NotImplementedError

    def fetch_orders_page(
        self,
        *,
        date_from: str | None = None,
        date_to: str | None = None,
        cursor: str | None = None,
        limit: int = 50,
    ) -> NormalizedPage:
        raise NotImplementedError

    def fetch_products_page(self, *, cursor: str | None = None, limit: int = 50) -> NormalizedPage:
        raise NotImplementedError

    def fetch_customers_page(self, *, cursor: str | None = None, limit: int = 50) -> NormalizedPage:
        raise NotImplementedError

    def verify_webhook_signature(self, raw_body: bytes, headers: dict[str, str], secret: str) -> bool:
        raise NotImplementedError

    def normalize_webhook_payload(self, topic: str, payload: dict[str, Any]) -> NormalizedPage:
        raise NotImplementedError


# ---------------------------------------------------------------------------
# 1. SHOPIFY ADAPTER (Official Admin REST API 2024-10 + Webhooks)
# ---------------------------------------------------------------------------

class ShopifyAdapter(BaseStoreAdapter):
    platform = "shopify"
    API_VERSION = "2024-10"

    def _headers(self) -> dict[str, str]:
        token = str(self.credentials.get("access_token", "")).strip()
        if not token:
            raise AdapterError("Missing Shopify Admin API access_token.")
        return {
            "X-Shopify-Access-Token": token,
            "Accept": "application/json",
        }

    def test_connection(self) -> dict[str, Any]:
        with self._client() as client:
            resp = _request_get_with_retry(
                client,
                f"{self.store_url}/admin/api/{self.API_VERSION}/shop.json",
                headers=self._headers(),
            )
            shop = resp.json().get("shop", {})
            return {
                "ok": True,
                "store_name": shop.get("name") or self.store_url,
                "currency": shop.get("currency", "INR"),
                "mode": "webhook_and_polling",
            }

    @staticmethod
    def _parse_next_link(link_header: str | None) -> str | None:
        if not link_header:
            return None
        for part in link_header.split(","):
            if 'rel="next"' in part:
                m = re.search(r"<([^>]+)>", part)
                if m:
                    return m.group(1)
        return None

    def _normalize_order(self, raw: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        oid = str(raw.get("id", ""))
        order_number = str(raw.get("name") or raw.get("order_number") or oid)
        cancelled_at = raw.get("cancelled_at")
        fin_status = str(raw.get("financial_status") or "paid").lower()

        refunded_total = 0.0
        for ref in raw.get("refunds") or []:
            for tx in ref.get("transactions") or []:
                if str(tx.get("kind", "")).lower() == "refund" and str(tx.get("status", "success")).lower() == "success":
                    refunded_total += _safe_float(tx.get("amount"))
            if not ref.get("transactions"):
                for rli in ref.get("refund_line_items") or []:
                    refunded_total += _safe_float(rli.get("subtotal"))

        line_items_out: list[dict[str, Any]] = []
        calc_gross = 0.0
        for idx, li in enumerate(raw.get("line_items") or []):
            qty = max(0, _safe_int(li.get("quantity"), 1))
            price = _safe_float(li.get("price"))
            line_total = round(qty * price, 2)
            calc_gross += line_total
            prod_id = str(li.get("product_id") or li.get("sku") or li.get("id") or f"item-{idx}")
            line_items_out.append(
                {
                    "source_line_id": str(li.get("id") or f"{oid}-{idx}"),
                    "source_order_id": oid,
                    "source_product_id": prod_id,
                    "product_name": str(li.get("title") or li.get("name") or "Product"),
                    "quantity": qty,
                    "unit_price": price,
                    "line_total": line_total,
                }
            )

        gross = _safe_float(raw.get("total_line_items_price"), calc_gross) or calc_gross
        discount = _safe_float(raw.get("total_discounts"))

        if cancelled_at or fin_status in ("voided", "refunded"):
            order_status = "Cancelled" if cancelled_at else "Refunded"
            net_amount = 0.0
            if fin_status == "refunded" and refunded_total == 0.0:
                refunded_total = max(0.0, gross - discount)
        elif fin_status == "partially_refunded" or refunded_total > 0:
            order_status = "Partially Refunded"
            net_amount = max(0.0, round(gross - discount - refunded_total, 2))
        elif fin_status in ("pending", "authorized"):
            order_status = "Pending"
            net_amount = max(0.0, round(gross - discount, 2))
        else:
            order_status = "Completed"
            net_amount = max(0.0, round(gross - discount, 2))

        cust = raw.get("customer") or {}
        cust_id = str(cust.get("id")) if cust.get("id") is not None else None
        gateways = raw.get("payment_gateway_names") or []
        payment_method = str(gateways[0]) if gateways else "Online"

        order = {
            "source_order_id": oid,
            "order_number": order_number,
            "source_customer_id": cust_id,
            "order_date": _iso_date(raw.get("created_at")),
            "order_status": order_status,
            "payment_status": fin_status,
            "payment_method": payment_method,
            "currency": str(raw.get("currency") or "INR"),
            "gross_amount": round(gross, 2),
            "discount_amount": round(discount, 2),
            "refunded_amount": round(refunded_total, 2),
            "net_amount": round(net_amount, 2),
        }
        return order, line_items_out

    def fetch_orders_page(
        self,
        *,
        date_from: str | None = None,
        date_to: str | None = None,
        cursor: str | None = None,
        limit: int = 50,
    ) -> NormalizedPage:
        url = cursor if cursor and cursor.startswith("http") else f"{self.store_url}/admin/api/{self.API_VERSION}/orders.json"
        params = None if (cursor and cursor.startswith("http")) else {
            "status": "any",
            "limit": min(limit, 250),
            **({"created_at_min": f"{date_from}T00:00:00Z"} if date_from else {}),
            **({"created_at_max": f"{date_to}T23:59:59Z"} if date_to else {}),
        }
        with self._client() as client:
            resp = _request_get_with_retry(client, url, headers=self._headers(), params=params)
            data = resp.json()
            orders_out, items_out = [], []
            for raw in data.get("orders") or []:
                o, li = self._normalize_order(raw)
                orders_out.append(o)
                items_out.extend(li)
            next_link = self._parse_next_link(resp.headers.get("Link"))
            return NormalizedPage(orders=orders_out, order_items=items_out, next_cursor=next_link)

    def fetch_products_page(self, *, cursor: str | None = None, limit: int = 50) -> NormalizedPage:
        url = cursor if cursor and cursor.startswith("http") else f"{self.store_url}/admin/api/{self.API_VERSION}/products.json"
        params = None if (cursor and cursor.startswith("http")) else {"limit": min(limit, 250)}
        with self._client() as client:
            resp = _request_get_with_retry(client, url, headers=self._headers(), params=params)
            prods = []
            for raw in resp.json().get("products") or []:
                variants = raw.get("variants") or [{}]
                first_v = variants[0] if variants else {}
                prods.append(
                    {
                        "source_product_id": str(raw.get("id", "")),
                        "sku": str(first_v.get("sku") or raw.get("id") or ""),
                        "product_name": str(raw.get("title") or "Product"),
                        "category": str(raw.get("product_type") or "General"),
                        "unit_price": _safe_float(first_v.get("price")),
                    }
                )
            return NormalizedPage(products=prods, next_cursor=self._parse_next_link(resp.headers.get("Link")))

    def fetch_customers_page(self, *, cursor: str | None = None, limit: int = 50) -> NormalizedPage:
        url = cursor if cursor and cursor.startswith("http") else f"{self.store_url}/admin/api/{self.API_VERSION}/customers.json"
        params = None if (cursor and cursor.startswith("http")) else {"limit": min(limit, 250)}
        with self._client() as client:
            resp = _request_get_with_retry(client, url, headers=self._headers(), params=params)
            custs = []
            for raw in resp.json().get("customers") or []:
                addr = raw.get("default_address") or {}
                name = f"{raw.get('first_name', '')} {raw.get('last_name', '')}".strip() or f"Customer #{raw.get('id')}"
                custs.append(
                    {
                        "source_customer_id": str(raw.get("id", "")),
                        "customer_name": name,
                        "city": str(addr.get("city") or "Unknown"),
                        "country": str(addr.get("country") or "Unknown"),
                        "registration_date": _iso_date(raw.get("created_at")),
                    }
                )
            return NormalizedPage(customers=custs, next_cursor=self._parse_next_link(resp.headers.get("Link")))

    def verify_webhook_signature(self, raw_body: bytes, headers: dict[str, str], secret: str) -> bool:
        sig = headers.get("x-shopify-hmac-sha256") or headers.get("X-Shopify-Hmac-Sha256") or ""
        if not sig or not secret:
            return False
        digest = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).digest()
        expected = base64.b64encode(digest).decode("ascii")
        return hmac.compare_digest(sig.strip(), expected)

    def normalize_webhook_payload(self, topic: str, payload: dict[str, Any]) -> NormalizedPage:
        t = topic.lower()
        if "order" in t or "refund" in t:
            o, li = self._normalize_order(payload)
            return NormalizedPage(orders=[o], order_items=li)
        if "product" in t:
            variants = payload.get("variants") or [{}]
            first_v = variants[0] if variants else {}
            return NormalizedPage(
                products=[
                    {
                        "source_product_id": str(payload.get("id", "")),
                        "sku": str(first_v.get("sku") or payload.get("id") or ""),
                        "product_name": str(payload.get("title") or "Product"),
                        "category": str(payload.get("product_type") or "General"),
                        "unit_price": _safe_float(first_v.get("price")),
                    }
                ]
            )
        if "customer" in t:
            addr = payload.get("default_address") or {}
            name = f"{payload.get('first_name', '')} {payload.get('last_name', '')}".strip() or f"Customer #{payload.get('id')}"
            return NormalizedPage(
                customers=[
                    {
                        "source_customer_id": str(payload.get("id", "")),
                        "customer_name": name,
                        "city": str(addr.get("city") or "Unknown"),
                        "country": str(addr.get("country") or "Unknown"),
                        "registration_date": _iso_date(payload.get("created_at")),
                    }
                ]
            )
        return NormalizedPage()


# ---------------------------------------------------------------------------
# 2. WOOCOMMERCE ADAPTER (REST API v3 + Webhooks)
# ---------------------------------------------------------------------------

class WooCommerceAdapter(BaseStoreAdapter):
    platform = "woocommerce"

    def _auth(self) -> tuple[str, str]:
        ck = str(self.credentials.get("consumer_key", "")).strip()
        cs = str(self.credentials.get("consumer_secret", "")).strip()
        if not ck or not cs:
            raise AdapterError("Missing WooCommerce consumer_key or consumer_secret.")
        return (ck, cs)

    def test_connection(self) -> dict[str, Any]:
        with self._client() as client:
            resp = _request_get_with_retry(
                client,
                f"{self.store_url}/wp-json/wc/v3/system_status",
                auth=self._auth(),
            )
            env = resp.json().get("environment", {})
            return {
                "ok": True,
                "store_name": self.store_url,
                "currency": resp.json().get("settings", {}).get("currency", "INR"),
                "wc_version": env.get("version"),
                "mode": "webhook_and_polling",
            }

    def _normalize_order(self, raw: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        oid = str(raw.get("id", ""))
        order_number = str(raw.get("number") or oid)
        wc_status = str(raw.get("status") or "completed").lower()

        refunded_total = 0.0
        for ref in raw.get("refunds") or []:
            refunded_total += abs(_safe_float(ref.get("total")))

        items_out: list[dict[str, Any]] = []
        calc_gross = 0.0
        for idx, li in enumerate(raw.get("line_items") or []):
            qty = max(0, _safe_int(li.get("quantity"), 1))
            subtotal = _safe_float(li.get("subtotal"))
            unit_price = round(subtotal / qty, 2) if qty > 0 and subtotal > 0 else _safe_float(li.get("price"))
            line_total = round(qty * unit_price, 2)
            calc_gross += line_total
            items_out.append(
                {
                    "source_line_id": str(li.get("id") or f"{oid}-{idx}"),
                    "source_order_id": oid,
                    "source_product_id": str(li.get("product_id") or li.get("sku") or f"item-{idx}"),
                    "product_name": str(li.get("name") or "Product"),
                    "quantity": qty,
                    "unit_price": unit_price,
                    "line_total": line_total,
                }
            )

        discount = _safe_float(raw.get("discount_total"))
        total_reported = _safe_float(raw.get("total"))
        gross = calc_gross if calc_gross > 0 else round(total_reported + discount, 2)

        if wc_status in ("cancelled", "failed", "trash"):
            order_status = "Cancelled"
            net_amount = 0.0
        elif wc_status == "refunded":
            order_status = "Refunded"
            net_amount = 0.0
            if refunded_total == 0.0:
                refunded_total = max(0.0, gross - discount)
        elif refunded_total > 0:
            order_status = "Partially Refunded"
            net_amount = max(0.0, round(gross - discount - refunded_total, 2))
        elif wc_status in ("pending", "on-hold"):
            order_status = "Pending"
            net_amount = max(0.0, round(gross - discount, 2))
        else:
            order_status = "Completed"
            net_amount = max(0.0, round(gross - discount, 2))

        cid = raw.get("customer_id")
        source_cust = str(cid) if cid and int(cid) > 0 else None
        order = {
            "source_order_id": oid,
            "order_number": f"#{order_number}",
            "source_customer_id": source_cust,
            "order_date": _iso_date(raw.get("date_created_gmt") or raw.get("date_created")),
            "order_status": order_status,
            "payment_status": "paid" if raw.get("date_paid") else wc_status,
            "payment_method": str(raw.get("payment_method_title") or raw.get("payment_method") or "Online"),
            "currency": str(raw.get("currency") or "INR"),
            "gross_amount": round(gross, 2),
            "discount_amount": round(discount, 2),
            "refunded_amount": round(refunded_total, 2),
            "net_amount": round(net_amount, 2),
        }
        return order, items_out

    def fetch_orders_page(
        self,
        *,
        date_from: str | None = None,
        date_to: str | None = None,
        cursor: str | None = None,
        limit: int = 50,
    ) -> NormalizedPage:
        page = int(cursor) if cursor and str(cursor).isdigit() else 1
        params: dict[str, Any] = {"page": page, "per_page": min(limit, 100)}
        if date_from:
            params["after"] = f"{date_from}T00:00:00"
        if date_to:
            params["before"] = f"{date_to}T23:59:59"
        with self._client() as client:
            resp = _request_get_with_retry(
                client, f"{self.store_url}/wp-json/wc/v3/orders", auth=self._auth(), params=params
            )
            total_pages = _safe_int(resp.headers.get("X-WP-TotalPages"), 1)
            orders_out, items_out = [], []
            for raw in resp.json() or []:
                o, li = self._normalize_order(raw)
                orders_out.append(o)
                items_out.extend(li)
            next_cursor = str(page + 1) if page < total_pages else None
            return NormalizedPage(
                orders=orders_out, order_items=items_out, next_cursor=next_cursor, total_pages=total_pages
            )

    def fetch_products_page(self, *, cursor: str | None = None, limit: int = 50) -> NormalizedPage:
        page = int(cursor) if cursor and str(cursor).isdigit() else 1
        with self._client() as client:
            resp = _request_get_with_retry(
                client,
                f"{self.store_url}/wp-json/wc/v3/products",
                auth=self._auth(),
                params={"page": page, "per_page": min(limit, 100)},
            )
            total_pages = _safe_int(resp.headers.get("X-WP-TotalPages"), 1)
            prods = []
            for raw in resp.json() or []:
                cats = raw.get("categories") or []
                prods.append(
                    {
                        "source_product_id": str(raw.get("id", "")),
                        "sku": str(raw.get("sku") or raw.get("id") or ""),
                        "product_name": str(raw.get("name") or "Product"),
                        "category": str(cats[0].get("name")) if cats else "Uncategorized",
                        "unit_price": _safe_float(raw.get("price") or raw.get("regular_price")),
                    }
                )
            next_cursor = str(page + 1) if page < total_pages else None
            return NormalizedPage(products=prods, next_cursor=next_cursor, total_pages=total_pages)

    def fetch_customers_page(self, *, cursor: str | None = None, limit: int = 50) -> NormalizedPage:
        page = int(cursor) if cursor and str(cursor).isdigit() else 1
        with self._client() as client:
            resp = _request_get_with_retry(
                client,
                f"{self.store_url}/wp-json/wc/v3/customers",
                auth=self._auth(),
                params={"page": page, "per_page": min(limit, 100)},
            )
            total_pages = _safe_int(resp.headers.get("X-WP-TotalPages"), 1)
            custs = []
            for raw in resp.json() or []:
                billing = raw.get("billing") or {}
                name = f"{raw.get('first_name', '')} {raw.get('last_name', '')}".strip() or f"Customer #{raw.get('id')}"
                custs.append(
                    {
                        "source_customer_id": str(raw.get("id", "")),
                        "customer_name": name,
                        "city": str(billing.get("city") or "Unknown"),
                        "country": str(billing.get("country") or "Unknown"),
                        "registration_date": _iso_date(raw.get("date_created")),
                    }
                )
            next_cursor = str(page + 1) if page < total_pages else None
            return NormalizedPage(customers=custs, next_cursor=next_cursor, total_pages=total_pages)

    def verify_webhook_signature(self, raw_body: bytes, headers: dict[str, str], secret: str) -> bool:
        sig = headers.get("x-wc-webhook-signature") or headers.get("X-WC-Webhook-Signature") or ""
        if not sig or not secret:
            return False
        digest = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).digest()
        expected = base64.b64encode(digest).decode("ascii")
        return hmac.compare_digest(sig.strip(), expected)

    def normalize_webhook_payload(self, topic: str, payload: dict[str, Any]) -> NormalizedPage:
        t = topic.lower()
        if "order" in t:
            o, li = self._normalize_order(payload)
            return NormalizedPage(orders=[o], order_items=li)
        if "product" in t:
            cats = payload.get("categories") or []
            return NormalizedPage(
                products=[
                    {
                        "source_product_id": str(payload.get("id", "")),
                        "sku": str(payload.get("sku") or payload.get("id") or ""),
                        "product_name": str(payload.get("name") or "Product"),
                        "category": str(cats[0].get("name")) if cats else "Uncategorized",
                        "unit_price": _safe_float(payload.get("price") or payload.get("regular_price")),
                    }
                ]
            )
        if "customer" in t:
            billing = payload.get("billing") or {}
            name = f"{payload.get('first_name', '')} {payload.get('last_name', '')}".strip() or f"Customer #{payload.get('id')}"
            return NormalizedPage(
                customers=[
                    {
                        "source_customer_id": str(payload.get("id", "")),
                        "customer_name": name,
                        "city": str(billing.get("city") or "Unknown"),
                        "country": str(billing.get("country") or "Unknown"),
                        "registration_date": _iso_date(payload.get("date_created")),
                    }
                ]
            )
        return NormalizedPage()


# ---------------------------------------------------------------------------
# 3. CUSTOM E-COMMERCE REST + WEBHOOK ADAPTER
# ---------------------------------------------------------------------------

class CustomRestAdapter(BaseStoreAdapter):
    platform = "custom"

    def _headers(self) -> dict[str, str]:
        api_key = str(self.credentials.get("api_key", "")).strip()
        if not api_key:
            raise AdapterError("Missing Custom Store read-only api_key.")
        return {
            "Authorization": f"Bearer {api_key}",
            "X-API-Key": api_key,
            "Accept": "application/json",
        }

    def test_connection(self) -> dict[str, Any]:
        with self._client() as client:
            resp = _request_get_with_retry(
                client,
                f"{self.store_url}/health",
                headers=self._headers(),
            )
            data = resp.json() if resp.content else {}
            return {
                "ok": True,
                "store_name": data.get("store_name") or self.store_url,
                "currency": data.get("currency", "INR"),
                "mode": "webhook_and_polling",
            }

    def _normalize_order(self, raw: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        oid = str(raw.get("order_id") or raw.get("id") or "")
        order_number = str(raw.get("order_number") or oid)
        status_raw = str(raw.get("status") or raw.get("order_status") or "completed").strip().lower()

        items_out: list[dict[str, Any]] = []
        calc_gross = 0.0
        for idx, li in enumerate(raw.get("items") or raw.get("line_items") or []):
            qty = max(0, _safe_int(li.get("quantity"), 1))
            price = _safe_float(li.get("unit_price") or li.get("price"))
            line_total = round(qty * price, 2)
            calc_gross += line_total
            items_out.append(
                {
                    "source_line_id": str(li.get("line_id") or li.get("id") or f"{oid}-{idx}"),
                    "source_order_id": oid,
                    "source_product_id": str(li.get("product_id") or li.get("sku") or f"item-{idx}"),
                    "product_name": str(li.get("product_name") or li.get("name") or "Product"),
                    "quantity": qty,
                    "unit_price": price,
                    "line_total": line_total,
                }
            )

        gross = _safe_float(raw.get("gross_amount"), calc_gross) or calc_gross
        discount = _safe_float(raw.get("discount_amount"))
        refunded = _safe_float(raw.get("refunded_amount"))

        if status_raw in ("cancelled", "canceled", "void"):
            order_status = "Cancelled"
            net_amount = 0.0
        elif status_raw == "refunded":
            order_status = "Refunded"
            net_amount = 0.0
            if refunded == 0.0:
                refunded = max(0.0, gross - discount)
        elif status_raw in ("partially_refunded", "partial_refund") or refunded > 0:
            order_status = "Partially Refunded"
            net_amount = max(0.0, round(gross - discount - refunded, 2))
        elif status_raw in ("pending", "unpaid"):
            order_status = "Pending"
            net_amount = max(0.0, round(gross - discount, 2))
        else:
            order_status = "Completed"
            net_amount = max(0.0, round(gross - discount, 2))

        order = {
            "source_order_id": oid,
            "order_number": order_number,
            "source_customer_id": str(raw["customer_id"]) if raw.get("customer_id") is not None else None,
            "order_date": _iso_date(raw.get("order_date") or raw.get("created_at")),
            "order_status": order_status,
            "payment_status": str(raw.get("payment_status") or ("paid" if order_status == "Completed" else status_raw)),
            "payment_method": str(raw.get("payment_method") or "Online"),
            "currency": str(raw.get("currency") or "INR"),
            "gross_amount": round(gross, 2),
            "discount_amount": round(discount, 2),
            "refunded_amount": round(refunded, 2),
            "net_amount": round(net_amount, 2),
        }
        return order, items_out

    def fetch_orders_page(
        self,
        *,
        date_from: str | None = None,
        date_to: str | None = None,
        cursor: str | None = None,
        limit: int = 50,
    ) -> NormalizedPage:
        page = int(cursor) if cursor and str(cursor).isdigit() else 1
        params: dict[str, Any] = {"page": page, "limit": limit}
        if date_from:
            params["date_from"] = date_from
        if date_to:
            params["date_to"] = date_to
        with self._client() as client:
            resp = _request_get_with_retry(client, f"{self.store_url}/orders", headers=self._headers(), params=params)
            body = resp.json()
            rows = body.get("orders") if isinstance(body, dict) else body
            orders_out, items_out = [], []
            for raw in rows or []:
                o, li = self._normalize_order(raw)
                orders_out.append(o)
                items_out.extend(li)
            next_cursor = None
            if isinstance(body, dict) and body.get("has_more"):
                next_cursor = str(body.get("next_page") or (page + 1))
            return NormalizedPage(
                orders=orders_out,
                order_items=items_out,
                next_cursor=next_cursor,
                total_pages=body.get("total_pages") if isinstance(body, dict) else None,
            )

    def fetch_products_page(self, *, cursor: str | None = None, limit: int = 50) -> NormalizedPage:
        page = int(cursor) if cursor and str(cursor).isdigit() else 1
        with self._client() as client:
            resp = _request_get_with_retry(
                client, f"{self.store_url}/products", headers=self._headers(), params={"page": page, "limit": limit}
            )
            body = resp.json()
            rows = body.get("products") if isinstance(body, dict) else body
            prods = [
                {
                    "source_product_id": str(raw.get("product_id") or raw.get("id") or ""),
                    "sku": str(raw.get("sku") or raw.get("product_id") or raw.get("id") or ""),
                    "product_name": str(raw.get("product_name") or raw.get("name") or "Product"),
                    "category": str(raw.get("category") or "General"),
                    "unit_price": _safe_float(raw.get("unit_price") or raw.get("price")),
                }
                for raw in (rows or [])
            ]
            next_cursor = str(body.get("next_page") or (page + 1)) if isinstance(body, dict) and body.get("has_more") else None
            return NormalizedPage(products=prods, next_cursor=next_cursor)

    def fetch_customers_page(self, *, cursor: str | None = None, limit: int = 50) -> NormalizedPage:
        page = int(cursor) if cursor and str(cursor).isdigit() else 1
        with self._client() as client:
            resp = _request_get_with_retry(
                client, f"{self.store_url}/customers", headers=self._headers(), params={"page": page, "limit": limit}
            )
            body = resp.json()
            rows = body.get("customers") if isinstance(body, dict) else body
            custs = [
                {
                    "source_customer_id": str(raw.get("customer_id") or raw.get("id") or ""),
                    "customer_name": str(raw.get("name") or raw.get("customer_name") or "Customer"),
                    "city": str(raw.get("city") or "Unknown"),
                    "country": str(raw.get("country") or "Unknown"),
                    "registration_date": _iso_date(raw.get("registration_date") or raw.get("created_at")),
                }
                for raw in (rows or [])
            ]
            next_cursor = str(body.get("next_page") or (page + 1)) if isinstance(body, dict) and body.get("has_more") else None
            return NormalizedPage(customers=custs, next_cursor=next_cursor)

    def verify_webhook_signature(self, raw_body: bytes, headers: dict[str, str], secret: str) -> bool:
        sig = headers.get("x-retailiq-signature") or headers.get("X-RetailIQ-Signature") or ""
        if not sig or not secret:
            return False
        sig_clean = sig.strip().removeprefix("sha256=")
        expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
        return hmac.compare_digest(sig_clean, expected)

    def normalize_webhook_payload(self, topic: str, payload: dict[str, Any]) -> NormalizedPage:
        t = topic.lower()
        if "order" in t or "refund" in t:
            o, li = self._normalize_order(payload)
            return NormalizedPage(orders=[o], order_items=li)
        if "product" in t:
            return NormalizedPage(
                products=[
                    {
                        "source_product_id": str(payload.get("product_id") or payload.get("id") or ""),
                        "sku": str(payload.get("sku") or payload.get("product_id") or payload.get("id") or ""),
                        "product_name": str(payload.get("product_name") or payload.get("name") or "Product"),
                        "category": str(payload.get("category") or "General"),
                        "unit_price": _safe_float(payload.get("unit_price") or payload.get("price")),
                    }
                ]
            )
        if "customer" in t:
            return NormalizedPage(
                customers=[
                    {
                        "source_customer_id": str(payload.get("customer_id") or payload.get("id") or ""),
                        "customer_name": str(payload.get("name") or payload.get("customer_name") or "Customer"),
                        "city": str(payload.get("city") or "Unknown"),
                        "country": str(payload.get("country") or "Unknown"),
                        "registration_date": _iso_date(payload.get("registration_date") or payload.get("created_at")),
                    }
                ]
            )
        return NormalizedPage()


def get_adapter(
    platform: str,
    store_url: str,
    credentials: dict[str, Any],
    http_client: httpx.Client | None = None,
) -> BaseStoreAdapter:
    p = platform.lower().strip()
    if p == "shopify":
        return ShopifyAdapter(store_url, credentials, http_client=http_client)
    if p == "woocommerce":
        return WooCommerceAdapter(store_url, credentials, http_client=http_client)
    if p == "custom":
        return CustomRestAdapter(store_url, credentials, http_client=http_client)
    raise AdapterError(f"Unsupported platform '{platform}'. Supported: shopify, woocommerce, custom.")
