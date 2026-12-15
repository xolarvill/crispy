from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select

from app.agents.personas import ensure_default_personas
from app.api.routes import router
from app.api.brand_creatives import router as brand_creatives_router
from app.api.brand_vi import router as brand_vi_router
from app.api.boards import router as boards_router
from app.api.inspirations import router as inspirations_router
from app.api.media_models import router as media_models_router
from app.api.reusable_assets import router as reusable_assets_router
from app.api.video import router as video_router
from app.core.config import get_settings
from app.data.models import Workspace
from app.data.session import SessionLocal, init_db
from app.i18n import LegacyLocaleMiddleware, i18n_script
from app.orchestrator.research_worker import research_worker
from app.orchestrator.worker import worker

logger = logging.getLogger(__name__)


async def _auto_sync_loop() -> None:
    """Check all workspaces every 60s and trigger auto-sync for configured platforms."""
    while True:
        await asyncio.sleep(60)
        db = SessionLocal()
        try:
            workspaces = db.scalars(select(Workspace)).all()
            now = datetime.now(UTC)
            for ws in workspaces:
                if ws.shopify_auto_sync_minutes > 0:
                    last = ws.shopify_last_sync_at
                    if last is None or (now - last).total_seconds() >= ws.shopify_auto_sync_minutes * 60:
                        try:
                            from app.integrations.sync_service import sync_shopify

                            project = ws.projects[0] if ws.projects else None
                            if project:
                                await sync_shopify(db, workspace_name=ws.name, project_name=project.name)
                                ws.shopify_last_sync_at = now
                                db.commit()
                                logger.info("Auto-sync shopify for %s OK", ws.name)
                        except Exception as exc:
                            logger.warning("Auto-sync shopify for %s failed: %s", ws.name, exc)
                if ws.meta_auto_sync_minutes > 0:
                    last = ws.meta_last_sync_at
                    if last is None or (now - last).total_seconds() >= ws.meta_auto_sync_minutes * 60:
                        try:
                            from app.integrations.sync_service import sync_meta

                            project = ws.projects[0] if ws.projects else None
                            if project:
                                await sync_meta(db, workspace_name=ws.name, project_name=project.name)
                                ws.meta_last_sync_at = now
                                db.commit()
                                logger.info("Auto-sync meta for %s OK", ws.name)
                        except Exception as exc:
                            logger.warning("Auto-sync meta for %s failed: %s", ws.name, exc)
        except Exception as exc:
            logger.exception("Auto-sync loop error: %s", exc)
        finally:
            db.close()


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings = get_settings()
    init_db()
    from app.services.video_rendering import recover_jobs
    with SessionLocal() as db:
        recover_jobs(db)
    ensure_default_personas()
    from app.data.session import backup_database
    backup_path = backup_database()
    if backup_path:
        print(f"[crispy] Database backed up to {backup_path}")
    if settings.enable_worker:
        logger.warning(
            "Legacy PipelineWorker started via CRISPY_ENABLE_WORKER=true "
            "(frozen/deprecated per ADR-0001; use harness-first crispy-workbench MCP instead)."
        )
        await worker.start()
    if settings.enable_research_worker:
        await research_worker.start()
    auto_sync_task = asyncio.create_task(_auto_sync_loop())
    try:
        yield
    finally:
        auto_sync_task.cancel()
        if settings.enable_research_worker:
            await research_worker.stop()
        if settings.enable_worker:
            await worker.stop()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title=settings.app_name, debug=settings.debug, lifespan=lifespan)
    app.add_middleware(LegacyLocaleMiddleware)
    app.mount("/static", StaticFiles(directory=Path(__file__).parent / "static"), name="static")

    @app.get("/favicon.svg", include_in_schema=False)
    def favicon():
        from fastapi.responses import FileResponse, JSONResponse
        root = Path(__file__).resolve().parent.parent
        for candidate in (
            root / "frontend" / "dist" / "favicon.svg",
            root / "frontend" / "public" / "favicon.svg",
            Path(__file__).resolve().parent / "static" / "crispy-mark.svg",
        ):
            if candidate.is_file():
                return FileResponse(candidate, media_type="image/svg+xml")
        return JSONResponse({"detail": "Not Found"}, status_code=404)

    @app.get("/dashboard/i18n.js", include_in_schema=False)
    def dashboard_i18n() -> Response:
        return Response(
            content=i18n_script(),
            media_type="application/javascript",
            headers={"Cache-Control": "no-cache"},
        )

    # Production SPA: `frontend/dist` is served from the same origin as the API, so the
    # built bundle's `/api/...` calls need the same prefix strip the dev proxy performs.
    # Datasets, docs, and pairing pages above still win because they register first.
    frontend_dist = Path(__file__).resolve().parent.parent / "frontend" / "dist"
    if (frontend_dist / "index.html").is_file():
        from fastapi import Request

        @app.middleware("http")
        async def strip_api_prefix(request: Request, call_next):
            path = request.scope.get("path", "")
            if path == "/api" or path.startswith("/api/"):
                request.scope["path"] = path[len("/api"):] or "/"
                raw = request.scope.get("raw_path", b"")
                if raw.startswith(b"/api"):
                    request.scope["raw_path"] = raw[len(b"/api"):] or b"/"
            return await call_next(request)

        from fastapi.responses import FileResponse, JSONResponse

        if (frontend_dist / "assets").is_dir():
            app.mount("/assets", StaticFiles(directory=frontend_dist / "assets"), name="spa-assets")

        def _spa_page(spa_path: str):
            if spa_path:
                candidate = (frontend_dist / spa_path).resolve()
                if candidate.is_relative_to(frontend_dist) and candidate.is_file():
                    return FileResponse(candidate)
                if "." in spa_path.rsplit("/", 1)[-1]:
                    return JSONResponse({"detail": "Not Found"}, status_code=404)
            # Client-side route (e.g. /#/tasks): hand back the app shell.
            return FileResponse(frontend_dist / "index.html", media_type="text/html")

        # "/" must precede the router's legacy Jinja root (routes match by insertion order).
        @app.get("/", include_in_schema=False)
        def spa_root():
            return _spa_page("")

    app.include_router(router)
    app.include_router(brand_creatives_router)
    app.include_router(brand_vi_router)
    app.include_router(boards_router)
    app.include_router(inspirations_router)
    app.include_router(media_models_router)
    app.include_router(reusable_assets_router)
    app.include_router(video_router)

    return app


app = create_app()
