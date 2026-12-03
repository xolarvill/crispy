/**
 * Canvas view of the instruction board.
 *
 * Only two document node types need custom shape utils: run assets (a pinned
 * image marked ①) and constrained stages. Regions are box shapes parented to
 * their asset, so dragging an asset keeps its boxes attached. Notes, text and
 * freehand drawings use tldraw's own shapes and are mapped back to plain
 * document nodes when the board is saved.
 */
import { useLayoutEffect, useRef } from "react";
import {
  BaseBoxShapeTool,
  BaseBoxShapeUtil,
  HTMLContainer,
  T,
  type Editor,
  type TLShape,
} from "tldraw";
import {
  mediaUrl,
  circledMark,
  newBoardId,
  type BoardBriefField,
  type BoardRole,
  type BriefSection,
} from "./boards";
import { currentLocale } from "./i18n";

export const ASSET_SHAPE = "board-asset" as const;
export const REGION_SHAPE = "board-region" as const;
export const STAGE_SHAPE = "board-stage" as const;
export const BRIEF_SHAPE = "board-brief" as const;
export const REGION_TOOL = "board-region-tool" as const;

export type BoardMeta = {
  boardId?: string;
  boardKind?: "asset" | "region" | "stage" | "note" | "text" | "sketch" | "frame" | "brief";
  mediaAssetId?: string;
  mark?: number;
  role?: BoardRole;
  caption?: string;
  uri?: string;
  linkId?: string;
  linkKind?: "annotation" | "data";
  linkPort?: string;
  linkDataType?: string | null;
  /** "human" or "agent:<agent_name>"; absent means the operator wrote it. */
  createdBy?: string;
  /** Agent intent for notes/regions: question, finding, defect, keep, … */
  intent?: string;
};

export function metaOf(shape: TLShape): BoardMeta {
  return (shape.meta || {}) as BoardMeta;
}

export function boardIdOf(shape: TLShape): string | null {
  const value = metaOf(shape).boardId;
  return typeof value === "string" && value ? value : null;
}

export function boardKindOf(shape: TLShape): BoardMeta["boardKind"] {
  return metaOf(shape).boardKind;
}

export const assetShapeProps = {
  w: T.number,
  h: T.number,
  uri: T.string,
  assetId: T.string,
  mark: T.number,
  role: T.string,
  caption: T.string,
  mediaKind: T.string,
};

export type BoardAssetShapeProps = {
  w: number;
  h: number;
  uri: string;
  assetId: string;
  mark: number;
  role: BoardRole;
  caption: string;
  mediaKind: "image" | "video";
};

export type BoardRegionShapeProps = {
  w: number;
  h: number;
  assetId: string;
  note: string;
};

export type BoardStageShapeProps = {
  w: number;
  h: number;
  stage: string;
};

export type BoardBriefShapeProps = {
  w: number;
  h: number;
  section: BriefSection;
  title: string;
  body: string;
  fieldsJson: string;
};

declare module "tldraw" {
  interface TLGlobalShapePropsMap {
    "board-asset": BoardAssetShapeProps;
    "board-region": BoardRegionShapeProps;
    "board-stage": BoardStageShapeProps;
    "board-brief": BoardBriefShapeProps;
  }
}

export type BoardAssetShape = TLShape<typeof ASSET_SHAPE>;
export type BoardRegionShape = TLShape<typeof REGION_SHAPE>;
export type BoardStageShape = TLShape<typeof STAGE_SHAPE>;
export type BoardBriefShape = TLShape<typeof BRIEF_SHAPE>;

export class BoardAssetShapeUtil extends BaseBoxShapeUtil<BoardAssetShape> {
  static override type = ASSET_SHAPE;
  static override props = assetShapeProps;

  getDefaultProps(): BoardAssetShape["props"] {
    return {
      w: 320,
      h: 400,
      uri: "",
      assetId: "",
      mark: 1,
      role: "source",
      caption: "",
      mediaKind: "image",
    };
  }

  component(shape: BoardAssetShape) {
    const { w, h, uri, mark, caption, mediaKind } = shape.props;
    const meta = metaOf(shape);
    const agent = meta.createdBy?.startsWith("agent:");
    return (
      <HTMLContainer
        className={`board-asset-shape${agent ? " is-agent" : ""}`}
        style={{ width: w, height: h }}
        title={agent ? meta.createdBy : undefined}
      >
        <div className="board-asset-frame">
          {mediaKind === "video" ? (
            <video
              className="board-asset-media"
              src={mediaUrl(uri)}
              muted
              loop
              playsInline
              draggable={false}
            />
          ) : (
            <img
              className="board-asset-media"
              src={mediaUrl(uri)}
              alt={caption || `asset ${mark}`}
              draggable={false}
            />
          )}
        </div>
        <span className="board-asset-mark">{circledMark(mark)}</span>
        {agent ? <span className="board-agent-badge">A</span> : null}
        {caption ? <span className="board-asset-caption">{caption}</span> : null}
      </HTMLContainer>
    );
  }

  getIndicatorPath(shape: BoardAssetShape) {
    const path = new Path2D();
    path.roundRect(0, 0, shape.props.w, shape.props.h, 10);
    return path;
  }


  override getShapeName(shape: BoardAssetShape) {
    return circledMark(shape.props.mark);
  }

  // Assets are evidence, not free-form drawing: resizing is allowed, rotating
  // is not, so region boxes and arrow anchors stay meaningful.
  override canResize() {
    return true;
  }
}

export const regionShapeProps = {
  w: T.number,
  h: T.number,
  assetId: T.string,
  note: T.string,
};

export class BoardRegionShapeUtil extends BaseBoxShapeUtil<BoardRegionShape> {
  static override type = REGION_SHAPE;
  static override props = regionShapeProps;

  getDefaultProps(): BoardRegionShape["props"] {
    return { w: 160, h: 120, assetId: "", note: "" };
  }

  component(shape: BoardRegionShape) {
    const empty = !shape.props.note.trim();
    const meta = metaOf(shape);
    const agent = meta.createdBy?.startsWith("agent:");
    return (
      <HTMLContainer
        className={`board-region-shape${empty ? " is-empty" : ""}${
          agent ? " is-agent" : ""
        }${meta.intent ? ` is-${meta.intent}` : ""}`}
        style={{ width: shape.props.w, height: shape.props.h }}
        title={agent ? meta.createdBy : undefined}
      >
        <span className="board-region-label">
          {empty
            ? currentLocale() === "zh"
              ? "待填写说明"
              : "Add a note"
            : shape.props.note}
        </span>
        {agent ? <span className="board-agent-badge">A</span> : null}
      </HTMLContainer>
    );
  }

  getIndicatorPath(shape: BoardRegionShape) {
    const path = new Path2D();
    path.rect(0, 0, shape.props.w, shape.props.h);
    return path;
  }

  // Regions are sub-areas of an asset; aligning to them would fight the
  // asset-level guides, so they never become snap targets themselves.
  override canSnap() {
    return false;
  }
}

export const stageShapeProps = {
  w: T.number,
  h: T.number,
  stage: T.string,
};

export class BoardStageShapeUtil extends BaseBoxShapeUtil<BoardStageShape> {
  static override type = STAGE_SHAPE;
  static override props = stageShapeProps;

  getDefaultProps(): BoardStageShape["props"] {
    return { w: 240, h: 120, stage: "" };
  }

  component(shape: BoardStageShape) {
    return (
      <HTMLContainer
        className="board-stage-shape"
        style={{ width: shape.props.w, height: shape.props.h }}
      >
        <span className="board-stage-kicker">
          {currentLocale() === "zh" ? "阶段" : "Stage"}
        </span>
        <span className="board-stage-name">{shape.props.stage}</span>
      </HTMLContainer>
    );
  }

  getIndicatorPath(shape: BoardStageShape) {
    const path = new Path2D();
    path.roundRect(0, 0, shape.props.w, shape.props.h, 12);
    return path;
  }
}

const BRIEF_SECTION_LABELS: Record<BriefSection, { en: string; zh: string }> = {
  goal: { en: "Goal", zh: "目标" },
  deliverables: { en: "Deliverables", zh: "交付" },
  channel: { en: "Channel", zh: "渠道" },
  constraints: { en: "Constraints", zh: "约束" },
  copy: { en: "Copy", zh: "文案" },
  references: { en: "References", zh: "参考" },
  custom: { en: "Brief", zh: "需求" },
};

function parseBriefFields(raw: string): BoardBriefField[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is BoardBriefField => Boolean(entry && typeof entry.label === "string"))
      .map((entry) => ({
        label: String(entry.label || ""),
        value: String(entry.value || ""),
      }));
  } catch {
    return [];
  }
}

export const briefShapeProps = {
  w: T.number,
  h: T.number,
  section: T.string,
  title: T.string,
  body: T.string,
  fieldsJson: T.string,
};

function BriefCardContent({
  editor,
  shape,
}: {
  editor: Editor;
  shape: BoardBriefShape;
}) {
  const { w, h, section, title, body, fieldsJson } = shape.props;
  const meta = metaOf(shape);
  const agent = meta.createdBy?.startsWith("agent:");
  const zh = currentLocale() === "zh";
  const sectionMeta = BRIEF_SECTION_LABELS[section] ?? BRIEF_SECTION_LABELS.custom;
  const fields = parseBriefFields(fieldsJson);
  const bodyRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);

  const stopPointer = (event: React.PointerEvent) => {
    event.stopPropagation();
  };
  const stopKey = (event: React.KeyboardEvent) => {
    if (event.key !== "Escape") event.stopPropagation();
  };
  const patchProps = (next: Partial<BoardBriefShapeProps>) => {
    editor.updateShape({
      id: shape.id,
      type: BRIEF_SHAPE,
      props: next,
    });
  };

  useLayoutEffect(() => {
    const bodyEl = bodyRef.current;
    const notesEl = notesRef.current;
    if (!bodyEl) return;
    const notesOverflow = notesEl ? Math.max(0, notesEl.scrollHeight - notesEl.clientHeight) : 0;
    const bodyOverflow = Math.max(0, bodyEl.scrollHeight - bodyEl.clientHeight);
    const overflow = Math.max(notesOverflow, bodyOverflow);
    if (overflow > 2) {
      const targetH = Math.min(760, Math.ceil(shape.props.h + overflow + 6));
      if (targetH > shape.props.h + 2) {
        editor.updateShape({
          id: shape.id,
          type: BRIEF_SHAPE,
          props: { h: targetH },
        });
      }
    }
  }, [body, fieldsJson, title, shape.id, w, editor]);

  return (
    <HTMLContainer
      className={`board-brief-shape is-${section}${agent ? " is-agent" : ""}`}
      style={{ width: w, height: h }}
      title={agent ? meta.createdBy : undefined}
    >
      <div className="board-brief-header">
        <span className="board-brief-pill">
          {zh ? sectionMeta.zh : sectionMeta.en}
        </span>
        {agent ? <span className="board-brief-agent">A</span> : null}
      </div>
      <div
        ref={bodyRef}
        className="board-brief-body"
        onPointerDown={stopPointer}
        onKeyDown={stopKey}
      >
        <input
          type="text"
          className="board-brief-title"
          value={title}
          maxLength={120}
          placeholder={zh ? "卡片标题" : "Card title"}
          onChange={(event) => patchProps({ title: event.target.value })}
        />
        {fields.length > 0 && (
          <div className="board-brief-fields">
            {fields.map((field, index) => (
              <div key={index} className="board-brief-field-row">
                <input
                  type="text"
                  className="board-brief-field-label"
                  value={field.label}
                  maxLength={80}
                  placeholder={zh ? "字段" : "Label"}
                  onChange={(event) => {
                    const next = fields.map((f, i) =>
                      i === index ? { ...f, label: event.target.value } : f,
                    );
                    patchProps({ fieldsJson: JSON.stringify(next) });
                  }}
                />
                <input
                  type="text"
                  className="board-brief-field-value"
                  value={field.value}
                  maxLength={500}
                  placeholder={zh ? "填写要求…" : "Enter detail…"}
                  onChange={(event) => {
                    const next = fields.map((f, i) =>
                      i === index ? { ...f, value: event.target.value } : f,
                    );
                    patchProps({ fieldsJson: JSON.stringify(next) });
                  }}
                />
                <button
                  type="button"
                  className="board-brief-field-remove"
                  aria-label={zh ? "移除字段" : "Remove field"}
                  onClick={() => {
                    const next = fields.filter((_, i) => i !== index);
                    patchProps({ fieldsJson: JSON.stringify(next) });
                  }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea
          ref={notesRef}
          className="board-brief-notes"
          value={body}
          maxLength={2000}
          placeholder={
            zh
              ? "补充具体要求、氛围、文案或参考说明…"
              : "Write requirements, tone, copy notes, or constraints…"
          }
          onChange={(event) => patchProps({ body: event.target.value })}
        />
        <div className="board-brief-footer">
          <button
            type="button"
            className="board-brief-add-field"
            onClick={() => {
              const next = [...fields, { label: zh ? "要求" : "Spec", value: "" }];
              patchProps({
                fieldsJson: JSON.stringify(next),
                h: Math.max(h, 230 + next.length * 32),
              });
            }}
          >
            {zh ? "+ 添加字段" : "+ Field"}
          </button>
        </div>
      </div>
    </HTMLContainer>
  );
}

export class BoardBriefShapeUtil extends BaseBoxShapeUtil<BoardBriefShape> {
  static override type = BRIEF_SHAPE;
  static override props = briefShapeProps;

  getDefaultProps(): BoardBriefShape["props"] {
    return {
      w: 380,
      h: 250,
      section: "custom",
      title: "Brief",
      body: "",
      fieldsJson: "[]",
    };
  }

  component(shape: BoardBriefShape) {
    return <BriefCardContent editor={this.editor} shape={shape} />;
  }

  getIndicatorPath(shape: BoardBriefShape) {
    const path = new Path2D();
    path.roundRect(0, 0, shape.props.w, shape.props.h, 14);
    return path;
  }

  override canResize() {
    return true;
  }

  override canBind() {
    return true;
  }
}

export const boardShapeUtils = [
  BoardAssetShapeUtil,
  BoardRegionShapeUtil,
  BoardStageShapeUtil,
  BoardBriefShapeUtil,
];

function notify(message: string) {
  window.dispatchEvent(
    new CustomEvent("crispy-board-notice", { detail: message }),
  );
}

function assetUnderPoint(editor: Editor, point: { x: number; y: number }) {
  const candidates = editor
    .getCurrentPageShapes()
    .filter((shape) => shape.type === ASSET_SHAPE)
    .map((shape) => ({
      shape,
      bounds: editor.getShapePageBounds(shape),
    }))
    .filter((entry) => entry.bounds && entry.bounds.containsPoint(point))
    .sort((a, b) => (b.bounds?.width ?? 0) * (b.bounds?.height ?? 0) - (a.bounds?.width ?? 0) * (a.bounds?.height ?? 0));
  return candidates[0]?.shape ?? null;
}

/** Board node ids are created with the shape; older assets created before the
 * first save may not have one yet, so assign it on demand. */
function ensureBoardId(editor: Editor, shape: TLShape) {
  const existing = boardIdOf(shape);
  if (existing) return existing;
  const id = newBoardId("a");
  editor.updateShape({
    id: shape.id,
    type: shape.type,
    meta: { ...shape.meta, boardKind: "asset", boardId: id },
  });
  return id;
}

/** Drag-to-mark tool: the box must be drawn on top of an asset. */
export class BoardRegionTool extends BaseBoxShapeTool {
  static override id = REGION_TOOL;
  static override initial = "idle";
  override shapeType = REGION_SHAPE;

  override onCreate(shape: TLShape | null): void {
    if (!shape) return;
    const editor = this.editor;
    const bounds = editor.getShapePageBounds(shape);
    if (!bounds) return;
    const center = bounds.center;
    const asset = assetUnderPoint(editor, center);
    if (!asset) {
      editor.deleteShapes([shape.id]);
      notify(
        currentLocale() === "zh"
          ? "请把方框画在某个素材上面"
          : "Draw the box on top of an asset",
      );
      return;
    }
    const assetBoardId = ensureBoardId(editor, asset);
    editor.updateShape({
      id: shape.id,
      type: REGION_SHAPE,
      meta: { ...shape.meta, boardKind: "region", boardId: newBoardId("r") },
      props: { assetId: assetBoardId, note: "" },
    });
    editor.reparentShapes([shape.id], asset.id);
    editor.select(shape.id);
    window.dispatchEvent(
      new CustomEvent("crispy-board-focus-region", { detail: shape.id }),
    );
  }
}

export const boardTools = [BoardRegionTool];

export function assetShapeIdForBoardId(editor: Editor, boardId: string) {
  return (
    editor
      .getCurrentPageShapes()
      .find(
        (shape) =>
          boardKindOf(shape) === "asset" && boardIdOf(shape) === boardId,
      )?.id ?? null
  );
}

