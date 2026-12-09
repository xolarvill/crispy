from __future__ import annotations

import os
from pathlib import Path

from scripts.launch_crispy import _backend_is_stale, _dist_is_stale


def test_dist_staleness_detection(tmp_path: Path) -> None:
    frontend = tmp_path / "frontend"
    src = frontend / "src"
    dist_dir = frontend / "dist"
    src.mkdir(parents=True)
    dist_dir.mkdir(parents=True)

    dist_index = dist_dir / "index.html"
    app_tsx = src / "App.tsx"
    index_html = frontend / "index.html"
    pkg_json = frontend / "package.json"

    # Missing dist -> stale
    assert _dist_is_stale(dist_index, root=tmp_path) is True

    app_tsx.write_text("export default function App() {}\n", encoding="utf-8")
    index_html.write_text("<html></html>\n", encoding="utf-8")
    pkg_json.write_text("{}\n", encoding="utf-8")
    dist_index.write_text("<html>built</html>\n", encoding="utf-8")

    # Set explicit mtimes: source files at t=1000, dist at t=2000 -> fresh
    for p in (app_tsx, index_html, pkg_json):
        os.utime(p, (1000, 1000))
    os.utime(dist_index, (2000, 2000))
    assert _dist_is_stale(dist_index, root=tmp_path) is False

    # Touch App.tsx newer than dist -> stale
    os.utime(app_tsx, (3000, 3000))
    assert _dist_is_stale(dist_index, root=tmp_path) is True


def test_backend_staleness_detection(tmp_path: Path) -> None:
    app_dir = tmp_path / "app" / "api"
    app_dir.mkdir(parents=True)
    route_py = app_dir / "reusable_assets.py"
    route_py.write_text("# route\n", encoding="utf-8")

    # Missing timestamp -> stale
    assert _backend_is_stale(0, root=tmp_path) is True

    # Server started after latest .py modification -> fresh
    os.utime(route_py, (1000, 1000))
    assert _backend_is_stale(2000, root=tmp_path) is False

    # Backend file edited after server started -> stale
    os.utime(route_py, (3000, 3000))
    assert _backend_is_stale(2000, root=tmp_path) is True
