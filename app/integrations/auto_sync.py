from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.data.models import Workspace
from app.data.session import SessionLocal
from app.integrations.sync_service import missing_sync_credentials, sync_meta, sync_shopify

logger = logging.getLogger(__name__)

POLL_INTERVAL_SECONDS = 60
MIN_FAILURE_BACKOFF_MINUTES = 5
MAX_FAILURE_BACKOFF_MINUTES = 60


@dataclass
class _PlatformSyncState:
    missing_credentials_logged: bool = False
    consecutive_failures: int = 0
    next_retry_at: datetime | None = None


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


class AutoSyncScheduler:
    """Coordinate periodic Shopify and Meta auto-syncs without log spam."""

    def __init__(self) -> None:
        self._states: dict[tuple[str, str], _PlatformSyncState] = {}

    def reset(self, workspace_id: str | None = None, platform: str | None = None) -> None:
        if workspace_id is None and platform is None:
            self._states.clear()
            return
        for key in list(self._states):
            ws_id, plat = key
            if (workspace_id is None or ws_id == workspace_id) and (platform is None or plat == platform):
                del self._states[key]

    def _state(self, workspace_id: str, platform: str) -> _PlatformSyncState:
        key = (workspace_id, platform)
        state = self._states.get(key)
        if state is None:
            state = _PlatformSyncState()
            self._states[key] = state
        return state

    def _record_failure(self, state: _PlatformSyncState, now: datetime, interval_minutes: int) -> int:
        state.consecutive_failures += 1
        max_backoff = max(interval_minutes, MAX_FAILURE_BACKOFF_MINUTES)
        delay_minutes = min(max_backoff, MIN_FAILURE_BACKOFF_MINUTES * (2 ** (state.consecutive_failures - 1)))
        state.next_retry_at = now + timedelta(minutes=delay_minutes)
        return delay_minutes

    async def run_once(self, db: Session, *, now: datetime | None = None) -> dict[str, int]:
        current = _as_utc(now) if now is not None else datetime.now(UTC)
        summary = {
            "synced": 0,
            "skipped_unconfigured": 0,
            "skipped_backoff": 0,
            "failed": 0,
        }

        workspaces = db.scalars(
            select(Workspace).where(
                Workspace.archived_at.is_(None),
                or_(
                    Workspace.shopify_auto_sync_minutes > 0,
                    Workspace.meta_auto_sync_minutes > 0,
                ),
            )
        ).all()

        active_keys: set[tuple[str, str]] = set()
        for ws in workspaces:
            if ws.shopify_auto_sync_minutes > 0:
                active_keys.add((ws.id, "shopify"))
            if ws.meta_auto_sync_minutes > 0:
                active_keys.add((ws.id, "meta"))
        for key in list(self._states):
            if key not in active_keys:
                del self._states[key]

        platform_specs = (
            ("shopify", "shopify_auto_sync_minutes", "shopify_last_sync_at", sync_shopify),
            ("meta", "meta_auto_sync_minutes", "meta_last_sync_at", sync_meta),
        )

        for ws in workspaces:
            project = ws.projects[0] if ws.projects else None
            if not project:
                continue

            for platform, interval_attr, last_sync_attr, sync_fn in platform_specs:
                interval_minutes = int(getattr(ws, interval_attr) or 0)
                if interval_minutes <= 0:
                    continue

                last_sync = getattr(ws, last_sync_attr)
                if last_sync is not None and (current - _as_utc(last_sync)).total_seconds() < interval_minutes * 60:
                    continue

                state = self._state(ws.id, platform)
                missing = missing_sync_credentials(db, workspace=ws, platform=platform)
                if missing:
                    if not state.missing_credentials_logged:
                        logger.info(
                            "Skipping auto-sync %s for %s: missing credentials (%s); will resume automatically once configured",
                            platform,
                            ws.name,
                            ", ".join(missing),
                        )
                        state.missing_credentials_logged = True
                    summary["skipped_unconfigured"] += 1
                    continue
                state.missing_credentials_logged = False

                if state.next_retry_at is not None and current < state.next_retry_at:
                    summary["skipped_backoff"] += 1
                    continue

                try:
                    result = await sync_fn(db, workspace_name=ws.name, project_name=project.name)
                except Exception as exc:
                    db.rollback()
                    delay_minutes = self._record_failure(state, current, interval_minutes)
                    logger.warning(
                        "Auto-sync %s for %s failed: %s (retrying in %dm)",
                        platform,
                        ws.name,
                        exc,
                        delay_minutes,
                    )
                    summary["failed"] += 1
                    continue

                if getattr(result, "status", "completed") == "completed":
                    setattr(ws, last_sync_attr, current)
                    db.commit()
                    state.consecutive_failures = 0
                    state.next_retry_at = None
                    logger.info("Auto-sync %s for %s OK", platform, ws.name)
                    summary["synced"] += 1
                else:
                    db.commit()
                    delay_minutes = self._record_failure(state, current, interval_minutes)
                    logger.warning(
                        "Auto-sync %s for %s failed: %s (retrying in %dm)",
                        platform,
                        ws.name,
                        getattr(result, "error", None) or "unknown error",
                        delay_minutes,
                    )
                    summary["failed"] += 1

        return summary


auto_sync_scheduler = AutoSyncScheduler()


async def run_auto_sync_loop(
    scheduler: AutoSyncScheduler | None = None,
    *,
    poll_seconds: int = POLL_INTERVAL_SECONDS,
) -> None:
    """Check enabled workspaces periodically and run configured auto-syncs."""
    active_scheduler = scheduler or auto_sync_scheduler
    while True:
        await asyncio.sleep(poll_seconds)
        db = SessionLocal()
        try:
            await active_scheduler.run_once(db)
        except Exception as exc:
            logger.exception("Auto-sync loop error: %s", exc)
        finally:
            db.close()
