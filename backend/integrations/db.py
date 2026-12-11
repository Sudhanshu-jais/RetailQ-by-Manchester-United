"""Durable database persistence and versioned schema migrations for RETAILIQ Live Store Integrations.

Supports:
- Supabase / PostgreSQL via DATABASE_URL or SUPABASE_DB_URL (recommended for Render + Vercel).
- SQLite (WAL mode) fallback via RETAILIQ_DB_PATH for local development and automated tests.
"""

from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

import pandas as pd

from backend.config import DATA_DIR

INTEGRATIONS_DIR = Path(os.environ.get("RETAILIQ_INTEGRATIONS_DIR", str(DATA_DIR / "integrations")))
DEFAULT_DB_PATH = INTEGRATIONS_DIR / "retailiq_live.db"

MIGRATIONS: list[tuple[int, str, str]] = [
    (
        1,
        "initial_multi_tenant_live_store_schema",
        """
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            applied_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS tenants (
            id TEXT PRIMARY KEY,
            business_name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS store_connections (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            store_name TEXT NOT NULL,
            platform TEXT NOT NULL CHECK (platform IN ('shopify', 'woocommerce', 'custom')),
            store_url TEXT NOT NULL,
            credentials_encrypted TEXT NOT NULL,
            webhook_secret_encrypted TEXT NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('connected', 'syncing', 'error', 'disconnected')),
            sync_mode TEXT NOT NULL CHECK (sync_mode IN ('webhook', 'polling', 'hybrid')),
            sync_interval_minutes INTEGER NOT NULL DEFAULT 15,
            last_sync_at TEXT,
            last_sync_status TEXT,
            last_error TEXT,
            cursor_json TEXT NOT NULL DEFAULT '{}',
            imported_orders_count INTEGER NOT NULL DEFAULT 0,
            imported_products_count INTEGER NOT NULL DEFAULT 0,
            imported_customers_count INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_store_connections_tenant ON store_connections(tenant_id);

        CREATE TABLE IF NOT EXISTS sync_jobs (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            store_id TEXT NOT NULL,
            job_type TEXT NOT NULL CHECK (job_type IN ('historical_import', 'incremental_sync', 'reconciliation')),
            status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'interrupted')),
            date_from TEXT,
            date_to TEXT,
            total_pages INTEGER NOT NULL DEFAULT 0,
            processed_pages INTEGER NOT NULL DEFAULT 0,
            records_imported INTEGER NOT NULL DEFAULT 0,
            error_message TEXT,
            started_at TEXT,
            completed_at TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
            FOREIGN KEY (store_id) REFERENCES store_connections(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_sync_jobs_store ON sync_jobs(tenant_id, store_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS webhook_events (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            store_id TEXT NOT NULL,
            platform TEXT NOT NULL,
            event_id TEXT NOT NULL,
            topic TEXT NOT NULL,
            signature_valid INTEGER NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('queued', 'processed', 'failed', 'duplicate')),
            attempts INTEGER NOT NULL DEFAULT 0,
            payload_json TEXT NOT NULL,
            error_message TEXT,
            received_at TEXT NOT NULL,
            processed_at TEXT,
            UNIQUE (store_id, event_id),
            FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
            FOREIGN KEY (store_id) REFERENCES store_connections(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_webhook_events_store ON webhook_events(tenant_id, store_id, received_at DESC);

        CREATE TABLE IF NOT EXISTS live_customers (
            tenant_id TEXT NOT NULL,
            store_id TEXT NOT NULL,
            source_customer_id TEXT NOT NULL,
            customer_name TEXT NOT NULL,
            city TEXT NOT NULL DEFAULT 'Unknown',
            country TEXT NOT NULL DEFAULT 'Unknown',
            registration_date TEXT,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (tenant_id, store_id, source_customer_id),
            FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
            FOREIGN KEY (store_id) REFERENCES store_connections(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS live_products (
            tenant_id TEXT NOT NULL,
            store_id TEXT NOT NULL,
            source_product_id TEXT NOT NULL,
            sku TEXT NOT NULL,
            product_name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'Uncategorized',
            unit_price REAL NOT NULL DEFAULT 0.0,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (tenant_id, store_id, source_product_id),
            FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
            FOREIGN KEY (store_id) REFERENCES store_connections(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS live_orders (
            tenant_id TEXT NOT NULL,
            store_id TEXT NOT NULL,
            source_order_id TEXT NOT NULL,
            order_number TEXT NOT NULL,
            source_customer_id TEXT,
            order_date TEXT NOT NULL,
            order_status TEXT NOT NULL,
            payment_status TEXT NOT NULL DEFAULT 'paid',
            payment_method TEXT NOT NULL DEFAULT 'Online',
            currency TEXT NOT NULL DEFAULT 'INR',
            gross_amount REAL NOT NULL DEFAULT 0.0,
            discount_amount REAL NOT NULL DEFAULT 0.0,
            refunded_amount REAL NOT NULL DEFAULT 0.0,
            net_amount REAL NOT NULL DEFAULT 0.0,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (tenant_id, store_id, source_order_id),
            FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
            FOREIGN KEY (store_id) REFERENCES store_connections(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_live_orders_date ON live_orders(tenant_id, store_id, order_date);

        CREATE TABLE IF NOT EXISTS live_order_items (
            tenant_id TEXT NOT NULL,
            store_id TEXT NOT NULL,
            source_line_id TEXT NOT NULL,
            source_order_id TEXT NOT NULL,
            source_product_id TEXT NOT NULL,
            product_name TEXT NOT NULL,
            quantity INTEGER NOT NULL,
            unit_price REAL NOT NULL,
            line_total REAL NOT NULL,
            PRIMARY KEY (tenant_id, store_id, source_order_id, source_line_id),
            FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
            FOREIGN KEY (store_id) REFERENCES store_connections(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_live_order_items_order ON live_order_items(tenant_id, store_id, source_order_id);

        CREATE TABLE IF NOT EXISTS store_ml_models (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            store_id TEXT NOT NULL,
            model_version INTEGER NOT NULL,
            trained_at TEXT NOT NULL,
            training_orders_count INTEGER NOT NULL,
            metrics_json TEXT NOT NULL,
            artifact_path TEXT NOT NULL,
            FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
            FOREIGN KEY (store_id) REFERENCES store_connections(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_store_ml_models_store ON store_ml_models(tenant_id, store_id, model_version DESC);
        """,
    ),
]


def get_database_url() -> str | None:
    """Return Supabase/PostgreSQL connection string if configured."""
    raw = (os.environ.get("DATABASE_URL") or os.environ.get("SUPABASE_DB_URL") or "").strip()
    if not raw:
        return None
    if raw.startswith("postgres://"):
        raw = "postgresql://" + raw[len("postgres://") :]
    if "sslmode=" not in raw and "localhost" not in raw and "127.0.0.1" not in raw:
        sep = "&" if "?" in raw else "?"
        raw = f"{raw}{sep}sslmode=require"
    return raw


def is_postgres() -> bool:
    return get_database_url() is not None


def get_db_path() -> Path:
    path = Path(os.environ.get("RETAILIQ_DB_PATH", str(DEFAULT_DB_PATH)))
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def utcnow_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class _PgConnWrapper:
    """Adapter around psycopg.Connection so '?' placeholders & dict rows match sqlite3."""

    def __init__(self, conn: Any):
        self._conn = conn

    @staticmethod
    def _translate_sql(sql: str) -> str:
        # Convert '?' positional placeholders to psycopg '%s'
        return sql.replace("?", "%s")

    def execute(self, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> Any:
        return self._conn.execute(self._translate_sql(sql), params)

    def executescript(self, sql_script: str) -> None:
        for stmt in sql_script.split(";"):
            cleaned = stmt.strip()
            if cleaned:
                self._conn.execute(cleaned)

    def commit(self) -> None:
        self._conn.commit()

    def rollback(self) -> None:
        self._conn.rollback()

    def close(self) -> None:
        self._conn.close()


def _connect_postgres(db_url: str) -> _PgConnWrapper:
    import psycopg
    from psycopg.rows import dict_row

    conn = psycopg.connect(db_url, row_factory=dict_row, connect_timeout=15)
    return _PgConnWrapper(conn)


def init_db() -> str:
    """Initialize PostgreSQL (Supabase) or SQLite DB and apply versioned migrations."""
    db_url = get_database_url()
    if db_url:
        conn = _connect_postgres(db_url)
        try:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS schema_migrations (
                    version INTEGER PRIMARY KEY,
                    name TEXT NOT NULL,
                    applied_at TEXT NOT NULL
                )
                """
            )
            conn.commit()
            applied = {
                row["version"]
                for row in conn.execute("SELECT version FROM schema_migrations").fetchall()
            }
            for version, name, sql_script in MIGRATIONS:
                if version not in applied:
                    conn.executescript(sql_script)
                    conn.execute(
                        "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
                        (version, name, utcnow_iso()),
                    )
                    conn.commit()
        finally:
            conn.close()
        return "postgresql"

    db_path = get_db_path()
    conn = sqlite3.connect(str(db_path), timeout=30.0)
    try:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                applied_at TEXT NOT NULL
            );
            """
        )
        applied = {
            row[0]
            for row in conn.execute("SELECT version FROM schema_migrations").fetchall()
        }
        for version, name, sql_script in MIGRATIONS:
            if version not in applied:
                conn.executescript(sql_script)
                conn.execute(
                    "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
                    (version, name, utcnow_iso()),
                )
                conn.commit()
    finally:
        conn.close()
    return str(db_path)


@contextmanager
def get_db() -> Iterator[Any]:
    """Yield a database connection (Supabase Postgres if DATABASE_URL is set, else SQLite)."""
    db_url = get_database_url()
    if db_url:
        conn = _connect_postgres(db_url)
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()
        return

    db_path = get_db_path()
    conn = sqlite3.connect(str(db_path), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def query_dataframe(conn: Any, sql: str, params: tuple[Any, ...] = ()) -> pd.DataFrame:
    """Execute a SELECT query on either SQLite or Postgres and return a pandas DataFrame."""
    cur = conn.execute(sql, params)
    rows = cur.fetchall()
    if not rows:
        cols = [d[0] for d in (cur.description or [])]
        return pd.DataFrame(columns=cols)
    if isinstance(rows[0], dict):
        return pd.DataFrame(rows)
    cols = [d[0] for d in cur.description]
    return pd.DataFrame([dict(zip(cols, r)) for r in rows])
