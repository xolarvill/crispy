@echo off
rem Crispy workbench: crispy.bat [--detach] [--no-open] [--port N] | crispy.bat stop
rem Runs in the foreground and streams logs until Ctrl+C unless --detach is given.
cd /d "%~dp0"
uv run python scripts/launch_crispy.py %*
