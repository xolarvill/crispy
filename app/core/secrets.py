"""Local file-backed secret store for user-provided media API keys.

Raw secrets are kept exclusively in a gitignored JSON file (default:
``.crispy-secrets.json``, overrideable via ``CRISPY_SECRETS_FILE``) with
``0600`` permissions and are never written to SQLite or returned in plaintext
by API responses. Environment variables prefixed with ``CRISPY_API_KEY_`` remain
supported as first-class alternatives.
"""
from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from typing import Literal

API_KEY_ENV_PREFIX = "CRISPY_API_KEY_"
DEFAULT_SECRETS_FILENAME = ".crispy-secrets.json"


def secrets_file_path() -> Path:
    configured = (os.environ.get("CRISPY_SECRETS_FILE") or "").strip()
    return Path(configured).expanduser() if configured else Path(DEFAULT_SECRETS_FILENAME)


def mask_secret(value: str | None) -> str | None:
    raw = (value or "").strip()
    if not raw:
        return None
    if len(raw) <= 8:
        return "••••"
    return f"{raw[:4]}…{raw[-4:]}"


def _read_store() -> dict[str, str]:
    path = secrets_file_path()
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(data, dict):
        return {}
    return {
        str(k): str(v)
        for k, v in data.items()
        if isinstance(k, str) and isinstance(v, str) and v.strip()
    }


def _write_store(data: dict[str, str]) -> None:
    path = secrets_file_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".secrets-", suffix=".tmp", dir=str(path.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, indent=2, sort_keys=True)
        os.chmod(tmp_path, 0o600)
        os.replace(tmp_path, path)
        os.chmod(path, 0o600)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise


def set_secret(key_id: str, value: str) -> str:
    clean_id = (key_id or "").strip()
    clean_val = (value or "").strip()
    if not clean_id:
        raise ValueError("secret key_id is required")
    if not clean_val:
        raise ValueError("secret value cannot be empty")
    store = _read_store()
    store[clean_id] = clean_val
    _write_store(store)
    return mask_secret(clean_val) or "••••"


def get_secret(key_id: str | None) -> str | None:
    clean_id = (key_id or "").strip()
    if not clean_id:
        return None
    value = _read_store().get(clean_id)
    return value.strip() if value and value.strip() else None


def delete_secret(key_id: str | None) -> None:
    clean_id = (key_id or "").strip()
    if not clean_id:
        return
    store = _read_store()
    if clean_id in store:
        del store[clean_id]
        _write_store(store)


def validate_api_key_env(env_name: str | None) -> str | None:
    clean = (env_name or "").strip()
    if not clean:
        return None
    if not clean.startswith(API_KEY_ENV_PREFIX):
        raise ValueError(f"api_key_env must start with {API_KEY_ENV_PREFIX}")
    return clean


def resolve_api_key(*, secret_ref: str | None = None, api_key_env: str | None = None) -> str | None:
    local = get_secret(secret_ref)
    if local:
        return local
    clean_env = (api_key_env or "").strip()
    if clean_env and clean_env.startswith(API_KEY_ENV_PREFIX):
        env_val = (os.environ.get(clean_env) or "").strip()
        if env_val:
            return env_val
    return None


def secret_status(
    *,
    secret_ref: str | None = None,
    api_key_env: str | None = None,
) -> dict[str, str | bool | None]:
    local = get_secret(secret_ref)
    if local:
        return {
            "configured": True,
            "source": "local_secret",
            "masked": mask_secret(local),
        }
    clean_env = (api_key_env or "").strip()
    if clean_env and clean_env.startswith(API_KEY_ENV_PREFIX):
        env_val = (os.environ.get(clean_env) or "").strip()
        if env_val:
            return {
                "configured": True,
                "source": "env",
                "masked": mask_secret(env_val),
            }
        return {
            "configured": False,
            "source": "env",
            "masked": None,
        }
    source: Literal["none"] = "none"
    return {
        "configured": False,
        "source": source,
        "masked": None,
    }
