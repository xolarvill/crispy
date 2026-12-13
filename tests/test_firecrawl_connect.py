"""Tests for optional Firecrawl Connect shared config, health, and shop-analysis preflight."""
from __future__ import annotations


def test_integration_configs_include_optional_firecrawl_and_detect_both_envs(client, monkeypatch):
    monkeypatch.delenv("CRISPY_API_KEY_FIRECRAWL", raising=False)
    monkeypatch.delenv("FIRECRAWL_API_KEY", raising=False)

    resp = client.get("/integration-configs")
    assert resp.status_code == 200
    fc = next(row for row in resp.json() if row["platform"] == "firecrawl")
    assert fc["config_key"] == "api_key"
    assert fc["is_required"] is False
    assert fc["env_var"] == "CRISPY_API_KEY_FIRECRAWL"
    assert fc["is_set"] is False

    monkeypatch.setenv("FIRECRAWL_API_KEY", "fc-standard-key")
    resp_std = client.get("/integration-configs")
    fc_std = next(row for row in resp_std.json() if row["platform"] == "firecrawl")
    assert fc_std["is_set"] is True

    monkeypatch.delenv("FIRECRAWL_API_KEY", raising=False)
    monkeypatch.setenv("CRISPY_API_KEY_FIRECRAWL", "fc-crispy-key")
    resp_crispy = client.get("/integration-configs")
    fc_crispy = next(row for row in resp_crispy.json() if row["platform"] == "firecrawl")
    assert fc_crispy["is_set"] is True


def test_patch_firecrawl_shared_mapping_persists_across_get(client, monkeypatch):
    monkeypatch.delenv("CRISPY_API_KEY_FIRECRAWL", raising=False)
    monkeypatch.delenv("FIRECRAWL_API_KEY", raising=False)
    monkeypatch.setenv("CRISPY_API_KEY_FIRECRAWL_ALT", "fc-alt-key")

    patch_resp = client.patch(
        "/integration-configs/firecrawl/api_key",
        json={"env_var": "CRISPY_API_KEY_FIRECRAWL_ALT"},
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["env_var"] == "CRISPY_API_KEY_FIRECRAWL_ALT"
    assert patch_resp.json()["is_set"] is True

    get_resp = client.get("/integration-configs")
    assert get_resp.status_code == 200
    fc = next(row for row in get_resp.json() if row["platform"] == "firecrawl")
    assert fc["env_var"] == "CRISPY_API_KEY_FIRECRAWL_ALT"
    assert fc["is_set"] is True


def test_integration_health_handles_optional_firecrawl_cleanly(client, monkeypatch):
    monkeypatch.delenv("CRISPY_API_KEY_FIRECRAWL", raising=False)
    monkeypatch.delenv("FIRECRAWL_API_KEY", raising=False)

    health = client.get("/integrations/health")
    assert health.status_code == 200
    rows = {item["platform"]: item for item in health.json()["platforms"]}
    assert "firecrawl" in rows
    assert rows["firecrawl"]["missing"] == []
    assert rows["firecrawl"]["ready"] is False

    monkeypatch.setenv("FIRECRAWL_API_KEY", "fc-live")
    health_set = client.get("/integrations/health")
    rows_set = {item["platform"]: item for item in health_set.json()["platforms"]}
    assert rows_set["firecrawl"]["missing"] == []
    assert rows_set["firecrawl"]["ready"] is True


def test_shop_analysis_preflight_falls_back_and_honors_explicit_override(client, monkeypatch):
    monkeypatch.delenv("CRISPY_API_KEY_FIRECRAWL", raising=False)
    monkeypatch.delenv("FIRECRAWL_API_KEY", raising=False)
    monkeypatch.setenv("CRISPY_API_KEY_TEST_LLM", "llm-key")

    client.patch(
        "/agent-configs/shop_analyst",
        json={"api_key_env": "CRISPY_API_KEY_TEST_LLM", "extra": {}},
    )

    preflight_unset = client.get("/shop-analysis/preflight")
    assert preflight_unset.status_code == 200
    checks_unset = {c["key"]: c for c in preflight_unset.json()["checks"]}
    assert checks_unset["shop_analyst.firecrawl"]["available"] is False

    monkeypatch.setenv("FIRECRAWL_API_KEY", "fc-std")
    preflight_std = client.get("/shop-analysis/preflight")
    checks_std = {c["key"]: c for c in preflight_std.json()["checks"]}
    assert checks_std["shop_analyst.firecrawl"]["available"] is True
    assert checks_std["shop_analyst.firecrawl"]["api_key_env"] == "FIRECRAWL_API_KEY"

    # Explicit shop_analyst override takes precedence over shared/standard fallback.
    client.patch(
        "/agent-configs/shop_analyst",
        json={
            "api_key_env": "CRISPY_API_KEY_TEST_LLM",
            "extra": {"firecrawl_config": {"api_key_env": "CRISPY_API_KEY_MISSING_OVERRIDE"}},
        },
    )
    preflight_override = client.get("/shop-analysis/preflight")
    checks_override = {c["key"]: c for c in preflight_override.json()["checks"]}
    assert checks_override["shop_analyst.firecrawl"]["api_key_env"] == "CRISPY_API_KEY_MISSING_OVERRIDE"
    assert checks_override["shop_analyst.firecrawl"]["available"] is False
