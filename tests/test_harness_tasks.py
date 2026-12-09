from __future__ import annotations

import io
from pathlib import Path

from PIL import Image
from sqlalchemy import create_engine, select, text

from app.data.models import InspirationItem, PipelineRun, StageTask
from app.data.session import SessionLocal, apply_runtime_migrations
from app.schemas.boards import BoardBriefField, BoardBriefNode, BoardFrameNode, BoardScene
from app.services.board_tools import BoardToolSession
from app.services.boards import compile_scene, save_board


def _png_bytes(color=(210, 120, 80)) -> bytes:
    img = Image.new("RGB", (96, 96), color)
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def test_task_code_backfill_migration(tmp_path: Path) -> None:
    db_path = tmp_path / "legacy.db"
    engine = create_engine(f"sqlite:///{db_path}")
    with engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE workspace (id VARCHAR(36) PRIMARY KEY, name VARCHAR(128) UNIQUE NOT NULL)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE project (id VARCHAR(36) PRIMARY KEY, workspace_id VARCHAR(36) NOT NULL, name VARCHAR(128) NOT NULL)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE product (id VARCHAR(36) PRIMARY KEY, project_id VARCHAR(36) NOT NULL, name VARCHAR(128) NOT NULL, product_code VARCHAR(128))"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE campaign (id VARCHAR(36) PRIMARY KEY, project_id VARCHAR(36) NOT NULL, name VARCHAR(128) NOT NULL)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE pipeline_run ("
                "id VARCHAR(36) PRIMARY KEY, "
                "workspace_id VARCHAR(36) NOT NULL, "
                "project_id VARCHAR(36) NOT NULL, "
                "product_id VARCHAR(36) NOT NULL, "
                "campaign_id VARCHAR(36) NOT NULL, "
                "status VARCHAR(32), "
                "product_code VARCHAR(128), "
                "created_at DATETIME)"
            )
        )
        conn.execute(text("CREATE TABLE stage_task (id VARCHAR(36) PRIMARY KEY, run_id VARCHAR(36), stage_name VARCHAR(32), status VARCHAR(32), priority INTEGER, max_retries INTEGER, created_at DATETIME)"))
        conn.execute(text("CREATE TABLE gm_memory (id VARCHAR(36) PRIMARY KEY)"))
        conn.execute(text("CREATE TABLE gm_reflection (id VARCHAR(36) PRIMARY KEY, target_scope VARCHAR(32), product_code VARCHAR(128), industry_code VARCHAR(128), run_id VARCHAR(36), reflection_type VARCHAR(32), created_at DATETIME)"))
        conn.execute(text("CREATE TABLE gm_policy_version (id VARCHAR(36) PRIMARY KEY, project_id VARCHAR(36), status VARCHAR(16), target_scope VARCHAR(32), product_code VARCHAR(128), industry_code VARCHAR(128), pipeline_mode VARCHAR(32), activated_at DATETIME)"))
        conn.execute(text("CREATE TABLE agent_api_config (id VARCHAR(36) PRIMARY KEY)"))
        conn.execute(text("CREATE TABLE run_variant (id VARCHAR(36) PRIMARY KEY, run_id VARCHAR(36), status VARCHAR(32))"))
        conn.execute(text("CREATE TABLE variant_asset (id VARCHAR(36) PRIMARY KEY, run_variant_id VARCHAR(36), run_id VARCHAR(36))"))
        conn.execute(text("CREATE TABLE variant_review (id VARCHAR(36) PRIMARY KEY, run_variant_id VARCHAR(36))"))
        conn.execute(text("CREATE TABLE variant_score (id VARCHAR(36) PRIMARY KEY, run_variant_id VARCHAR(36))"))
        conn.execute(text("CREATE TABLE integration_sync (id VARCHAR(36) PRIMARY KEY)"))
        conn.execute(text("CREATE TABLE content_schedule (id VARCHAR(36) PRIMARY KEY)"))
        conn.execute(text("CREATE TABLE inspiration_item (id VARCHAR(36) PRIMARY KEY)"))
        conn.execute(
            text(
                "INSERT INTO pipeline_run (id, workspace_id, project_id, product_id, campaign_id, status, product_code, created_at) "
                "VALUES ('r1', 'w1', 'p1', 'pr1', 'c1', 'draft', 'SKU-A', '2026-01-01 00:00:00'), "
                "('r2', 'w1', 'p1', 'pr1', 'c1', 'running', 'SKU-B', '2026-01-02 00:00:00')"
            )
        )

    apply_runtime_migrations(engine)
    with engine.connect() as conn:
        rows = conn.execute(
            text("SELECT id, task_code, title, task_mode FROM pipeline_run ORDER BY created_at ASC")
        ).fetchall()
    assert rows == [
        ("r1", "TSK-001", "SKU-A", "pipeline"),
        ("r2", "TSK-002", "SKU-B", "pipeline"),
    ]
    engine.dispose()


def test_brief_card_compile_and_board_tools(client) -> None:
    resp = client.post(
        "/tasks",
        json={
            "title": "Summer Drop Carousel",
            "template_key": "social_post",
            "goal": "Launch linen capsule on Instagram",
        },
    )
    assert resp.status_code == 201
    created = resp.json()
    task_code = created["task_code"]
    assert task_code == "TSK-001"
    assert len(created["board"]["brief_cards"]) == 4

    with SessionLocal() as db:
        run = db.get(PipelineRun, created["id"])
        assert run is not None
        assert run.task_mode == "harness"
        assert db.scalars(select(StageTask).where(StageTask.run_id == run.id)).all() == []

        human_card_id = created["board"]["brief_cards"][0]["node_id"]
        session = BoardToolSession(db, run, board_id=created["board"]["id"], actor="codex")

        # Human brief card must stay read-only to agents.
        denied = session.execute(
            "update_brief_card",
            {"node_id": human_card_id, "title": "Hijacked"},
        )
        assert denied.ok is False
        assert "read-only" in denied.error

        added = session.execute(
            "create_brief_card",
            {
                "section": "copy",
                "title": "Agent Copy Angles",
                "body": "Lead with breathable weave.",
                "fields": [{"label": "Hook", "value": "Stay cool in 95F"}],
            },
        )
        assert added.ok is True
        assert added.data["box"][2] == 400.0
        agent_card_id = added.data["id"]

        updated = session.execute(
            "update_brief_card",
            {
                "node_id": agent_card_id,
                "body": "Lead with breathable weave and effortless drape.",
            },
        )
        assert updated.ok is True
        assert "effortless drape" in updated.data["body"]

        search = session.execute("search_nodes", {"query": "breathable", "types": ["brief"]})
        assert search.ok is True
        assert search.data["count"] == 1

        session.commit(summary="Added copy angles brief card")
        db.commit()

    # Digest includes human brief cards and frames; compile_scene includes brief_cards.
    scene = BoardScene(
        version=1,
        goal="Summer Drop",
        items=[
            BoardFrameNode(
                id="f_test1",
                type="frame",
                title="Hero Layout",
                x=20,
                y=20,
                w=800,
                h=600,
                created_by="human",
            ),
            BoardBriefNode(
                id="br_test1",
                type="brief",
                parent="f_test1",
                section="deliverables",
                title="Output Spec",
                body="Deliver 3 clean options",
                fields=[BoardBriefField(label="Ratio", value="4:5")],
                created_by="human",
            ),
        ],
    )
    compiled = compile_scene(scene, 1)
    assert "Brief cards:" in compiled["digest"]
    assert "[deliverables] Output Spec" in compiled["digest"]
    assert "Ratio: 4:5" in compiled["digest"]
    assert "Frames:" in compiled["digest"]
    assert "Hero Layout" in compiled["digest"]
    assert len(compiled["brief_cards"]) == 1


def test_harness_task_crud_files_inspirations_and_code_lookup(client) -> None:
    tpl_resp = client.get("/tasks/templates")
    assert tpl_resp.status_code == 200
    assert [t["key"] for t in tpl_resp.json()] == [
        "blank",
        "social_post",
        "product_hero",
        "carousel",
        "short_video",
    ]

    create_resp = client.post(
        "/tasks",
        json={"title": "Linen Shirt Hero", "template_key": "product_hero"},
    )
    assert create_resp.status_code == 201
    task = create_resp.json()
    code = task["task_code"]
    assert code == "TSK-001"
    assert task["status"] == "draft"
    assert "get_task" in task["agent_prompt"]

    # Case-insensitive lookup via /tasks/{ref}, /runs/{ref}, and /runs/{ref}/board
    get_lower = client.get(f"/tasks/{code.lower()}")
    assert get_lower.status_code == 200
    assert get_lower.json()["id"] == task["id"]

    run_alias = client.get("/runs/tsk-1")
    assert run_alias.status_code == 200
    assert run_alias.json()["task_code"] == code

    board_alias = client.get(f"/runs/{code}/board")
    assert board_alias.status_code == 200
    assert len(board_alias.json()["compiled"]["brief_cards"]) == 3

    # Update status & title
    patch_resp = client.patch(
        f"/tasks/{code}",
        json={"title": "Linen Shirt Hero v2", "status": "ready"},
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["title"] == "Linen Shirt Hero v2"
    assert patch_resp.json()["status"] == "ready"

    # Upload reference image & verify it pins onto the board
    upload_resp = client.post(
        f"/tasks/{code}/files?pin_to_board=true&role=source",
        files=[("files", ("product.png", _png_bytes(), "image/png"))],
    )
    assert upload_resp.status_code == 200
    upload_data = upload_resp.json()
    assert len(upload_data["pinned"]) == 1

    # Attach an inspiration item onto the board
    with SessionLocal() as db:
        insp = InspirationItem(
            title="Editorial Studio Light",
            media_type="image",
            media_url="https://example.com/editorial-light.jpg",
            media_items=[{"media_type": "image", "media_url": "https://example.com/editorial-light.jpg", "poster_url": ""}],
            prompt="Warm natural side light",
            category="lighting",
        )
        db.add(insp)
        db.commit()
        db.refresh(insp)
        insp_id = insp.id

    attach_resp = client.post(f"/tasks/{code}/inspirations/{insp_id}?pin_to_board=true&role=style")
    assert attach_resp.status_code == 200
    assert len(attach_resp.json()["pinned"]) == 1

    refreshed = client.get(f"/tasks/{code}").json()
    assert len(refreshed["board"]["assets"]) == 2
    assert len(refreshed["media"]) == 2

    # List tasks with status/query filters
    list_resp = client.get("/tasks?status=ready&query=linen")
    assert list_resp.status_code == 200
    assert len(list_resp.json()) == 1
    assert list_resp.json()[0]["task_code"] == code

    # Selective multi-image inspiration attach + Reference Prompt brief card
    with SessionLocal() as db:
        multi_insp = InspirationItem(
            title="Carousel Reference Set",
            media_type="image",
            media_url="https://example.com/set-1.jpg",
            media_items=[
                {"media_type": "image", "media_url": "https://example.com/set-1.jpg", "poster_url": ""},
                {"media_type": "image", "media_url": "https://example.com/set-2.jpg", "poster_url": ""},
                {"media_type": "image", "media_url": "https://example.com/set-3.jpg", "poster_url": ""},
            ],
            prompt="Minimalist white desk, soft north window shadows, crisp typography header.",
            category="layout",
        )
        db.add(multi_insp)
        db.commit()
        db.refresh(multi_insp)
        multi_insp_id = multi_insp.id

    sel_resp = client.post(
        f"/tasks/{code}/inspirations/{multi_insp_id}",
        json={"media_indices": [1], "include_prompt": True, "pin_to_board": True, "role": "reference"},
    )
    assert sel_resp.status_code == 200
    sel_data = sel_resp.json()
    assert len(sel_data["attached"]) == 1
    assert sel_data["attached"][0]["uri"] == "https://example.com/set-2.jpg"
    assert len(sel_data["pinned"]) == 1
    assert sel_data["prompt_card_id"] is not None

    after_sel = client.get(f"/tasks/{code}").json()
    assert len(after_sel["media"]) == 3
    assert len(after_sel["board"]["assets"]) == 3
    prompt_cards = [c for c in after_sel["board"]["brief_cards"] if c["section"] == "references"]
    assert len(prompt_cards) == 1
    assert "Minimalist white desk" in prompt_cards[0]["body"]
    assert prompt_cards[0]["box"][2] == 400.0

    # Delete a task asset and verify it is removed from both media sidebar and board
    rm_resp = client.delete(
        f"/tasks/{code}/assets",
        params={"uri": "https://example.com/set-2.jpg", "remove_from_boards": "true"},
    )
    assert rm_resp.status_code == 200
    assert rm_resp.json()["deleted_artifacts"] >= 1
    assert rm_resp.json()["removed_board_nodes"] == 1

    after_rm = client.get(f"/tasks/{code}").json()
    uris_remaining = {m["uri"] for m in after_rm["media"]}
    assert "https://example.com/set-2.jpg" not in uris_remaining
    assert len(after_rm["board"]["assets"]) == 2

    # Delete task cleanly
    del_resp = client.delete(f"/tasks/{code}")
    assert del_resp.status_code == 200
    assert client.get(f"/tasks/{code}").status_code == 404


def test_all_templates_include_output_specs_and_compile_structured(client) -> None:
    tpl_resp = client.get("/tasks/templates")
    assert tpl_resp.status_code == 200
    templates = tpl_resp.json()
    assert len(templates) == 5

    for tpl in templates:
        card_widths = {float(c["w"]) for c in tpl["cards"]}
        assert card_widths == {400.0}, f"{tpl['key']} has mismatched card widths: {card_widths}"
        deliverables = [c for c in tpl["cards"] if c["section"] == "deliverables"]
        assert len(deliverables) == 1, f"{tpl['key']} missing deliverables card"
        labels = {f["label"] for f in deliverables[0]["fields"]}
        assert {"Media", "Aspect Ratio", "Dimensions", "Resolution"}.issubset(labels), tpl["key"]

    blank_resp = client.post(
        "/tasks",
        json={"title": "Banner Blank", "template_key": "blank"},
    )
    assert blank_resp.status_code == 201
    blank_card_widths = {float(c["box"][2]) for c in blank_resp.json()["board"]["brief_cards"]}
    assert blank_card_widths == {400.0}
    blank_specs = blank_resp.json()["board"]["output_specs"]
    assert len(blank_specs) == 1
    assert blank_specs[0]["media_type"] == "image"
    assert blank_specs[0]["preset"] == "Shopify / Web Hero"
    assert blank_specs[0]["aspect_ratio"] == "16:9"
    assert blank_specs[0]["width"] == 2048
    assert blank_specs[0]["height"] == 1152
    assert blank_specs[0]["resolution"] == "2K"

    video_resp = client.post(
        "/tasks",
        json={"title": "Reel Launch", "template_key": "short_video"},
    )
    assert video_resp.status_code == 201
    video_specs = video_resp.json()["board"]["output_specs"]
    assert len(video_specs) == 1
    assert video_specs[0]["media_type"] == "video"
    assert video_specs[0]["preset"] == "TikTok / Reel / Story"
    assert video_specs[0]["aspect_ratio"] == "9:16"
    assert video_specs[0]["width"] == 1080
    assert video_specs[0]["height"] == 1920
    assert video_specs[0]["resolution"] == "1080p"
