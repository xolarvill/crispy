#!/usr/bin/env python3
"""Detach the Crispy workbench from any terminal.

Starts the FastAPI server (API plus the built SPA from ``frontend/dist``) in its
own session, waits until it answers, prints the URL, then exits. Logs go to
``.crispy-runtime/server.log``.

With ``--foreground`` it runs the server in this process instead (for a
supervisor or a second terminal). Without ``--no-build``, a missing
``frontend/dist`` is built first when Node and ``frontend/node_modules`` exist.
"""

from __future__ import annotations

import argparse
import json
import os
import socket
import subprocess
import sys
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


def build_frontend(*, root: Path = ROOT) -> bool:
    """Build frontend/dist when missing or stale; returns True when a bundle exists afterwards."""
    dist = root / "frontend" / "dist" / "index.html"
    if not _dist_is_stale(dist, root=root):
        return True
    node = _node()
    vite = root / "frontend" / "node_modules" / "vite" / "bin" / "vite.js"
    if node is None or not vite.is_file():
        if dist.is_file():
            return True
        print(
            "frontend/dist is missing. Install Node.js and pnpm, then run "
            "`cd frontend && pnpm install --frozen-lockfile && pnpm run build`, "
            "or use the Vite dev server (`cd frontend && pnpm run dev`) against the API.",
            file=sys.stderr,
        )
        return False
    print("Building frontend/dist")
    prepare_script = root / "frontend" / "scripts" / "prepare-video-editor.mjs"
    if prepare_script.is_file():
        prep = subprocess.run([str(node), str(prepare_script)], cwd=root / "frontend")
        if prep.returncode != 0:
            return False
    result = subprocess.run([str(node), str(vite), "build"], cwd=root / "frontend")
    return result.returncode == 0 and dist.is_file()


def _server_command(port: int) -> list[str]:
    return [
        str(ROOT / ".venv" / "bin" / "uvicorn") if os.name != "nt" else str(ROOT / ".venv" / "Scripts" / "uvicorn.exe"),
        "app.main:app",
        "--host",
        "127.0.0.1",
        "--port",
        str(port),
    ]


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


def main() -> int:
    parser = argparse.ArgumentParser(description="Launch the Crispy workbench")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--no-open", action="store_true", help="Do not open the browser")
    parser.add_argument("--no-build", action="store_true", help="Do not build frontend/dist when missing")
    parser.add_argument("--detach", action="store_true", help="Run in the background and print the URL")
    parser.add_argument("--foreground", action="store_true", help="Run in this process")
    args = parser.parse_args()

    port = args.port
    had_dist = (ROOT / "frontend" / "dist" / "index.html").is_file()
    if args.foreground:
        if not args.no_build:
            build_frontend()
        os.execv(_server_command(port)[0], _server_command(port))

    if not args.no_build and not build_frontend():
        return 1

    existing = _running()
    if existing:
        started_at = float(_session().get("started_at") or 0)
        if had_dist and not _backend_is_stale(started_at):
            print(existing)
            if not args.no_open:
                _open(existing)
            return 0
        stop()

    port = _free_port(port)
    RUNTIME.mkdir(parents=True, exist_ok=True)
    log = (RUNTIME / "server.log").open("ab")
    kwargs: dict[str, object] = {}
    if os.name == "posix":
        kwargs["start_new_session"] = True
    else:
        kwargs["creationflags"] = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    process = subprocess.Popen(_server_command(port), cwd=ROOT, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, **kwargs)
    log.close()

    url = f"http://127.0.0.1:{port}"
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        if _health(url):
            RUNTIME.joinpath("session.json").write_text(
                json.dumps({"pid": process.pid, "base_url": url, "started_at": time.time()}) + "\n", encoding="utf-8"
            )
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


def stop() -> int:
    pid = _session().get("pid")
    if not isinstance(pid, int):
        print("crispy is not running")
        return 1
    try:
        os.kill(pid, 15)
    except OSError:
        pass
    (RUNTIME / "session.json").unlink(missing_ok=True)
    print(f"stopped {pid}")
    return 0


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "stop":
        raise SystemExit(stop())
    raise SystemExit(main())
