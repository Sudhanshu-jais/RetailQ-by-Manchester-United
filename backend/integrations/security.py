"""Security primitives for RETAILIQ Live Store Integrations.

- Fernet AEAD encryption at rest for store API tokens & webhook secrets.
- PBKDF2-SHA256 password hashing for business workspace accounts.
- HMAC-SHA256 signed bearer tokens with strict tenant isolation.
- Never logs secrets or exposes store credentials to the frontend.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from dataclasses import dataclass
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken
from fastapi import Header, HTTPException, status

from backend.integrations.db import INTEGRATIONS_DIR, get_db

TOKEN_TTL_SECONDS = 7 * 24 * 3600


def _get_or_create_dev_secret(filename: str, generator) -> str:
    INTEGRATIONS_DIR.mkdir(parents=True, exist_ok=True)
    path = INTEGRATIONS_DIR / filename
    if path.exists():
        return path.read_text(encoding="utf-8").strip()
    val = generator()
    path.write_text(val, encoding="utf-8")
    return val


def _get_fernet() -> Fernet:
    env_key = os.environ.get("RETAILIQ_ENCRYPTION_KEY", "").strip()
    if env_key:
        # Allow either a valid 32-byte urlsafe base64 Fernet key or derive one deterministically from passphrase
        try:
            return Fernet(env_key.encode("utf-8"))
        except Exception:
            digest = hashlib.sha256(env_key.encode("utf-8")).digest()
            return Fernet(base64.urlsafe_b64encode(digest))
    dev_key = _get_or_create_dev_secret(".dev_encryption_key", lambda: Fernet.generate_key().decode("utf-8"))
    return Fernet(dev_key.encode("utf-8"))


def _get_auth_secret() -> bytes:
    env_secret = os.environ.get("RETAILIQ_AUTH_SECRET", "").strip()
    if env_secret:
        return env_secret.encode("utf-8")
    dev_secret = _get_or_create_dev_secret(".dev_auth_secret", lambda: secrets.token_urlsafe(48))
    return dev_secret.encode("utf-8")


def encrypt_dict(payload: dict) -> str:
    """Encrypt a credentials dictionary at rest using Fernet."""
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    return _get_fernet().encrypt(raw).decode("utf-8")


def decrypt_dict(token: str) -> dict:
    """Decrypt a credentials dictionary stored at rest."""
    if not token:
        return {}
    try:
        raw = _get_fernet().decrypt(token.encode("utf-8"))
        return json.loads(raw.decode("utf-8"))
    except (InvalidToken, json.JSONDecodeError) as exc:
        raise ValueError("Unable to decrypt stored credentials.") from exc


def encrypt_secret(secret: str) -> str:
    return _get_fernet().encrypt(secret.encode("utf-8")).decode("utf-8")


def decrypt_secret(token: str) -> str:
    if not token:
        return ""
    try:
        return _get_fernet().decrypt(token.encode("utf-8")).decode("utf-8")
    except InvalidToken as exc:
        raise ValueError("Unable to decrypt stored secret.") from exc


def redact_secret(secret: str) -> str:
    if not secret:
        return ""
    if len(secret) <= 6:
        return "***"
    return f"{secret[:3]}...{secret[-3:]}"


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
    return f"pbkdf2_sha256${base64.b64encode(salt).decode('ascii')}${base64.b64encode(dk).decode('ascii')}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algo, salt_b64, dk_b64 = stored_hash.split("$", 2)
        if algo != "pbkdf2_sha256":
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(dk_b64)
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def create_access_token(tenant_id: str, email: str, business_name: str) -> str:
    payload = {
        "tid": tenant_id,
        "email": email,
        "biz": business_name,
        "exp": int(time.time()) + TOKEN_TTL_SECONDS,
    }
    body = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8")).decode("ascii")
    sig = hmac.new(_get_auth_secret(), body.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{body}.{sig}"


def verify_access_token(token: str) -> dict:
    try:
        body, sig = token.split(".", 1)
        expected_sig = hmac.new(_get_auth_secret(), body.encode("ascii"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected_sig):
            raise ValueError("Invalid token signature.")
        padded = body + "=" * (-len(body) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            raise ValueError("Token expired.")
        return payload
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired workspace session. Please sign in again.",
        ) from exc


@dataclass(frozen=True)
class TenantContext:
    tenant_id: str
    email: str
    business_name: str


def extract_bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.strip().split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return None


def get_current_tenant(
    authorization: str | None = Header(default=None),
) -> TenantContext:
    """Strict FastAPI dependency requiring a valid authenticated tenant session."""
    token = extract_bearer_token(authorization)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Workspace sign-in required to access Store Connections.",
        )
    payload = verify_access_token(token)
    tenant_id = str(payload.get("tid", ""))
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, email, business_name FROM tenants WHERE id = ?",
            (tenant_id,),
        ).fetchone()
    if not row:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Workspace account no longer exists.",
        )
    return TenantContext(
        tenant_id=row["id"],
        email=row["email"],
        business_name=row["business_name"],
    )


def get_optional_tenant(
    authorization: str | None = Header(default=None),
) -> TenantContext | None:
    """Optional tenant dependency for shared analytical endpoints (required only when dataset=live:...)."""
    token = extract_bearer_token(authorization)
    if not token:
        return None
    return get_current_tenant(authorization=authorization)


def verify_store_ownership(tenant_id: str, store_id: str) -> dict:
    """Verify that store_id belongs to tenant_id; otherwise raise 404 (never leak existence)."""
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM store_connections WHERE id = ? AND tenant_id = ?",
            (store_id, tenant_id),
        ).fetchone()
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Store connection not found in this business workspace.",
        )
    return dict(row)
