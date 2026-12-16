from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime, timedelta

from app.data.models import Project, ShopChannelAccount, Workspace
from app.integrations.auto_sync import AutoSyncScheduler
from app.integrations.models import SyncResult


def _seed_workspace(
    db_session,
    *,
    name: str = "assets_w",
    shopify_minutes: int = 15,
    meta_minutes: int = 15,
    archived_at: datetime | None = None,
) -> tuple[Workspace, Project]:
    ws = Workspace(
        name=name,
        shopify_auto_sync_minutes=shopify_minutes,
        meta_auto_sync_minutes=meta_minutes,
        archived_at=archived_at,
    )
    db_session.add(ws)
    db_session.flush()
    project = Project(workspace_id=ws.id, name=f"{name}_proj")
    db_session.add(project)
    db_session.commit()
    return ws, project


def test_auto_sync_skips_unconfigured_credentials_without_warning(db_session, monkeypatch, caplog) -> None:
    for var in (
        "CRISPY_API_KEY_SHOPIFY_DOMAIN",
        "CRISPY_API_KEY_SHOPIFY",
        "CRISPY_API_KEY_META",
        "CRISPY_API_KEY_META_ACCOUNT",
    ):
        monkeypatch.delenv(var, raising=False)

    _seed_workspace(db_session, name="assets_w", shopify_minutes=1, meta_minutes=1)
    scheduler = AutoSyncScheduler()

    with caplog.at_level(logging.INFO, logger="app.integrations.auto_sync"):
        first = asyncio.run(scheduler.run_once(db_session, now=datetime(2026, 12, 16, 10, 0, tzinfo=UTC)))
        second = asyncio.run(scheduler.run_once(db_session, now=datetime(2026, 12, 16, 10, 1, tzinfo=UTC)))

    assert first == {"synced": 0, "skipped_unconfigured": 2, "skipped_backoff": 0, "failed": 0}
    assert second == {"synced": 0, "skipped_unconfigured": 2, "skipped_backoff": 0, "failed": 0}
    assert [rec for rec in caplog.records if rec.levelno >= logging.WARNING] == []
    info_messages = [rec.message for rec in caplog.records if rec.levelno == logging.INFO]
    assert len(info_messages) == 2
    assert "shopify" in info_messages[0] or "shopify" in info_messages[1]
    assert "meta" in info_messages[0] or "meta" in info_messages[1]


def test_auto_sync_resumes_once_credentials_are_configured(db_session, monkeypatch) -> None:
    for var in (
        "CRISPY_API_KEY_SHOPIFY_DOMAIN",
        "CRISPY_API_KEY_SHOPIFY",
        "CRISPY_API_KEY_META",
        "CRISPY_API_KEY_META_ACCOUNT",
    ):
        monkeypatch.delenv(var, raising=False)

    ws, _ = _seed_workspace(db_session, name="shop_a", shopify_minutes=15, meta_minutes=15)
    calls: list[tuple[str, str, str]] = []

    async def fake_shopify(db, *, workspace_name: str, project_name: str):
        calls.append(("shopify", workspace_name, project_name))
        return SyncResult(platform="shopify", sync_type="all", status="completed", items_synced=3, memory_entries_created=1)

    async def fake_meta(db, *, workspace_name: str, project_name: str):
        calls.append(("meta", workspace_name, project_name))
        return SyncResult(platform="meta", sync_type="performance", status="completed", items_synced=2, memory_entries_created=1)

    monkeypatch.setattr("app.integrations.auto_sync.sync_shopify", fake_shopify)
    monkeypatch.setattr("app.integrations.auto_sync.sync_meta", fake_meta)

    scheduler = AutoSyncScheduler()
    t0 = datetime(2026, 12, 16, 10, 0, tzinfo=UTC)
    assert asyncio.run(scheduler.run_once(db_session, now=t0))["skipped_unconfigured"] == 2
    assert calls == []

    # Configure Shopify via env and Meta via ShopChannelAccount
    monkeypatch.setenv("CRISPY_API_KEY_SHOPIFY_DOMAIN", "example.myshopify.com")
    monkeypatch.setenv("CRISPY_API_KEY_SHOPIFY", "shpat_test")
    monkeypatch.setenv("TEST_META_TOKEN", "meta_tok")
    db_session.add(
        ShopChannelAccount(
            workspace_id=ws.id,
            platform="meta",
            account_key="act_1",
            account_id="act_1",
            credential_env_vars={"access_token": "TEST_META_TOKEN"},
            is_primary=True,
        )
    )
    db_session.commit()

    t1 = t0 + timedelta(minutes=1)
    assert asyncio.run(scheduler.run_once(db_session, now=t1))["synced"] == 2
    assert len(calls) == 2

    # Within the 15-minute interval, neither should run again
    t2 = t1 + timedelta(minutes=5)
    assert asyncio.run(scheduler.run_once(db_session, now=t2)) == {
        "synced": 0,
        "skipped_unconfigured": 0,
        "skipped_backoff": 0,
        "failed": 0,
    }
    assert len(calls) == 2


def test_auto_sync_handles_naive_sqlite_timestamps(db_session, monkeypatch) -> None:
    monkeypatch.setenv("CRISPY_API_KEY_SHOPIFY_DOMAIN", "example.myshopify.com")
    monkeypatch.setenv("CRISPY_API_KEY_SHOPIFY", "shpat_test")

    ws, _ = _seed_workspace(db_session, name="naive_ws", shopify_minutes=30, meta_minutes=0)
    ws.shopify_last_sync_at = datetime(2026, 12, 16, 9, 50)
    db_session.commit()

    calls: list[str] = []

    async def fake_shopify(db, *, workspace_name: str, project_name: str):
        calls.append(workspace_name)
        return SyncResult(platform="shopify", sync_type="all", status="completed", items_synced=0, memory_entries_created=0)

    monkeypatch.setattr("app.integrations.auto_sync.sync_shopify", fake_shopify)

    scheduler = AutoSyncScheduler()
    now = datetime(2026, 12, 16, 10, 0, tzinfo=UTC)
    assert asyncio.run(scheduler.run_once(db_session, now=now))["synced"] == 0
    assert calls == []

    later = datetime(2026, 12, 16, 10, 21, tzinfo=UTC)
    assert asyncio.run(scheduler.run_once(db_session, now=later))["synced"] == 1
    assert calls == ["naive_ws"]


def test_auto_sync_exponential_backoff_on_failures_and_reset(db_session, monkeypatch, caplog) -> None:
    monkeypatch.setenv("CRISPY_API_KEY_SHOPIFY_DOMAIN", "example.myshopify.com")
    monkeypatch.setenv("CRISPY_API_KEY_SHOPIFY", "shpat_test")
    monkeypatch.setenv("CRISPY_API_KEY_META", "meta_tok")
    monkeypatch.setenv("CRISPY_API_KEY_META_ACCOUNT", "act_123")

    ws, _ = _seed_workspace(db_session, name="flaky_ws", shopify_minutes=1, meta_minutes=1)
    shopify_calls = 0
    meta_calls = 0

    async def failing_shopify(db, *, workspace_name: str, project_name: str):
        nonlocal shopify_calls
        shopify_calls += 1
        return SyncResult(platform="shopify", sync_type="all", status="failed", items_synced=0, memory_entries_created=0, error="HTTP 503")

    async def raising_meta(db, *, workspace_name: str, project_name: str):
        nonlocal meta_calls
        meta_calls += 1
        raise RuntimeError("network timeout")

    monkeypatch.setattr("app.integrations.auto_sync.sync_shopify", failing_shopify)
    monkeypatch.setattr("app.integrations.auto_sync.sync_meta", raising_meta)

    scheduler = AutoSyncScheduler()
    t0 = datetime(2026, 12, 16, 10, 0, tzinfo=UTC)
    with caplog.at_level(logging.WARNING, logger="app.integrations.auto_sync"):
        res1 = asyncio.run(scheduler.run_once(db_session, now=t0))
    assert res1 == {"synced": 0, "skipped_unconfigured": 0, "skipped_backoff": 0, "failed": 2}
    assert shopify_calls == 1 and meta_calls == 1

    # 3 minutes later: both are inside 5m backoff window
    res2 = asyncio.run(scheduler.run_once(db_session, now=t0 + timedelta(minutes=3)))
    assert res2 == {"synced": 0, "skipped_unconfigured": 0, "skipped_backoff": 2, "failed": 0}
    assert shopify_calls == 1 and meta_calls == 1

    # 5 minutes later: retry runs and backs off to 10m
    res3 = asyncio.run(scheduler.run_once(db_session, now=t0 + timedelta(minutes=5)))
    assert res3 == {"synced": 0, "skipped_unconfigured": 0, "skipped_backoff": 0, "failed": 2}
    assert shopify_calls == 2 and meta_calls == 2

    # 8 minutes after second failure: still inside 10m backoff
    res4 = asyncio.run(scheduler.run_once(db_session, now=t0 + timedelta(minutes=13)))
    assert res4 == {"synced": 0, "skipped_unconfigured": 0, "skipped_backoff": 2, "failed": 0}

    # Reset clears backoff immediately
    scheduler.reset(ws.id)
    res5 = asyncio.run(scheduler.run_once(db_session, now=t0 + timedelta(minutes=13)))
    assert res5["failed"] == 2
    assert shopify_calls == 3 and meta_calls == 3


def test_auto_sync_skips_archived_workspaces(db_session, monkeypatch) -> None:
    monkeypatch.setenv("CRISPY_API_KEY_SHOPIFY_DOMAIN", "example.myshopify.com")
    monkeypatch.setenv("CRISPY_API_KEY_SHOPIFY", "shpat_test")
    _seed_workspace(
        db_session,
        name="archived_ws",
        shopify_minutes=1,
        meta_minutes=0,
        archived_at=datetime(2026, 12, 1, 0, 0, tzinfo=UTC),
    )
    called = False

    async def fake_shopify(db, *, workspace_name: str, project_name: str):
        nonlocal called
        called = True
        return SyncResult(platform="shopify", sync_type="all", status="completed", items_synced=0, memory_entries_created=0)

    monkeypatch.setattr("app.integrations.auto_sync.sync_shopify", fake_shopify)

    scheduler = AutoSyncScheduler()
    res = asyncio.run(scheduler.run_once(db_session, now=datetime(2026, 12, 16, 10, 0, tzinfo=UTC)))
    assert res == {"synced": 0, "skipped_unconfigured": 0, "skipped_backoff": 0, "failed": 0}
    assert called is False
