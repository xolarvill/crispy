from __future__ import annotations

from rich.console import Console

from scripts.crispy_tui import TuiState, render_screen, strip_ansi


def test_strip_ansi_and_classification_counters() -> None:
    assert strip_ansi("\x1b[32mINFO:\x1b[0m     Started server\r\n") == "INFO:     Started server"

    state = TuiState(url="http://127.0.0.1:8849", port=8849, status="running")
    e_sys = state.append_line("[crispy] Building frontend/dist...")
    e_ok = state.append_line('INFO:     127.0.0.1:50001 - "GET /tasks HTTP/1.1" 200 OK')
    e_404 = state.append_line('INFO:     127.0.0.1:50002 - "GET /missing HTTP/1.1" 404 Not Found')
    e_500 = state.append_line('INFO:     127.0.0.1:50003 - "POST /runs HTTP/1.1" 500 Internal Server Error')
    e_warn = state.append_line("WARNING:  Slow query detected")
    e_err = state.append_line("ERROR:    Exception in ASGI application")

    assert e_sys.level == "system"
    assert (e_ok.level, e_ok.status_code) == ("access", 200)
    assert (e_404.level, e_404.status_code) == ("access", 404)
    assert (e_500.level, e_500.status_code) == ("access", 500)
    assert e_warn.level == "warning"
    assert e_err.level == "error"

    assert state.request_count == 3
    assert state.warning_count == 1
    assert state.error_count == 1


def test_scrolling_follow_filter_and_clear() -> None:
    state = TuiState(url="http://127.0.0.1:8849", port=8849)
    for i in range(1, 21):
        state.append_line(f"INFO:     line {i}")
    state.page_rows = 5

    # Following bottom shows last 5 lines
    assert [e.text for e in state.visible_slice(5)] == [f"INFO:     line {i}" for i in range(16, 21)]

    # Scroll up pauses follow and moves viewport up
    state.scroll_up(3)
    assert state.follow is False
    assert state.scroll_offset == 3
    assert [e.text for e in state.visible_slice(5)] == [f"INFO:     line {i}" for i in range(13, 18)]

    # Incoming line while paused preserves reading position
    state.append_line("WARNING:  line 21")
    assert state.scroll_offset == 4
    assert [e.text for e in state.visible_slice(5)] == [f"INFO:     line {i}" for i in range(13, 18)]

    # Jump top and bottom
    state.jump_top()
    assert state.follow is False
    assert [e.text for e in state.visible_slice(5)] == [f"INFO:     line {i}" for i in range(1, 6)]

    state.scroll_down(2)
    assert [e.text for e in state.visible_slice(5)] == [f"INFO:     line {i}" for i in range(3, 8)]

    state.jump_bottom()
    assert state.follow is True
    assert state.scroll_offset == 0
    assert state.visible_slice(5)[-1].text == "WARNING:  line 21"

    # Filter cycling
    state.append_line("ERROR:    boom 22")
    assert state.cycle_filter() == "warn"
    assert [e.text for e in state.visible_slice(5)] == ["WARNING:  line 21", "ERROR:    boom 22"]
    assert state.cycle_filter() == "error"
    assert [e.text for e in state.visible_slice(5)] == ["ERROR:    boom 22"]
    assert state.cycle_filter() == "all"

    # Clear
    state.clear()
    assert state.visible_slice(5) == []
    assert state.follow is True


def test_render_screen_standard_and_compact_dimensions() -> None:
    state = TuiState(url="http://127.0.0.1:8849", port=8849, status="running")
    state.server_pid = 43210
    state.append_line("[crispy] Starting workbench at http://127.0.0.1:8849")
    state.append_line('INFO:     127.0.0.1:50001 - "GET /tasks HTTP/1.1" 200 OK')
    state.append_line("WARNING:  example warning " + ("x" * 90))
    state.set_flash("Follow ON")

    for width, height in ((100, 30), (40, 12)):
        console = Console(width=width, height=height, record=True, color_system=None)
        layout = render_screen(state, width=width, height=height)
        console.print(layout)
        output = console.export_text()
        assert "127.0.0.1:8849" in output
        assert "RUNNING" in output
        assert "quit" in output
