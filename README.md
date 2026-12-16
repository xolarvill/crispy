<div align="center">

# Crispy

**Human–agent collaborative media & social workbench — hybrid Web Whiteboard, shared context, progress tracking, human-in-the-loop and AGI.**

[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-blue.svg)](pyproject.toml)
[![MCP](https://img.shields.io/badge/MCP-workbench%20%7C%20board%20%7C%20video-143c30.svg)](docs/workbench-mcp.md)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-green.svg)](LICENSE)

[English](README.md) · [中文](README.zh-CN.md)

[Why Crispy](#why-crispy) · [Core capabilities](#core-capabilities) · [Connect your agent](#connect-your-agent) · [Quick start](#quick-start) · [Docs](#docs)

</div>

## Why Crispy

**crispy** is a human–agent collaboration platform for **targeted media asset production and social media management**, built around shared context, live progress tracking, and human-in-the-loop review.

Instead of burying creative work in long text chats, Crispy moves collaboration onto a **hybrid Web Whiteboard**. Your agent works alongside you like a hands-on creative partner ("cyber designer") — pinning drafts, contact sheets, callouts, and questions directly on the canvas while you circle edits, trigger targeted redraws, cut videos, and steer publishing in one workspace.

## Core capabilities

- **Hybrid Web Whiteboard & Visual Studio**: Server-authoritative canvas (`tldraw` instruction board) with numbered marks, region callouts, and revertable revisions, paired with a Konva artwork studio and a local timeline video editor (FFmpeg export & contact-sheet review).
- **Shared Context & Inspiration**: Shop-scoped product/competitor research, reusable strategy memory (`GmMemory`), and a multi-media **Inspiration Library** with local asset archival.
- **Progress Tracking & Human-in-the-Loop**: Multi-stage creative runs with live status, approval gates (`manual` / `semi_auto` / `full_auto`), board revision diffs, and a redraw-claim loop (*"whoever produced it redraws it"*).
- **Social Media Management**: Content calendar and scheduling, shop/campaign performance summaries, channel integrations (Shopify, Meta, Notion), and repository-local marketing playbooks.

## Connect your agent

Configure `crispy-workbench` once in Antigravity, Codex, Claude Code, or any MCP client to collaborate across runs, the shared Web Whiteboard, 3-tier image generation/redraws, and the Inspiration Library:

```json
{
  "mcpServers": {
    "crispy-workbench": {
      "command": "uv",
      "args": ["run", "--directory", "/path/to/crispy", "python", "-m", "app.mcp.workbench", "--actor", "antigravity"]
    }
  }
}
```

See [Workbench MCP](docs/workbench-mcp.md), [Agent Board Tools (`boardwright`)](docs/agent-board-tools.md), and [Local Video Editor (`videowright`)](docs/video-editor.md) for tool contracts.

## Quick start

Requires **Python 3.11+**, **uv**, and **Node.js with pnpm** (plus **FFmpeg** on `PATH` for local MP4 export).

```bash
git clone --branch workbench/main https://github.com/xolarvill/crispy.git
cd crispy
uv sync
```

```bash
cd frontend && pnpm install --frozen-lockfile && pnpm run build && cd ..   # once, or after frontend changes
./crispy                                          # API + web workbench on http://127.0.0.1:8849
```

`./crispy` runs the API and the built workbench in a fullscreen TUI on the terminal, streams the server logs live, and stays up until you press `q` or Ctrl+C (pass `--plain` for raw terminal output without the TUI). `./crispy stop` stops a background instance; pass `--detach` to run in the background instead, with logs written to `.crispy-runtime/server.log`. If `frontend/dist` is missing and Node is installed, the launcher builds it first.

For frontend development with hot reload, use the two-terminal flow instead: `uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8000` and `cd frontend && pnpm run dev -- --port 5174`.

Explore immediately with demo data at [Demo Mode](http://127.0.0.1:8849/?mode=demo#/tasks) (no API keys required), or switch to [Live Mode](http://127.0.0.1:8849/?mode=live#/tasks) to use your local SQLite database and configured providers. Crispy is currently a single-user local app with no authentication — keep local instances private.

| Integration | Environment variables (set before starting the API) |
| :--- | :--- |
| LLM / Image / Video | `CRISPY_API_KEY_OPENAI`, `CRISPY_API_KEY_DEEPSEEK`, `CRISPY_API_KEY_KIMI` |
| Web Research | `CRISPY_API_KEY_TAVILY`, `CRISPY_API_KEY_FIRECRAWL` |
| Commerce & Ads | `CRISPY_API_KEY_SHOPIFY`, `CRISPY_API_KEY_SHOPIFY_DOMAIN`, `CRISPY_API_KEY_META`, `CRISPY_API_KEY_META_ACCOUNT` |
| Publishing Sync | `CRISPY_API_KEY_NOTION`, `CRISPY_API_KEY_NOTION_DATABASE` |

## Docs

[Agent Guide](agents.md) · [Workbench MCP](docs/workbench-mcp.md) · [Board Tools](docs/agent-board-tools.md) · [Video Editor](docs/video-editor.md) · [Marketing Skills](skills/README.md) · [Product Direction](PRODUCT.md) · [Design System](DESIGN.md) · [Legacy Dashboard](docs/legacy-dashboard.md) · [AGPL-3.0](LICENSE)

## Credits

- **Canvas & Interface**: [tldraw SDK](https://tldraw.dev/) ([license](https://github.com/tldraw/tldraw/blob/main/LICENSE.md)), [Konva](https://konvajs.org/), [React](https://react.dev/), [Vite](https://vite.dev/), [Tailwind CSS](https://tailwindcss.com/), [Radix UI](https://www.radix-ui.com/), [shadcn/ui](https://ui.shadcn.com/), [Aceternity UI](https://ui.aceternity.com/), [Motion](https://motion.dev/), and [Lucide](https://lucide.dev/).
- **Video, Backend & MCP**: [Twick](https://github.com/ncounterspecialist/twick), [FFmpeg](https://ffmpeg.org/), [Pillow](https://python-pillow.org/), [ffmpeg-skill](third_party/media/ffmpeg-skill/UPSTREAM.md), [FastAPI](https://fastapi.tiangolo.com/), [SQLAlchemy](https://www.sqlalchemy.org/), [CrewAI](https://github.com/crewAIInc/crewAI), and [MCP Python SDK](https://github.com/modelcontextprotocol/python-sdk).
- **Local Marketing Methods**: Anthropic [Knowledge Work Plugins](https://github.com/anthropics/knowledge-work-plugins), [Marketing Skills](https://github.com/coreyhaines31/marketingskills), [Social Media Skills](https://github.com/blacktwist/social-media-skills), and [Resend Skills](https://github.com/resend/resend-skills) (see [source inventory](docs/local-skills-inventory.json)).
