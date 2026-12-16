<div align="center">

# crispy

**人机协作媒体创作与社媒管理工作台 —— 混合 Web 白板、信息共享、进度追踪、Human-in-the-Loop与持续增长。**

[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-blue.svg)](pyproject.toml)
[![MCP](https://img.shields.io/badge/MCP-workbench%20%7C%20board%20%7C%20video-143c30.svg)](docs/workbench-mcp.md)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-green.svg)](LICENSE)

[English](README.md) · [中文](README.zh-CN.md)

[定位](#为什么选择-crispy) · [核心能力](#核心能力) · [接入 Agent](#接入你的-agent) · [快速启动](#快速启动) · [文档](#文档)

</div>

## 为什么选择 Crispy

**crispy** 是一个面向**针对性媒体素材制作与社媒管理**的人机协作平台，围绕信息共享、进度追踪与 Human-in-the-Loop（人在回路）审核构建。

它把人与 Agent 的协作从冗长的纯文字对话搬到了**混合 Web 白板**上：Agent 不再只是生成大段文本，而是像一位随时在线的**赛博美工**搭档——在共享画布上钉图、拼对比表、打局部批注、提出阻塞问题；你则可以直接在图上圈改、发起局部重绘、剪辑视频并统筹社媒排期。

## 核心能力

- **混合 Web 白板与视觉工作台**：服务端权威画布（`tldraw` 指令白板），支持编号徽标、局部区域批注与可回滚版本；配套 Konva 平面排版工作室与本地时间线视频剪辑器（FFmpeg 导出与拼接图质检）。
- **信息共享与灵感库**：按店铺隔离的产品与竞品调研、可复用的策略记忆（`GmMemory`），以及支持多图文/视频本地归档的**灵感库**。
- **进度追踪与 Human-in-the-Loop**：多阶段创作任务实时追踪、灵活的审批闸门（`manual` / `semi_auto` / `full_auto`）、白板版本对比，以及「谁出图谁重绘」的重绘认领闭环。
- **社媒管理闭环**：内容日历与排期管理、店铺/项目效果数据摘要、渠道集成（Shopify、Meta、Notion），以及仓库内置营销方法手册。

## 接入你的 Agent

在 Antigravity、Codex、Claude Code 或其他 MCP 客户端配置一次 `crispy-workbench`，即可跨任务协作操作共享 Web 白板、三层生图/重绘流程与灵感库：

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

工具契约详见 [Workbench MCP](docs/workbench-mcp.md)、[白板工具 (`boardwright`)](docs/agent-board-tools.md) 与 [本地视频剪辑 (`videowright`)](docs/video-editor.md)。

## 快速启动

需要 **Python 3.11+**、**uv** 和 **Node.js（含 pnpm）**（如需本地导出 MP4，另需 `PATH` 中有 **FFmpeg**）。

```bash
git clone --branch workbench/main https://github.com/xolarvill/crispy.git
cd crispy
uv sync
```

```bash
cd frontend && pnpm install --frozen-lockfile && pnpm run build && cd ..   # 只需一次，前端改动后再执行
./crispy                                          # API 与 Web 工作台同端口运行：http://127.0.0.1:8849
```

`./crispy` 在当前终端以全屏 TUI 同时启动 API 与构建好的工作台，实时滚动输出服务日志，按 `q` 或 Ctrl+C 停止（加 `--plain` 可改为普通终端日志输出）；`./crispy stop` 可关闭后台实例，加 `--detach` 则改为后台运行（日志位于 `.crispy-runtime/server.log`）。若 `frontend/dist` 缺失且已安装 Node，启动器会先自动构建。

需要前端热更新开发时，仍可使用双终端方式：`uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8000` 与 `cd frontend && pnpm run dev -- --port 5174`。

无需配置密钥即可在[演示模式](http://127.0.0.1:8849/?mode=demo#/tasks)体验完整界面；切换至[本地 API 模式](http://127.0.0.1:8849/?mode=live#/tasks)即可连接本地 SQLite 与模型供应商。Crispy 当前为无鉴权的单用户本地应用，请保持本地实例私有。

| 集成 | 环境变量（启动 API 前配置） |
| :--- | :--- |
| 模型 / 生图 / 视频 | `CRISPY_API_KEY_OPENAI`、`CRISPY_API_KEY_DEEPSEEK`、`CRISPY_API_KEY_KIMI` |
| 网络调研 | `CRISPY_API_KEY_TAVILY`、`CRISPY_API_KEY_FIRECRAWL` |
| 电商与投放 | `CRISPY_API_KEY_SHOPIFY`、`CRISPY_API_KEY_SHOPIFY_DOMAIN`、`CRISPY_API_KEY_META`、`CRISPY_API_KEY_META_ACCOUNT` |
| 排期同步 | `CRISPY_API_KEY_NOTION`、`CRISPY_API_KEY_NOTION_DATABASE` |

## 文档

[Agent 协作指南](agents.md) · [Workbench MCP](docs/workbench-mcp.md) · [白板工具](docs/agent-board-tools.md) · [视频剪辑](docs/video-editor.md) · [营销方法](skills/README.md) · [产品方向](PRODUCT.md) · [设计系统](DESIGN.md) · [旧版 Dashboard](docs/legacy-dashboard.md) · [AGPL-3.0 协议](LICENSE)

## 致谢

- **画布与界面**：[tldraw SDK](https://tldraw.dev/)（[许可协议](https://github.com/tldraw/tldraw/blob/main/LICENSE.md)）、[Konva](https://konvajs.org/)、[React](https://react.dev/)、[Vite](https://vite.dev/)、[Tailwind CSS](https://tailwindcss.com/)、[Radix UI](https://www.radix-ui.com/)、[shadcn/ui](https://ui.shadcn.com/)、[Aceternity UI](https://ui.aceternity.com/)、[Motion](https://motion.dev/) 与 [Lucide](https://lucide.dev/)。
- **视频、后端与 MCP**：[Twick](https://github.com/ncounterspecialist/twick)、[FFmpeg](https://ffmpeg.org/)、[Pillow](https://python-pillow.org/)、[ffmpeg-skill](third_party/media/ffmpeg-skill/UPSTREAM.md)、[FastAPI](https://fastapi.tiangolo.com/)、[SQLAlchemy](https://www.sqlalchemy.org/)、[CrewAI](https://github.com/crewAIInc/crewAI) 与 [MCP Python SDK](https://github.com/modelcontextprotocol/python-sdk)。
- **本地营销方法**：Anthropic [Knowledge Work Plugins](https://github.com/anthropics/knowledge-work-plugins)、[Marketing Skills](https://github.com/coreyhaines31/marketingskills)、[Social Media Skills](https://github.com/blacktwist/social-media-skills) 与 [Resend Skills](https://github.com/resend/resend-skills)（详见[来源清单](docs/local-skills-inventory.json)）。
