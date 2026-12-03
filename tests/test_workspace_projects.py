from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest

from app.mcp.workbench import WorkbenchMcpConfig, call_tool
from app.services import projects as project_service


def _tool_payload(result) -> dict:
    assert not result.isError
    return json.loads(result.content[0].text)


def test_repo_example_project_scaffold_is_valid(tmp_path: Path) -> None:
    found = project_service.discover_projects(
        projects_root=project_service.REPO_ROOT / "projects",
        runtime_dir=tmp_path / ".runtime",
    )
    example = next((item for item in found if item["id"] == "example"), None)
    assert example is not None
    assert example["valid_state"] is True
    assert example["is_example"] is True
    for subdir in project_service.PROJECT_DIRS:
        assert (project_service.REPO_ROOT / "projects" / "example" / subdir).is_dir()


def test_init_switch_and_env_override(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CRISPY_PROJECT", raising=False)
    projects_root = tmp_path / "projects"
    runtime_dir = tmp_path / ".runtime"
    shutil.copytree(project_service.REPO_ROOT / "projects" / "example", projects_root / "example")

    assert project_service.get_active_project_id(projects_root=projects_root, runtime_dir=runtime_dir) == "example"

    created = project_service.init_project(
        "acme-skincare",
        name="Acme Skincare",
        shop_name="acme",
        url="https://acme.example.com",
        industry_code="beauty",
        channels=["instagram", "tiktok"],
        projects_root=projects_root,
        runtime_dir=runtime_dir,
    )
    assert created["id"] == "acme-skincare"
    assert created["active"] is True
    assert created["channels"] == ["instagram", "tiktok"]
    assert (projects_root / "acme-skincare" / "reports" / "README.md").is_file()
    for subdir in project_service.PROJECT_DIRS:
        assert (projects_root / "acme-skincare" / subdir).is_dir()

    assert project_service.get_active_project_id(projects_root=projects_root, runtime_dir=runtime_dir) == "acme-skincare"

    with pytest.raises(FileExistsError):
        project_service.init_project("acme-skincare", projects_root=projects_root, runtime_dir=runtime_dir)

    with pytest.raises(ValueError):
        project_service.init_project("../escape", projects_root=projects_root, runtime_dir=runtime_dir)

    with pytest.raises(ValueError):
        project_service.init_project("Invalid_ID", projects_root=projects_root, runtime_dir=runtime_dir)

    switched = project_service.set_active_project("example", projects_root=projects_root, runtime_dir=runtime_dir)
    assert switched["id"] == "example"
    assert project_service.get_active_project_id(projects_root=projects_root, runtime_dir=runtime_dir) == "example"

    monkeypatch.setenv("CRISPY_PROJECT", "acme-skincare")
    assert project_service.get_active_project_id(projects_root=projects_root, runtime_dir=runtime_dir) == "acme-skincare"


def test_workspace_projects_http_endpoints(client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CRISPY_PROJECT", raising=False)
    projects_root = tmp_path / "projects"
    runtime_dir = tmp_path / ".runtime"
    shutil.copytree(project_service.REPO_ROOT / "projects" / "example", projects_root / "example")
    monkeypatch.setattr(project_service, "PROJECTS_ROOT", projects_root)
    monkeypatch.setattr(project_service, "RUNTIME_DIR", runtime_dir)

    resp = client.get("/workspace-projects")
    assert resp.status_code == 200
    body = resp.json()
    assert body["active_project_id"] == "example"
    assert [p["id"] for p in body["projects"]] == ["example"]

    created = client.post(
        "/workspace-projects",
        json={"project_id": "nordic-gear", "name": "Nordic Gear", "shop_name": "nordic"},
    )
    assert created.status_code == 201
    assert created.json()["active_project_id"] == "nordic-gear"

    dup = client.post("/workspace-projects", json={"project_id": "nordic-gear"})
    assert dup.status_code == 409

    bad = client.post("/workspace-projects", json={"project_id": "../bad"})
    assert bad.status_code == 400

    switched = client.put("/workspace-projects/active", json={"project_id": "example"})
    assert switched.status_code == 200
    assert switched.json()["active_project_id"] == "example"

    missing = client.put("/workspace-projects/active", json={"project_id": "nope"})
    assert missing.status_code == 404


def test_workbench_mcp_project_tools(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CRISPY_PROJECT", raising=False)
    shutil.copytree(project_service.REPO_ROOT / "projects" / "example", tmp_path / "projects" / "example")
    cfg = WorkbenchMcpConfig(actor="antigravity", root=tmp_path)
    state: dict = {"run_id": None, "board_id": None}

    listed = _tool_payload(call_tool(cfg, state, "list_projects", {}))
    assert listed["active_project_id"] == "example"
    assert [p["id"] for p in listed["projects"]] == ["example"]

    created = _tool_payload(
        call_tool(cfg, state, "init_project", {"project_id": "solstice-tea", "name": "Solstice Tea"})
    )
    assert created["active_project_id"] == "solstice-tea"

    switched = _tool_payload(call_tool(cfg, state, "select_project", {"project_id": "example"}))
    assert switched["active_project_id"] == "example"
