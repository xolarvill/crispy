@echo off
rem Crispy workbench: crispy.bat [--detach] [--plain] [--no-open] [--port N] | crispy.bat stop
rem Runs in a fullscreen TUI with streaming logs until q/Ctrl+C unless --plain or --detach is given.
cd /d "%~dp0"
uv run python scripts/launch_crispy.py %*
