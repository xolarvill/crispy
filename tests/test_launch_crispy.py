from __future__ import annotations

import os
from pathlib import Path

from scripts import launch_crispy as launcher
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


    # Touch vite.config.ts newer than dist -> stale
    vite_cfg = frontend / "vite.config.ts"
    vite_cfg.write_text("export default {};\n", encoding="utf-8")
    os.utime(vite_cfg, (4000, 4000))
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


def test_main_runs_foreground_by_default(monkeypatch) -> None:
    calls: list[str] = []
    monkeypatch.setattr(launcher, "_start_foreground", lambda args: calls.append("foreground") or 0)
    monkeypatch.setattr(launcher, "_start_detached", lambda args: calls.append("detached") or 0)

    assert launcher.main([]) == 0
    assert calls == ["foreground"]


def test_main_detaches_only_when_asked(monkeypatch) -> None:
    calls: list[str] = []
    monkeypatch.setattr(launcher, "_start_foreground", lambda args: calls.append("foreground") or 0)
    monkeypatch.setattr(launcher, "_start_detached", lambda args: calls.append("detached") or 0)

    assert launcher.main(["--detach"]) == 0
    assert calls == ["detached"]


def test_fresh_running_server_is_reused(monkeypatch) -> None:
    monkeypatch.setattr(launcher, "_running", lambda: "http://127.0.0.1:8849")
    monkeypatch.setattr(launcher, "_session", lambda: {"started_at": 100.0})
    monkeypatch.setattr(launcher, "_backend_is_stale", lambda started_at: False)
    monkeypatch.setattr(launcher, "stop", lambda: 0)

    assert launcher._fresh_running(had_dist=True) == "http://127.0.0.1:8849"


def test_stale_running_server_is_stopped(monkeypatch) -> None:
    stopped: list[bool] = []
    monkeypatch.setattr(launcher, "_running", lambda: "http://127.0.0.1:8849")
    monkeypatch.setattr(launcher, "_session", lambda: {"started_at": 100.0})
    monkeypatch.setattr(launcher, "_backend_is_stale", lambda started_at: True)
    monkeypatch.setattr(launcher, "stop", lambda: stopped.append(True) or 0)

    assert launcher._fresh_running(had_dist=True) is None
    assert stopped == [True]


def test_clear_session_only_removes_own_pid(tmp_path: Path, monkeypatch) -> None:
    runtime = tmp_path / "runtime"
    runtime.mkdir()
    session = runtime / "session.json"
    session.write_text('{"pid": 42}', encoding="utf-8")
    monkeypatch.setattr(launcher, "RUNTIME", runtime)

    launcher._clear_session(99)
    assert session.is_file()

    launcher._clear_session(42)
    assert not session.exists()


def test_plain_flag_and_should_use_tui_matrix(monkeypatch) -> None:
    calls: list[bool] = []
    monkeypatch.setattr(
        launcher,
        "_start_foreground",
        lambda args: calls.append(bool(args.plain)) or 0,
    )
    assert launcher.main(["--plain"]) == 0
    assert calls == [True]

    monkeypatch.delenv("CRISPY_NO_TUI", raising=False)
    monkeypatch.setattr(launcher.sys.stdin, "isatty", lambda: True)
    monkeypatch.setattr(launcher.sys.stdout, "isatty", lambda: True)
    monkeypatch.setattr(launcher.importlib.util, "find_spec", lambda name: object() if name == "rich" else None)

    plain_args = launcher.argparse.Namespace(plain=True)
    tui_args = launcher.argparse.Namespace(plain=False)

    assert launcher._should_use_tui(tui_args) is True
    assert launcher._should_use_tui(plain_args) is False

    monkeypatch.setenv("CRISPY_NO_TUI", "1")
    assert launcher._should_use_tui(tui_args) is False
    monkeypatch.delenv("CRISPY_NO_TUI", raising=False)

    monkeypatch.setattr(launcher.sys.stdout, "isatty", lambda: False)
    assert launcher._should_use_tui(tui_args) is False
    monkeypatch.setattr(launcher.sys.stdout, "isatty", lambda: True)

    monkeypatch.setattr(launcher.importlib.util, "find_spec", lambda name: None)
    assert launcher._should_use_tui(tui_args) is False


def test_stop_falls_back_to_server_pid_when_launcher_pid_is_gone(tmp_path: Path, monkeypatch) -> None:
    runtime = tmp_path / "runtime"
    runtime.mkdir()
    (runtime / "session.json").write_text('{"pid": 1111, "server_pid": 2222}\n', encoding="utf-8")
    monkeypatch.setattr(launcher, "RUNTIME", runtime)

    killed: list[tuple[int, int]] = []

    def fake_kill(pid: int, sig: int) -> None:
        killed.append((pid, sig))
        if pid == 1111:
            raise ProcessLookupError()

    monkeypatch.setattr(launcher.os, "kill", fake_kill)

    assert launcher.stop() == 0
    assert killed == [(1111, 15), (2222, 15)]
    assert not (runtime / "session.json").exists()
