#!/usr/bin/env python3
"""Fullscreen Alternate Screen Buffer TUI for `./crispy` foreground runs."""

from __future__ import annotations

import os
import re
import select
import signal
import subprocess
import sys
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Literal

from rich import box
from rich.console import Console, RenderableType
from rich.layout import Layout
from rich.live import Live
from rich.panel import Panel
from rich.text import Text

LogLevel = Literal["access", "error", "warning", "system", "info"]
FilterMode = Literal["all", "warn", "error"]
ServerStatus = Literal["building", "starting", "running", "stopping", "exited"]

_ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)")
_ACCESS_RE = re.compile(
    r'"(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+[^"]+"\s+(\d{3})\b'
)
_WARNING_RE = re.compile(r"(?:^|\b)(?:WARNING|WARN)(?::|\b)|^\[WARN\]|\(!\)", re.IGNORECASE)
_ERROR_RE = re.compile(
    r"(?:^|\b)(?:ERROR|CRITICAL|FATAL)(?::|\b)|Traceback \(most recent call last\):|\b[A-Za-z_]*Error:",
    re.IGNORECASE,
)

FILTER_ORDER: tuple[FilterMode, ...] = ("all", "warn", "error")


def strip_ansi(text: str) -> str:
    """Remove ANSI escape sequences and carriage returns from a log line."""
    cleaned = _ANSI_RE.sub("", text).rstrip("\r\n")
    if "\r" in cleaned:
        cleaned = cleaned.split("\r")[-1]
    return cleaned


def classify_line(cleaned: str) -> tuple[LogLevel, int | None]:
    """Classify a cleaned log line into severity level and optional HTTP status."""
    stripped = cleaned.lstrip()
    if stripped.startswith("[crispy]"):
        return "system", None
    access_match = _ACCESS_RE.search(cleaned)
    if access_match:
        return "access", int(access_match.group(1))
    if _ERROR_RE.search(cleaned):
        return "error", None
    if _WARNING_RE.search(cleaned):
        return "warning", None
    return "info", None


@dataclass(slots=True)
class LogEntry:
    seq: int
    raw: str
    text: str
    level: LogLevel
    status_code: int | None = None
    timestamp: float = field(default_factory=time.monotonic)


class TuiState:
    """Thread-safe log buffer, counters, and viewport scroll state."""

    def __init__(
        self,
        *,
        url: str,
        port: int,
        status: ServerStatus = "starting",
        max_entries: int = 5000,
    ) -> None:
        self.lock = threading.Lock()
        self.url = url
        self.port = port
        self.status: ServerStatus = status
        self.server_pid: int | None = None
        self.started_at = time.monotonic()
        self.entries: deque[LogEntry] = deque(maxlen=max_entries)
        self._seq = 0
        self.request_count = 0
        self.warning_count = 0
        self.error_count = 0
        self.follow = True
        self.scroll_offset = 0
        self.page_rows = 20
        self.filter_mode: FilterMode = "all"
        self.flash_message = ""
        self.flash_until = 0.0

    def _matches_filter(self, entry: LogEntry, mode: FilterMode | None = None) -> bool:
        active = mode or self.filter_mode
        if active == "all":
            return True
        if active == "warn":
            return entry.level in {"warning", "error"} or (
                entry.status_code is not None and entry.status_code >= 400
            )
        return entry.level == "error" or (
            entry.status_code is not None and entry.status_code >= 500
        )

    def append_line(self, raw: str) -> LogEntry:
        cleaned = strip_ansi(raw)
        level, status_code = classify_line(cleaned)
        with self.lock:
            self._seq += 1
            entry = LogEntry(
                seq=self._seq,
                raw=raw.rstrip("\r\n"),
                text=cleaned,
                level=level,
                status_code=status_code,
            )
            self.entries.append(entry)
            if level == "access":
                self.request_count += 1
            elif level == "warning":
                self.warning_count += 1
            elif level == "error":
                self.error_count += 1
            if not self.follow and self._matches_filter(entry):
                self.scroll_offset += 1
            return entry

    def filtered_entries(self) -> list[LogEntry]:
        return [entry for entry in self.entries if self._matches_filter(entry)]

    def _max_offset(self, total: int, page_rows: int | None = None) -> int:
        rows = max(1, page_rows if page_rows is not None else self.page_rows)
        return max(0, total - rows)

    def scroll_up(self, lines: int = 1, *, page_rows: int | None = None) -> None:
        with self.lock:
            total = len(self.filtered_entries())
            max_off = self._max_offset(total, page_rows)
            if max_off == 0:
                self.scroll_offset = 0
                return
            self.scroll_offset = min(max_off, self.scroll_offset + max(1, lines))
            self.follow = False

    def scroll_down(self, lines: int = 1) -> None:
        with self.lock:
            self.scroll_offset = max(0, self.scroll_offset - max(1, lines))
            if self.scroll_offset == 0:
                self.follow = True

    def jump_top(self, *, page_rows: int | None = None) -> None:
        with self.lock:
            total = len(self.filtered_entries())
            max_off = self._max_offset(total, page_rows)
            self.scroll_offset = max_off
            if max_off > 0:
                self.follow = False

    def jump_bottom(self) -> None:
        with self.lock:
            self.scroll_offset = 0
            self.follow = True

    def cycle_filter(self) -> FilterMode:
        with self.lock:
            idx = FILTER_ORDER.index(self.filter_mode)
            self.filter_mode = FILTER_ORDER[(idx + 1) % len(FILTER_ORDER)]
            self.scroll_offset = 0
            self.follow = True
            return self.filter_mode

    def clear(self) -> None:
        with self.lock:
            self.entries.clear()
            self.scroll_offset = 0
            self.follow = True

    def set_flash(self, message: str, *, duration: float = 2.5) -> None:
        with self.lock:
            self.flash_message = message
            self.flash_until = time.monotonic() + duration

    def visible_slice(self, max_rows: int) -> list[LogEntry]:
        with self.lock:
            rows = max(1, max_rows)
            self.page_rows = rows
            filtered = self.filtered_entries()
            total = len(filtered)
            max_off = max(0, total - rows)
            if self.follow:
                self.scroll_offset = 0
            elif self.scroll_offset > max_off:
                self.scroll_offset = max_off
            end = total - self.scroll_offset
            start = max(0, end - rows)
            return filtered[start:end]

    def tail_lines(self, count: int = 25) -> list[str]:
        with self.lock:
            items = list(self.entries)[-max(1, count) :]
            return [item.text for item in items]

    def snapshot(self) -> dict[str, object]:
        with self.lock:
            return {
                "status": self.status,
                "url": self.url,
                "port": self.port,
                "server_pid": self.server_pid,
                "uptime": max(0, int(time.monotonic() - self.started_at)),
                "request_count": self.request_count,
                "warning_count": self.warning_count,
                "error_count": self.error_count,
                "follow": self.follow,
                "scroll_offset": self.scroll_offset,
                "filter_mode": self.filter_mode,
                "flash_message": self.flash_message if time.monotonic() < self.flash_until else "",
            }


def _format_uptime(seconds: int) -> str:
    mins, secs = divmod(seconds, 60)
    hours, mins = divmod(mins, 60)
    return f"{hours:02d}:{mins:02d}:{secs:02d}"


def _format_log_line(entry: LogEntry) -> Text:
    line = entry.text
    if entry.level == "system":
        return Text(line, style="bold magenta")
    if entry.level == "error":
        return Text(line, style="bold red")
    if entry.level == "warning":
        return Text(line, style="yellow")
    if entry.level == "access" and entry.status_code is not None:
        code = entry.status_code
        if code >= 500:
            code_style = "bold red"
        elif code >= 400:
            code_style = "yellow"
        elif code >= 300:
            code_style = "cyan"
        else:
            code_style = "green"
        text = Text()
        needle = f" {code}"
        pos = line.find(needle)
        if pos != -1:
            text.append(line[: pos + 1], style="bright_white")
            text.append(str(code), style=code_style)
            text.append(line[pos + 1 + len(str(code)) :], style="dim")
            return text
        return Text(line, style=code_style)
    if line.startswith("INFO:"):
        text = Text()
        text.append("INFO:", style="bold cyan")
        text.append(line[5:], style="white")
        return text
    return Text(line, style="white")


def _build_header(snap: dict[str, object], width: int) -> Panel:
    status = str(snap["status"])
    dot_map = {
        "building": ("◐ BUILDING", "bold yellow"),
        "starting": ("◐ STARTING", "bold cyan"),
        "running": ("● RUNNING", "bold green"),
        "stopping": ("○ STOPPING", "bold yellow"),
        "exited": ("■ EXITED", "bold red"),
    }
    badge, badge_style = dot_map.get(status, ("● " + status.upper(), "bold white"))

    header = Text(no_wrap=True, overflow="ellipsis")
    header.append(badge, style=badge_style)
    header.append("  ")
    header.append(str(snap["url"]), style="bold bright_white")

    if width >= 58:
        header.append("  │  ", style="dim")
        header.append(f"up {_format_uptime(int(snap['uptime']))}", style="cyan")
        pid = snap["server_pid"]
        if pid is not None and width >= 72:
            header.append(f" · pid {pid}", style="dim")

    if width >= 84:
        header.append("  │  ", style="dim")
        header.append(f"reqs:{snap['request_count']}", style="green")
        warn_count = int(snap["warning_count"])
        err_count = int(snap["error_count"])
        header.append(f" warn:{warn_count}", style="yellow" if warn_count else "dim")
        header.append(f" err:{err_count}", style="bold red" if err_count else "dim")

    filter_mode = str(snap["filter_mode"])
    if filter_mode != "all" and width >= 50:
        header.append(f"  [filter:{filter_mode}]", style="bold magenta")

    if width >= 44:
        header.append("  ")
        if snap["follow"]:
            header.append("FOLLOW", style="bold black on green")
        else:
            header.append(f"PAUSED ↓{snap['scroll_offset']}", style="bold black on yellow")

    return Panel(
        header,
        box=box.ROUNDED,
        border_style="cyan" if status != "exited" else "red",
        padding=(0, 1),
    )


def _build_logs_view(state: TuiState, *, width: int, height: int) -> RenderableType:
    viewport_rows = max(1, height)
    wrap_width = max(16, width)
    entries = state.visible_slice(viewport_rows)

    if not entries:
        snap = state.snapshot()
        empty = Text()
        empty.append(
            "Waiting for server logs…" if snap["filter_mode"] == "all" else f"No log lines matching filter '{snap['filter_mode']}'.",
            style="dim",
        )
        return empty

    visual_lines: list[Text] = []
    temp_console = Console(width=wrap_width, color_system=None)
    for entry in reversed(entries):
        formatted = _format_log_line(entry)
        wrapped = formatted.wrap(temp_console, wrap_width, overflow="fold")
        if not wrapped:
            wrapped_lines = [Text("")]
        else:
            wrapped_lines = list(wrapped)
        for line in reversed(wrapped_lines):
            visual_lines.append(line)
            if len(visual_lines) >= viewport_rows:
                break
        if len(visual_lines) >= viewport_rows:
            break

    visual_lines.reverse()
    out = Text()
    for idx, line in enumerate(visual_lines):
        if idx:
            out.append("\n")
        out.append_text(line)
    return out


def _build_footer(snap: dict[str, object], width: int) -> Text:
    if width >= 92:
        legend = "q/Ctrl+C quit · o open · ↑/↓/PgUp/PgDn scroll · g/G top/end · f follow · l filter · c clear"
    elif width >= 62:
        legend = "q quit · o open · ↑/↓ scroll · f follow · l filter · c clear"
    else:
        legend = "q quit · o open · ↑/↓ · f · l · c"

    flash = str(snap.get("flash_message") or "")
    footer = Text(no_wrap=True, overflow="ellipsis", style="bright_white on grey15")
    if flash:
        avail = max(10, width - len(flash) - 3)
        trimmed = legend[:avail]
        pad = max(1, width - len(trimmed) - len(flash))
        footer.append(trimmed)
        footer.append(" " * pad)
        footer.append(flash, style="bold green on grey15")
    else:
        footer.append(legend)
        if len(legend) < width:
            footer.append(" " * (width - len(legend)))
    return footer


def render_screen(state: TuiState, *, width: int, height: int) -> Layout:
    """Render the full-screen TUI layout for the given terminal dimensions."""
    safe_w = max(24, width)
    safe_h = max(6, height)
    header_h = 3
    footer_h = 1
    body_h = max(1, safe_h - header_h - footer_h)

    snap = state.snapshot()
    root = Layout(name="root")
    root.split_column(
        Layout(_build_header(snap, safe_w), name="header", size=header_h),
        Layout(_build_logs_view(state, width=safe_w, height=body_h), name="logs", ratio=1),
        Layout(_build_footer(snap, safe_w), name="footer", size=footer_h),
    )
    return root


class _KeyReader:
    """Cross-platform non-blocking single-key and arrow/page key reader."""

    def __init__(self) -> None:
        self._fd: int | None = None
        self._old_attrs: list[object] | None = None

    def __enter__(self) -> _KeyReader:
        if os.name == "posix" and sys.stdin.isatty():
            try:
                import termios
                import tty

                self._fd = sys.stdin.fileno()
                self._old_attrs = termios.tcgetattr(self._fd)
                tty.setcbreak(self._fd)
            except (OSError, ImportError):
                self._fd = None
                self._old_attrs = None
        return self

    def __exit__(self, *_args: object) -> None:
        if os.name == "posix" and self._fd is not None and self._old_attrs is not None:
            try:
                import termios

                termios.tcsetattr(self._fd, termios.TCSADRAIN, self._old_attrs)
            except (OSError, ImportError):
                pass
        self._fd = None
        self._old_attrs = None

    def read_key(self, timeout: float = 0.05) -> str | None:
        if os.name == "nt":
            try:
                import msvcrt
            except ImportError:
                time.sleep(timeout)
                return None
            deadline = time.monotonic() + timeout
            while time.monotonic() < deadline:
                if msvcrt.kbhit():
                    ch = msvcrt.getwch()
                    if ch in ("\x00", "\xe0"):
                        ext = msvcrt.getwch()
                        return {
                            "H": "UP",
                            "P": "DOWN",
                            "I": "PGUP",
                            "Q": "PGDN",
                            "G": "HOME",
                            "O": "END",
                        }.get(ext)
                    return ch
                time.sleep(0.01)
            return None

        if self._fd is None:
            time.sleep(timeout)
            return None

        ready, _, _ = select.select([self._fd], [], [], timeout)
        if not ready:
            return None
        first = os.read(self._fd, 1)
        if not first:
            return None
        if first != b"\x1b":
            return first.decode("utf-8", errors="ignore")

        seq = b""
        for _ in range(5):
            more, _, _ = select.select([self._fd], [], [], 0.015)
            if not more:
                break
            ch = os.read(self._fd, 1)
            if not ch:
                break
            seq += ch
            if seq in (b"[A", b"[B", b"[H", b"[F", b"[5~", b"[6~"):
                break
        return {
            b"[A": "UP",
            b"[B": "DOWN",
            b"[5~": "PGUP",
            b"[6~": "PGDN",
            b"[H": "HOME",
            b"[F": "END",
        }.get(seq)


def _stream_process_output(
    process: subprocess.Popen[str],
    state: TuiState,
    log_file,
    log_lock: threading.Lock,
) -> None:
    if process.stdout is None:
        return
    try:
        for line in iter(process.stdout.readline, ""):
            state.append_line(line)
            with log_lock:
                log_file.write(line)
                log_file.flush()
    except ValueError:
        pass
    finally:
        try:
            process.stdout.close()
        except OSError:
            pass


def _terminate_process(process: subprocess.Popen[str] | None) -> None:
    if process is None or process.poll() is not None:
        return
    try:
        process.terminate()
    except OSError:
        return
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        try:
            process.kill()
            process.wait(timeout=2)
        except OSError:
            pass


def _handle_key(key: str, state: TuiState, stop_event: threading.Event, open_browser: Callable[[str], None]) -> None:
    if key in ("q", "Q"):
        state.status = "stopping"
        stop_event.set()
    elif key in ("o", "O"):
        open_browser(state.url)
        state.set_flash("Opened in browser")
    elif key in ("f", "F"):
        if state.follow:
            state.follow = False
            state.set_flash("Follow OFF")
        else:
            state.jump_bottom()
            state.set_flash("Follow ON")
    elif key in ("l", "L"):
        mode = state.cycle_filter()
        state.set_flash(f"Filter: {mode}")
    elif key in ("c", "C"):
        state.clear()
        state.set_flash("Cleared")
    elif key in ("UP", "k"):
        state.scroll_up(1)
    elif key in ("DOWN", "j"):
        state.scroll_down(1)
    elif key == "PGUP":
        state.scroll_up(max(1, state.page_rows - 2))
    elif key == "PGDN":
        state.scroll_down(max(1, state.page_rows - 2))
    elif key in ("HOME", "g"):
        state.jump_top()
    elif key in ("END", "G"):
        state.jump_bottom()


def run_tui(
    *,
    server_cmd: list[str],
    url: str,
    port: int,
    cwd: Path,
    log_path: Path,
    no_open: bool,
    health_check: Callable[[str], bool],
    open_browser: Callable[[str], None],
    write_session: Callable[[int, str, int | None], None],
    clear_session: Callable[[int], None],
    build_commands: list[list[str]] | None = None,
    build_cwd: Path | None = None,
) -> int:
    """Run optional frontend build and uvicorn server inside a fullscreen TUI."""
    state = TuiState(
        url=url,
        port=port,
        status="building" if build_commands else "starting",
    )
    log_path.parent.mkdir(parents=True, exist_ok=True)
    stop_event = threading.Event()
    log_lock = threading.Lock()
    console = Console()

    prev_sigint = signal.getsignal(signal.SIGINT)
    prev_sigterm = signal.getsignal(signal.SIGTERM) if hasattr(signal, "SIGTERM") else None

    def _on_signal(_signum: int, _frame: object) -> None:
        state.status = "stopping"
        stop_event.set()

    signal.signal(signal.SIGINT, _on_signal)
    if prev_sigterm is not None:
        signal.signal(signal.SIGTERM, _on_signal)

    exit_code = 0
    failed_unexpectedly = False
    active_process: subprocess.Popen[str] | None = None

    try:
        with (
            log_path.open("a", encoding="utf-8", errors="replace") as log_file,
            Live(
                render_screen(state, width=console.size.width, height=console.size.height),
                console=console,
                screen=True,
                auto_refresh=False,
            ) as live,
            _KeyReader() as keys,
        ):
            def _redraw() -> None:
                size = console.size
                live.update(render_screen(state, width=size.width, height=size.height), refresh=True)

            if build_commands:
                state.append_line("[crispy] Building frontend/dist...")
                _redraw()
                for cmd in build_commands:
                    if stop_event.is_set():
                        break
                    proc = subprocess.Popen(
                        cmd,
                        cwd=build_cwd or cwd,
                        stdin=subprocess.DEVNULL,
                        stdout=subprocess.PIPE,
                        stderr=subprocess.STDOUT,
                        text=True,
                        bufsize=1,
                    )
                    active_process = proc
                    reader = threading.Thread(
                        target=_stream_process_output,
                        args=(proc, state, log_file, log_lock),
                        daemon=True,
                    )
                    reader.start()
                    while proc.poll() is None and not stop_event.is_set():
                        key = keys.read_key(0.05)
                        if key is not None:
                            _handle_key(key, state, stop_event, open_browser)
                        _redraw()
                    if stop_event.is_set():
                        _terminate_process(proc)
                        reader.join(timeout=1)
                        break
                    reader.join(timeout=2)
                    if proc.returncode != 0:
                        state.status = "exited"
                        exit_code = proc.returncode or 1
                        failed_unexpectedly = True
                        _redraw()
                        break
                active_process = None

            if not stop_event.is_set() and not failed_unexpectedly:
                state.status = "starting"
                state.append_line(f"[crispy] Starting workbench at {url}")
                _redraw()

                env = dict(os.environ)
                env["PYTHONUNBUFFERED"] = "1"
                server_proc = subprocess.Popen(
                    server_cmd,
                    cwd=cwd,
                    env=env,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    bufsize=1,
                )
                active_process = server_proc
                state.server_pid = server_proc.pid
                write_session(os.getpid(), url, server_proc.pid)

                reader = threading.Thread(
                    target=_stream_process_output,
                    args=(server_proc, state, log_file, log_lock),
                    daemon=True,
                )
                reader.start()

                def _probe_ready() -> None:
                    deadline = time.monotonic() + 120
                    while not stop_event.is_set() and server_proc.poll() is None and time.monotonic() < deadline:
                        if health_check(url):
                            state.status = "running"
                            if not no_open:
                                open_browser(url)
                            return
                        stop_event.wait(0.35)

                threading.Thread(target=_probe_ready, daemon=True).start()

                while not stop_event.is_set():
                    rc = server_proc.poll()
                    if rc is not None:
                        reader.join(timeout=1)
                        state.status = "exited"
                        exit_code = rc
                        failed_unexpectedly = True
                        _redraw()
                        break
                    key = keys.read_key(0.05)
                    if key is not None:
                        _handle_key(key, state, stop_event, open_browser)
                    _redraw()

                if stop_event.is_set():
                    state.status = "stopping"
                    _redraw()
                    _terminate_process(server_proc)
                    reader.join(timeout=1)
                active_process = None
    finally:
        _terminate_process(active_process)
        clear_session(os.getpid())
        signal.signal(signal.SIGINT, prev_sigint)
        if prev_sigterm is not None:
            signal.signal(signal.SIGTERM, prev_sigterm)

    if failed_unexpectedly and not stop_event.is_set():
        tail = "\n".join(state.tail_lines(25))
        if tail:
            print(f"Crispy exited unexpectedly (code {exit_code}). Recent logs:\n{tail}", file=sys.stderr)
        else:
            print(f"Crispy exited unexpectedly (code {exit_code}).", file=sys.stderr)
        return exit_code or 1

    print("Crispy stopped.")
    return 0
