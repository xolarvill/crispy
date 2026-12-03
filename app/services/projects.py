"""Shop-scoped project workspace discovery, initialization, and switching.

Mirrors seo-workbench's `projects/<id>/` layout:
- `projects/example/` is tracked in git to expose the directory format.
- Real shop folders under `projects/<id>/` are git-ignored.
- `.runtime/active-project.json` persists the active local shop project across the
  HTTP API, Web Workbench, and MCP servers (overridable via `CRISPY_PROJECT`).
"""
from __future__ import annotations

import json
import os
import re
import shutil
import tempfile
from copy import deepcopy
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
PROJECTS_ROOT = Path("projects")
RUNTIME_DIR = Path(".runtime")
ACTIVE_PROJECT_FILE = "active-project.json"
EXAMPLE_PROJECT_ID = "example"
DEFAULT_TEMPLATE = REPO_ROOT / "templates" / "project.json"
PROJECT_ID_PATTERN = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,62})$")

PROJECT_DIRS = [
    "context",
    "research",
    "strategy/briefs",
    "strategy/calendar",
    "content/references",
    "content/drafts",
    "content/deliverables",
    "reports",
]


def safe_project_path(project_dir: Path, relative_path: str | Path) -> Path:
    """Return a path inside `project_dir` without following symlinks or escaping."""
    relative = Path(relative_path)
    if relative.is_absolute() or ".." in relative.parts:
        raise ValueError(f"project path must be relative and cannot contain '..': {relative}")
    if project_dir.is_symlink():
        raise ValueError(f"project directory cannot be a symlink: {project_dir}")

    project_root = project_dir.resolve(strict=False)
    candidate = project_dir / relative
    current = project_dir
    for part in relative.parts:
        current = current / part
        if current.is_symlink():
            raise ValueError(f"project path cannot contain a symlink: {current}")
    if not candidate.resolve(strict=False).is_relative_to(project_root):
        raise ValueError(f"project path resolves outside {project_dir}: {candidate}")
    return candidate


def project_dir_from_id(project_id: str, projects_root: Path | None = None) -> Path:
    """Validate `project_id` and return its directory path under `projects_root`."""
    root = projects_root if projects_root is not None else PROJECTS_ROOT
    normalized = (project_id or "").strip()
    if not PROJECT_ID_PATTERN.fullmatch(normalized):
        raise ValueError("project id must use 1-63 lowercase letters, numbers, or hyphens")
    if root.is_symlink():
        raise ValueError(f"projects root cannot be a symlink: {root}")
    project_dir = root / normalized
    if project_dir.is_symlink():
        raise ValueError(f"project directory cannot be a symlink: {project_dir}")
    if not project_dir.resolve(strict=False).is_relative_to(root.resolve(strict=False)):
        raise ValueError(f"project id resolves outside {root}: {normalized}")
    return project_dir


def manifest_path(project_dir: Path) -> Path:
    return safe_project_path(project_dir, "project.json")


def _atomic_write_json(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", dir=str(path.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(payload)
        os.replace(tmp_path, path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)


def _read_json_object(path: Path) -> dict[str, Any]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"project manifest must be a JSON object: {path}")
    return data


def load_project_manifest(project_dir: Path) -> dict[str, Any]:
    path = manifest_path(project_dir)
    if not path.is_file():
        raise FileNotFoundError(f"{path} not found; initialize the project first")
    return _read_json_object(path)


def _load_template(template: Path) -> dict[str, Any]:
    if template.is_file():
        return deepcopy(_read_json_object(template))
    return {
        "project": {
            "id": "",
            "name": "",
            "shop_name": "",
            "url": "",
            "industry_code": "general",
            "market": "US",
            "locale": "en-US",
            "created_at": "",
            "description": "",
            "channels": [],
        },
        "notes": "",
    }


def _active_state_path(runtime_dir: Path | None = None) -> Path:
    return (runtime_dir if runtime_dir is not None else RUNTIME_DIR) / ACTIVE_PROJECT_FILE


def _summarize_project(directory: Path, active_id: str | None) -> dict[str, Any]:
    data = load_project_manifest(directory)
    project = data.get("project")
    if not isinstance(project, dict):
        raise ValueError(f"'project' field must be an object in {manifest_path(directory)}")
    channels = project.get("channels")
    return {
        "id": directory.name,
        "path": str(directory),
        "name": str(project.get("name") or directory.name),
        "shop_name": str(project.get("shop_name") or ""),
        "url": str(project.get("url") or ""),
        "industry_code": str(project.get("industry_code") or "general"),
        "market": str(project.get("market") or "US"),
        "locale": str(project.get("locale") or "en-US"),
        "description": str(project.get("description") or ""),
        "channels": list(channels) if isinstance(channels, list) else [],
        "is_example": directory.name == EXAMPLE_PROJECT_ID,
        "active": directory.name == active_id,
        "selectable": bool(PROJECT_ID_PATTERN.fullmatch(directory.name)),
        "valid_state": True,
    }


def _is_valid_project_dir(directory: Path) -> bool:
    try:
        load_project_manifest(directory)
        return True
    except (OSError, ValueError, json.JSONDecodeError):
        return False


def get_active_project_id(
    projects_root: Path | None = None,
    runtime_dir: Path | None = None,
) -> str | None:
    """Resolve active shop project ID (`CRISPY_PROJECT` > `.runtime/active-project.json` > fallback)."""
    root = projects_root if projects_root is not None else PROJECTS_ROOT
    rt = runtime_dir if runtime_dir is not None else RUNTIME_DIR
    env_id = (os.environ.get("CRISPY_PROJECT") or "").strip()
    if env_id:
        try:
            env_dir = project_dir_from_id(env_id, projects_root=root)
            if _is_valid_project_dir(env_dir):
                return env_id
        except ValueError:
            pass

    state_file = _active_state_path(rt)
    if state_file.is_file():
        try:
            payload = _read_json_object(state_file)
            saved_id = str(payload.get("active_project_id") or "").strip()
            if saved_id:
                saved_dir = project_dir_from_id(saved_id, projects_root=root)
                if _is_valid_project_dir(saved_dir):
                    return saved_id
        except (OSError, ValueError, json.JSONDecodeError):
            pass

    if not root.is_dir():
        return None

    valid_ids: list[str] = []
    for item in sorted(
        (p for p in root.iterdir() if p.is_dir() and not p.is_symlink()),
        key=lambda p: p.name,
    ):
        if PROJECT_ID_PATTERN.fullmatch(item.name) and _is_valid_project_dir(item):
            valid_ids.append(item.name)

    non_example = [pid for pid in valid_ids if pid != EXAMPLE_PROJECT_ID]
    if non_example:
        return non_example[0]
    if EXAMPLE_PROJECT_ID in valid_ids:
        return EXAMPLE_PROJECT_ID
    return valid_ids[0] if valid_ids else None


def set_active_project(
    project_id: str,
    projects_root: Path | None = None,
    runtime_dir: Path | None = None,
) -> dict[str, Any]:
    """Persist `project_id` as the active workspace project and return its summary."""
    root = projects_root if projects_root is not None else PROJECTS_ROOT
    rt = runtime_dir if runtime_dir is not None else RUNTIME_DIR
    project_dir = project_dir_from_id(project_id, projects_root=root)
    summary = _summarize_project(project_dir, project_id)
    _atomic_write_json(
        _active_state_path(rt),
        {
            "active_project_id": project_dir.name,
            "updated_at": datetime.now(UTC).isoformat(),
        },
    )
    return summary


def discover_projects(
    projects_root: Path | None = None,
    runtime_dir: Path | None = None,
) -> list[dict[str, Any]]:
    """Discover all shop project folders under `projects_root`."""
    root = projects_root if projects_root is not None else PROJECTS_ROOT
    rt = runtime_dir if runtime_dir is not None else RUNTIME_DIR
    if root.is_symlink():
        raise ValueError(f"projects root cannot be a symlink: {root}")
    if not root.exists():
        return []

    active_id = get_active_project_id(projects_root=root, runtime_dir=rt)
    projects: list[dict[str, Any]] = []
    for directory in sorted(
        (item for item in root.iterdir() if item.is_dir() and not item.is_symlink()),
        key=lambda item: item.name,
    ):
        try:
            projects.append(_summarize_project(directory, active_id))
        except FileNotFoundError:
            continue
        except (OSError, ValueError, json.JSONDecodeError) as exc:
            projects.append(
                {
                    "id": directory.name,
                    "path": str(directory),
                    "name": "",
                    "shop_name": "",
                    "url": "",
                    "industry_code": "",
                    "market": "",
                    "locale": "",
                    "description": "",
                    "channels": [],
                    "is_example": directory.name == EXAMPLE_PROJECT_ID,
                    "active": directory.name == active_id,
                    "selectable": bool(PROJECT_ID_PATTERN.fullmatch(directory.name)),
                    "valid_state": False,
                    "error": str(exc),
                }
            )
    return projects


def init_project(
    project_id: str,
    *,
    name: str = "",
    shop_name: str = "",
    url: str = "",
    industry_code: str = "general",
    market: str = "US",
    locale: str = "en-US",
    description: str = "",
    channels: list[str] | None = None,
    force: bool = False,
    activate: bool = True,
    projects_root: Path | None = None,
    runtime_dir: Path | None = None,
    template: Path | None = None,
) -> dict[str, Any]:
    """Initialize a shop workspace folder under `projects/<project_id>/`."""
    root = projects_root if projects_root is not None else PROJECTS_ROOT
    rt = runtime_dir if runtime_dir is not None else RUNTIME_DIR
    tpl = template if template is not None else DEFAULT_TEMPLATE
    project_dir = project_dir_from_id(project_id, projects_root=root)
    target_manifest = manifest_path(project_dir)
    if target_manifest.exists() and not force:
        raise FileExistsError(f"{target_manifest} already exists; use force=True to overwrite")

    target_dirs = [safe_project_path(project_dir, dirname) for dirname in PROJECT_DIRS]
    data = _load_template(tpl)
    project_meta = data.get("project")
    if not isinstance(project_meta, dict):
        project_meta = {}
        data["project"] = project_meta

    normalized_id = project_dir.name
    project_meta.update(
        {
            "id": normalized_id,
            "name": (name or "").strip() or normalized_id,
            "shop_name": (shop_name or "").strip(),
            "url": (url or "").strip(),
            "industry_code": (industry_code or "").strip() or "general",
            "market": (market or "").strip() or "US",
            "locale": (locale or "").strip() or "en-US",
            "created_at": datetime.now(UTC).isoformat(),
            "description": (description or "").strip(),
            "channels": [str(c).strip() for c in (channels or []) if str(c).strip()],
        }
    )

    for directory in target_dirs:
        directory.mkdir(parents=True, exist_ok=True)
    _atomic_write_json(target_manifest, data)

    example_reports_readme = root / EXAMPLE_PROJECT_ID / "reports" / "README.md"
    target_reports_readme = safe_project_path(project_dir, "reports/README.md")
    if example_reports_readme.is_file() and not target_reports_readme.exists():
        shutil.copy2(example_reports_readme, target_reports_readme)

    if activate:
        return set_active_project(
            normalized_id,
            projects_root=root,
            runtime_dir=rt,
        )
    active_id = get_active_project_id(projects_root=root, runtime_dir=rt)
    return _summarize_project(project_dir, active_id)
