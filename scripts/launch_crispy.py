#!/usr/bin/env python3
"""Launch the Crispy workbench in the current terminal.

By default the FastAPI server (API plus the built SPA from ``frontend/dist``)
runs in this process, streams its logs to the terminal, and stays alive until
Ctrl+C or ``crispy stop`` from another terminal.

With ``--detach`` it starts in its own session instead, waits until it answers,
prints the URL, and exits; logs then go to ``.crispy-runtime/server.log``.

Without ``--no-build``, a missing ``frontend/dist`` is built first when Node
and ``frontend/node_modules`` exist.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RUNTIME = ROOT / ".crispy-runtime"
DEFAULT_PORT = 8849


def _session() -> dict[str, object]:
    try:
        return json.loads((RUNTIME / "session.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _health(url: str) -> bool:
    try:
        with urllib.request.urlopen(f"{url}/openapi.json", timeout=1) as response:
            return response.status == 200
    except OSError:
        return False


def _running() -> str | None:
    url = str(_session().get("base_url", ""))
    return url if url and _health(url) else None


def _free_port(start: int) -> int:
    for port in range(start, min(start + 100, 65536)):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                probe.bind(("127.0.0.1", port))
            except OSError:
                continue
            return port
    raise SystemExit(f"no free localhost port near {start}")


def _node() -> Path | None:
    override = os.environ.get("CRISPY_NODE", "").strip()
    if override and Path(override).is_file():
        return Path(override)
    for directory in os.environ.get("PATH", "").split(os.pathsep):
        candidate = Path(directory) / ("node.exe" if os.name == "nt" else "node")
        if candidate.is_file():
            return candidate
    return None


def _backend_is_stale(started_at: float, *, root: Path = ROOT) -> bool:
    """Return True if session timestamp is missing or app/ Python files changed since launch."""
    if started_at <= 0:
        return True
    app_dir = root / "app"
    if app_dir.is_dir():
        for path in app_dir.rglob("*.py"):
            if path.is_file() and path.stat().st_mtime > started_at:
                return True
    return False


def _dist_is_stale(dist: Path, *, root: Path = ROOT) -> bool:
    """Return True if frontend/dist is missing or older than frontend source files."""
    if not dist.is_file():
        return True
    dist_mtime = dist.stat().st_mtime
    frontend_dir = root / "frontend"
    watched_files = [
        frontend_dir / "index.html",
        frontend_dir / "package.json",
        frontend_dir / "vite.config.ts",
    ]
    for path in watched_files:
        if path.is_file() and path.stat().st_mtime > dist_mtime:
            return True
    src_dir = frontend_dir / "src"
    if src_dir.is_dir():
        for path in src_dir.rglob("*"):
            if path.is_file() and path.stat().st_mtime > dist_mtime:
                return True
    return False


def _frontend_build_commands(*, root: Path = ROOT) -> tuple[bool, list[list[str]]]:
    """Return (ok, commands) to build frontend/dist when missing or stale."""
    dist = root / "frontend" / "dist" / "index.html"
    if not _dist_is_stale(dist, root=root):
        return True, []
    node = _node()
    vite = root / "frontend" / "node_modules" / "vite" / "bin" / "vite.js"
    if node is None or not vite.is_file():
        if dist.is_file():
            return True, []
        print(
            "frontend/dist is missing. Install Node.js and pnpm, then run "
            "`cd frontend && pnpm install --frozen-lockfile && pnpm run build`, "
            "or use the Vite dev server (`cd frontend && pnpm run dev`) against the API.",
            file=sys.stderr,
        )
        return False, []
    commands: list[list[str]] = []
    prepare_script = root / "frontend" / "scripts" / "prepare-video-editor.mjs"
    if prepare_script.is_file():
        commands.append([str(node), str(prepare_script)])
    commands.append([str(node), str(vite), "build"])
    return True, commands


def build_frontend(*, root: Path = ROOT) -> bool:
    """Build frontend/dist when missing or stale; returns True when a bundle exists afterwards."""
    dist = root / "frontend" / "dist" / "index.html"
    ok, commands = _frontend_build_commands(root=root)
    if not ok:
        return False
    if not commands:
        return True
    print("Building frontend/dist")
    for cmd in commands:
        result = subprocess.run(cmd, cwd=root / "frontend")
        if result.returncode != 0:
            return False
    return dist.is_file()


def _venv_python() -> Path | None:
    for candidate in (ROOT / ".venv" / "bin" / "python", ROOT / ".venv" / "Scripts" / "python.exe"):
        if candidate.is_file():
            return candidate
    return None


def _server_command(port: int) -> list[str]:
    python = _venv_python() or Path(sys.executable)
    return [str(python), "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)]


def _reexec_in_venv() -> None:
    """Restart under the project venv when this interpreter cannot import uvicorn."""
    python = _venv_python()
    if python is None or os.environ.get("CRISPY_LAUNCHER_REEXEC") == "1":
        return
    os.environ["CRISPY_LAUNCHER_REEXEC"] = "1"
    os.execv(str(python), [str(python), str(Path(__file__).resolve()), *sys.argv[1:]])


def _open(url: str) -> None:
    if sys.platform == "darwin":
        command = ["open", url]
    elif os.name == "nt":
        command = ["cmd", "/c", "start", "", url]
    else:
        command = ["xdg-open", url]
    try:
        subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except OSError:
        pass


def _write_session(pid: int, url: str, *, server_pid: int | None = None) -> None:
    RUNTIME.mkdir(parents=True, exist_ok=True)
    payload: dict[str, object] = {"pid": pid, "base_url": url, "started_at": time.time()}
    if server_pid is not None:
        payload["server_pid"] = server_pid
    (RUNTIME / "session.json").write_text(json.dumps(payload) + "\n", encoding="utf-8")


def _clear_session(pid: int) -> None:
    if _session().get("pid") == pid:
        (RUNTIME / "session.json").unlink(missing_ok=True)


def _open_when_ready(url: str, no_open: bool) -> None:
    if no_open:
        return
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        if _health(url):
            _open(url)
            return
        time.sleep(0.5)


def _fresh_running(had_dist: bool) -> str | None:
    """Return a reusable running server URL, stopping it first when stale."""
    existing = _running()
    if not existing:
        return None
    started_at = float(_session().get("started_at") or 0)
    if had_dist and not _backend_is_stale(started_at):
        return existing
    stop()
    return None


def _prepare(args: argparse.Namespace) -> tuple[int, str | None]:
    """Build the frontend, then reuse a fresh running server if there is one."""
    had_dist = (ROOT / "frontend" / "dist" / "index.html").is_file()
    if not args.no_build and not build_frontend():
        return 1, None
    return 0, _fresh_running(had_dist)


def _reuse(url: str, args: argparse.Namespace) -> int:
    print(f"Crispy is already running at {url} (stop it with `crispy stop`)")
    if not args.no_open:
        _open(url)
    return 0


def _should_use_tui(args: argparse.Namespace) -> bool:
    """Return True when foreground mode should render inside a fullscreen alternate-screen TUI."""
    if getattr(args, "plain", False):
        return False
    if os.environ.get("CRISPY_NO_TUI") == "1":
        return False
    if not (sys.stdin.isatty() and sys.stdout.isatty()):
        return False
    return importlib.util.find_spec("rich") is not None


def _start_foreground(args: argparse.Namespace) -> int:
    dist = ROOT / "frontend" / "dist" / "index.html"
    had_dist = dist.is_file()
    needs_build = (not args.no_build) and _dist_is_stale(dist, root=ROOT)

    if not needs_build:
        existing = _fresh_running(had_dist)
        if existing:
            return _reuse(existing, args)

    try:
        import uvicorn  # noqa: F401
    except ImportError:
        _reexec_in_venv()
        print(
            "uvicorn is not installed in this Python. Run `uv sync`, then launch with "
            "`./crispy` (it prefers .venv) or `uv run python scripts/launch_crispy.py`.",
            file=sys.stderr,
        )
        return 1

    if os.getcwd() != str(ROOT):
        os.chdir(ROOT)
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))

    if _should_use_tui(args):
        build_commands: list[list[str]] = []
        if needs_build:
            ok, build_commands = _frontend_build_commands(root=ROOT)
            if not ok:
                return 1
        if _running():
            stop()
        port = _free_port(args.port)
        url = f"http://127.0.0.1:{port}"
        from scripts.crispy_tui import run_tui

        return run_tui(
            server_cmd=_server_command(port),
            url=url,
            port=port,
            cwd=ROOT,
            log_path=RUNTIME / "server.log",
            no_open=args.no_open,
            health_check=_health,
            open_browser=_open,
            write_session=lambda pid, u, spid: _write_session(pid, u, server_pid=spid),
            clear_session=_clear_session,
            build_commands=build_commands or None,
            build_cwd=ROOT / "frontend",
        )

    status, existing = _prepare(args)
    if status:
        return status
    if existing:
        return _reuse(existing, args)

    import uvicorn

    port = _free_port(args.port)
    url = f"http://127.0.0.1:{port}"
    _write_session(os.getpid(), url)
    threading.Thread(target=_open_when_ready, args=(url, args.no_open), daemon=True).start()
    print(f"Crispy workbench: {url}  (Ctrl+C to stop)")

    server = uvicorn.Server(uvicorn.Config("app.main:app", host="127.0.0.1", port=port))
    code = 0
    try:
        server.run()
    except KeyboardInterrupt:
        pass
    except SystemExit as exc:
        code = exc.code if isinstance(exc.code, int) else 1
    finally:
        _clear_session(os.getpid())
    return code


def _start_detached(args: argparse.Namespace) -> int:
    status, existing = _prepare(args)
    if status:
        return status
    if existing:
        return _reuse(existing, args)

    port = _free_port(args.port)
    RUNTIME.mkdir(parents=True, exist_ok=True)
    log = (RUNTIME / "server.log").open("ab")
    kwargs: dict[str, object] = {}
    if os.name == "posix":
        kwargs["start_new_session"] = True
    else:
        kwargs["creationflags"] = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    process = subprocess.Popen(
        _server_command(port), cwd=ROOT, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, **kwargs
    )
    log.close()

    url = f"http://127.0.0.1:{port}"
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        if _health(url):
            _write_session(process.pid, url)
            print(url)
            if not args.no_open:
                _open(url)
            return 0
        if process.poll() is not None:
            break
        time.sleep(0.5)
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
    tail = (RUNTIME / "server.log").read_text(encoding="utf-8", errors="replace")[-3_000:]
    print(f"Crispy did not start (pid {process.pid}); server.log:\n{tail}", file=sys.stderr)
    return 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Launch the Crispy workbench")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--no-open", action="store_true", help="Do not open the browser")
    parser.add_argument("--no-build", action="store_true", help="Do not build frontend/dist when missing")
    parser.add_argument("--plain", action="store_true", help="Stream plain logs without the fullscreen TUI")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--detach", action="store_true", help="Run in the background, print the URL, and exit")
    mode.add_argument("--foreground", action="store_true", help="Run in this terminal (default)")
    args = parser.parse_args(argv)
    return _start_detached(args) if args.detach else _start_foreground(args)


def stop() -> int:
    session = _session()
    pid = session.get("pid")
    server_pid = session.get("server_pid")
    if not isinstance(pid, int):
        print("crispy is not running")
        return 1
    for target in (pid, server_pid):
        if isinstance(target, int):
            try:
                os.kill(target, 15)
                break
            except OSError:
                continue
    (RUNTIME / "session.json").unlink(missing_ok=True)
    print(f"stopped {pid}")
    return 0


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "stop":
        raise SystemExit(stop())
    raise SystemExit(main())
