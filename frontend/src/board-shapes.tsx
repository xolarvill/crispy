/**
 * Canvas view of the instruction board.
 *
 * Only two document node types need custom shape utils: run assets (a pinned
 * image marked ①) and constrained stages. Regions are box shapes parented to
 * their asset, so dragging an asset keeps its boxes attached. Notes, text and
 * freehand drawings use tldraw's own shapes and are mapped back to plain
 * document nodes when the board is saved.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  ChevronDown,
  Copy,
  FolderSearch,
  Layers,
  Save,
  AlertTriangle,
  X,
} from "lucide-react";
import {
  BaseBoxShapeTool,
  BaseBoxShapeUtil,
  HTMLContainer,
  T,
  resizeBox,
  type Editor,
  type TLResizeInfo,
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
import {
  OUTPUT_ASPECT_RATIOS,
  OUTPUT_CHANNEL_PRESETS,
  clampPixel,
  coerceResolutionForMedia,
  detectAspectRatio,
  dimensionsForRatioAndTier,
  findPresetMatch,
  formatOutputSpecSummary,
  mergeOutputSpecIntoFields,
  parseOutputSpecFromFields,
  resolutionTiersForMedia,
  scaleDimensionsToTier,
  type AspectRatioKey,
  type OutputMediaType,
  type OutputSpecState,
} from "./output-spec";
import {
  ASSET_CATEGORY_PROFILES,
  computeAssemblyStatus,
  defaultSlotsForCategory,
  formatAssetLockSummary,
  mergeAssetLockIntoFields,
  normalizeAssetCategory,
  parseAssetLockFromFields,
  type AssetCategory,
  type AssetLockState,
  type DimensionCardStatus,
} from "./dimension-lock";
import {
  AVOID_OPTIONS,
  ANGLE_OPTIONS,
  CAMERA_LIGHTING_PRESETS,
  COLOR_TEMP_OPTIONS,
  LENS_OPTIONS,
  LIGHT_DIRECTIONS,
  LIGHT_QUALITY_OPTIONS,
  TEXTURE_OPTIONS,
  compileCameraLightingPrompt,
  findCameraLightingPresetMatch,
  formatCameraLightingSummary,
  mergeCameraLightingIntoFields,
  parseCameraLightingFromFields,
  secondaryLightDirection,
  type AvoidCueKey,
  type CameraLightingState,
  type TextureCueKey,
} from "./camera-lighting";
import { currentLocale } from "./i18n";
import {
  formatTurnBadge,
  inferBriefMediaHue,
  nodeVisualCssVars,
} from "./board-visual";
import { CameraLightingStage } from "./components/CameraLightingVisual";

export const ASSET_SHAPE = "board-asset" as const;
export const REGION_SHAPE = "board-region" as const;
export const STAGE_SHAPE = "board-stage" as const;
export const BRIEF_SHAPE = "board-brief" as const;
export const BRIEF_CARD_WIDTH = 400;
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
  /** Optional monotonic generation round stamped by agent sessions (1, 2, 3...). */
  generationTurn?: number;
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
    const turn = typeof meta.generationTurn === "number" ? meta.generationTurn : null;
    const hue = mediaKind === "video" ? "video" : "image";
    const visualVars = nodeVisualCssVars(hue, meta.createdBy, turn);
    const badgeLabel = formatTurnBadge(meta.createdBy, turn);
    const turnClass = turn && turn >= 1 ? ` is-turn-${Math.min(4, turn)}` : "";
    return (
      <HTMLContainer
        className={`board-asset-shape is-media-${hue}${agent ? " is-agent" : ""}${turnClass}`}
        style={{ width: w, height: h, ...visualVars }}
        title={
          agent
            ? `${meta.createdBy}${turn && turn >= 1 ? ` · T${turn}` : ""}`
            : turn && turn >= 1
              ? `T${turn}`
              : undefined
        }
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
        <span className="board-asset-badges">
          {mediaKind === "video" ? (
            <span className="board-media-badge">
              {currentLocale() === "zh" ? "视频" : "VID"}
            </span>
          ) : null}
          {badgeLabel ? <span className="board-agent-badge">{badgeLabel}</span> : null}
        </span>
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
    const turn = typeof meta.generationTurn === "number" ? meta.generationTurn : null;
    const parentShape = this.editor.getShape(shape.parentId);
    const parentHue =
      parentShape?.type === ASSET_SHAPE &&
      (parentShape.props as BoardAssetShapeProps).mediaKind === "video"
        ? "video"
        : "image";
    const visualVars = nodeVisualCssVars(parentHue, meta.createdBy, turn);
    const badgeLabel = formatTurnBadge(meta.createdBy, turn);
    return (
      <HTMLContainer
        className={`board-region-shape is-media-${parentHue}${empty ? " is-empty" : ""}${
          agent ? " is-agent" : ""
        }${meta.intent ? ` is-${meta.intent}` : ""}`}
        style={{ width: shape.props.w, height: shape.props.h, ...visualVars }}
        title={agent ? meta.createdBy : undefined}
      >
        <span className="board-region-label">
          {empty
            ? currentLocale() === "zh"
              ? "待填写说明"
              : "Add a note"
            : shape.props.note}
        </span>
        {badgeLabel ? <span className="board-agent-badge">{badgeLabel}</span> : null}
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
    const meta = metaOf(shape);
    const agent = meta.createdBy?.startsWith("agent:");
    const turn = typeof meta.generationTurn === "number" ? meta.generationTurn : null;
    const visualVars = nodeVisualCssVars("text", meta.createdBy, turn);
    return (
      <HTMLContainer
        className={`board-stage-shape${agent ? " is-agent" : ""}`}
        style={{ width: shape.props.w, height: shape.props.h, ...visualVars }}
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
  asset_lock: { en: "Asset Lock", zh: "资产维度锁" },
  camera_lighting: { en: "Camera & Light", zh: "镜头与布光" },
  brand_vi: { en: "Brand VI", zh: "品牌 VI" },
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

const RATIO_GLYPH_SIZE: Record<AspectRatioKey, { w: number; h: number }> = {
  "1:1": { w: 9, h: 9 },
  "4:5": { w: 8, h: 10 },
  "3:4": { w: 7.5, h: 10 },
  "16:9": { w: 12, h: 7 },
  "9:16": { w: 7, h: 12 },
  "3:2": { w: 11, h: 7.5 },
  "21:9": { w: 13, h: 5.5 },
  custom: { w: 9, h: 9 },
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
  const isDeliverables = section === "deliverables";
  const isAssetLock = section === "asset_lock";
  const isCameraLighting = section === "camera_lighting";
  const parsedOutput = isDeliverables ? parseOutputSpecFromFields(fields) : null;
  const parsedAssetLock = isAssetLock ? parseAssetLockFromFields(fields, zh) : null;
  const parsedCameraLighting = isCameraLighting
    ? parseCameraLightingFromFields(fields)
    : null;
  const displayFields = parsedOutput
    ? parsedOutput.extraFields
    : parsedAssetLock
      ? parsedAssetLock.extraFields
      : parsedCameraLighting
        ? parsedCameraLighting.extraFields
        : fields;
  const [widthDraft, setWidthDraft] = useState(
    parsedOutput ? String(parsedOutput.spec.width) : "1920",
  );
  const [heightDraft, setHeightDraft] = useState(
    parsedOutput ? String(parsedOutput.spec.height) : "1080",
  );
  const bodyRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!parsedOutput) return;
    setWidthDraft(String(parsedOutput.spec.width));
    setHeightDraft(String(parsedOutput.spec.height));
  }, [parsedOutput?.spec.width, parsedOutput?.spec.height]);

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
  const patchExtraFields = (nextExtra: BoardBriefField[]) => {
    const merged = parsedOutput
      ? mergeOutputSpecIntoFields(parsedOutput.spec, nextExtra)
      : parsedAssetLock
        ? mergeAssetLockIntoFields(parsedAssetLock.state, nextExtra)
        : parsedCameraLighting
          ? mergeCameraLightingIntoFields(parsedCameraLighting.state, nextExtra, zh)
          : nextExtra;
    patchProps({ fieldsJson: JSON.stringify(merged) });
  };
  const updateCameraLighting = (
    patch: Partial<Omit<CameraLightingState, "preset">>,
    overridePreset?: CameraLightingState["preset"],
  ) => {
    if (!parsedCameraLighting) return;
    const mergedState: CameraLightingState = {
      ...parsedCameraLighting.state,
      ...patch,
      preset: "custom",
    };
    mergedState.preset =
      overridePreset ?? findCameraLightingPresetMatch(mergedState);
    patchProps({
      fieldsJson: JSON.stringify(
        mergeCameraLightingIntoFields(
          mergedState,
          parsedCameraLighting.extraFields,
          zh,
        ),
      ),
    });
  };
  const updateAssetLock = (nextState: AssetLockState) => {
    if (!parsedAssetLock) return;
    patchProps({
      fieldsJson: JSON.stringify(
        mergeAssetLockIntoFields(nextState, parsedAssetLock.extraFields),
      ),
    });
  };
  const dispatchAssetLockAction = (action: "pick" | "promote") => {
    if (!parsedAssetLock) return;
    window.dispatchEvent(
      new CustomEvent("crispy:asset-lock-action", {
        detail: {
          action,
          shapeId: shape.id,
          title,
          body,
          state: parsedAssetLock.state,
        },
      }),
    );
  };
  const assetAssembly = parsedAssetLock
    ? computeAssemblyStatus(parsedAssetLock.state)
    : null;
  const assetProfile = parsedAssetLock
    ? ASSET_CATEGORY_PROFILES[parsedAssetLock.state.category]
    : null;
  const updateOutputSpec = (nextSpec: OutputSpecState) => {
    if (!parsedOutput) return;
    setWidthDraft(String(nextSpec.width));
    setHeightDraft(String(nextSpec.height));
    patchProps({
      fieldsJson: JSON.stringify(
        mergeOutputSpecIntoFields(nextSpec, parsedOutput.extraFields),
      ),
    });
  };
  const applyCustomDimensions = (rawW: number, rawH: number) => {
    if (!parsedOutput) return;
    const width = clampPixel(rawW);
    const height = clampPixel(rawH);
    const ratio = detectAspectRatio(width, height);
    const mediaType = parsedOutput.spec.mediaType;
    const preset = findPresetMatch({
      mediaType,
      ratio,
      resolution: parsedOutput.spec.resolution,
      width,
      height,
    });
    updateOutputSpec({
      mediaType,
      preset,
      ratio,
      resolution: parsedOutput.spec.resolution,
      width,
      height,
    });
  };
  const switchMediaType = (nextMedia: OutputMediaType) => {
    if (!parsedOutput || parsedOutput.spec.mediaType === nextMedia) return;
    const nextRes = coerceResolutionForMedia(parsedOutput.spec.resolution, nextMedia);
    const dims =
      parsedOutput.spec.ratio === "custom"
        ? scaleDimensionsToTier(
            parsedOutput.spec.width,
            parsedOutput.spec.height,
            nextRes,
            nextMedia,
          )
        : dimensionsForRatioAndTier(parsedOutput.spec.ratio, nextRes, nextMedia);
    updateOutputSpec({
      mediaType: nextMedia,
      preset: findPresetMatch({
        mediaType: nextMedia,
        ratio: parsedOutput.spec.ratio,
        resolution: nextRes,
        width: dims.width,
        height: dims.height,
      }),
      ratio: parsedOutput.spec.ratio,
      resolution: nextRes,
      width: dims.width,
      height: dims.height,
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
      const targetH = Math.min(1320, Math.ceil(shape.props.h + overflow + 6));
      if (targetH > shape.props.h + 2) {
        editor.updateShape({
          id: shape.id,
          type: BRIEF_SHAPE,
          props: { h: targetH },
        });
      }
    }
  }, [body, fieldsJson, title, shape.id, w, editor]);

  const imagePresets = OUTPUT_CHANNEL_PRESETS.filter((p) => p.mediaType === "image");
  const videoPresets = OUTPUT_CHANNEL_PRESETS.filter((p) => p.mediaType === "video");
  const briefHue = inferBriefMediaHue(section, fieldsJson);
  const briefTurn = typeof meta.generationTurn === "number" ? meta.generationTurn : null;
  const briefVisualVars = nodeVisualCssVars(briefHue, meta.createdBy, briefTurn);
  const briefBadge = formatTurnBadge(meta.createdBy, briefTurn);
  const briefTurnClass = briefTurn && briefTurn >= 1 ? ` is-turn-${Math.min(4, briefTurn)}` : "";

  return (
    <HTMLContainer
      className={`board-brief-shape is-${section} is-media-${briefHue}${agent ? " is-agent" : ""}${briefTurnClass}`}
      style={{ width: w, height: h, ...briefVisualVars }}
      title={
        agent
          ? `${meta.createdBy}${briefTurn && briefTurn >= 1 ? ` · T${briefTurn}` : ""}`
          : undefined
      }
    >
      <div className="board-brief-header">
        <span className="board-brief-pill">
          {zh ? sectionMeta.zh : sectionMeta.en}
        </span>
        <div className="board-brief-header-right">
          {parsedOutput ? (
            <span className="board-brief-spec-summary">
              {formatOutputSpecSummary(parsedOutput.spec)}
            </span>
          ) : parsedAssetLock ? (
            <span className="board-brief-spec-summary">
              {formatAssetLockSummary(parsedAssetLock.state, zh)}
            </span>
          ) : parsedCameraLighting ? (
            <span className="board-brief-spec-summary">
              {formatCameraLightingSummary(parsedCameraLighting.state, zh)}
            </span>
          ) : null}
          {briefBadge ? <span className="board-brief-agent">{briefBadge}</span> : null}
        </div>
      </div>
      <div
        ref={bodyRef}
        className="board-brief-body"
        onPointerDown={stopPointer}
        onKeyDown={stopKey}
      >
        <div className="board-brief-title-row">
          <input
            type="text"
            className="board-brief-title"
            value={title}
            maxLength={120}
            placeholder={zh ? "卡片标题" : "Card title"}
            onChange={(event) => patchProps({ title: event.target.value })}
          />
          {parsedOutput ? (
            <div
              className="board-media-toggle"
              role="group"
              aria-label={zh ? "输出类型" : "Media type"}
            >
              {(["image", "video"] as const).map((kind) => {
                const active = parsedOutput.spec.mediaType === kind;
                return (
                  <button
                    key={kind}
                    type="button"
                    className={`board-media-pill${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    onClick={() => switchMediaType(kind)}
                  >
                    {kind === "image" ? (zh ? "图片" : "Image") : zh ? "视频" : "Video"}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
        {parsedOutput ? (
          <div className="board-output-spec">
            <div className="board-preset-select-wrap">
              <select
                aria-label={zh ? "场景预设" : "Output preset"}
                value={parsedOutput.spec.preset}
                onChange={(event) => {
                  const key = event.target.value;
                  const found = OUTPUT_CHANNEL_PRESETS.find((item) => item.key === key);
                  if (found) {
                    updateOutputSpec({
                      mediaType: found.mediaType,
                      preset: found.key,
                      ratio: found.ratio,
                      resolution: found.resolution,
                      width: found.width,
                      height: found.height,
                    });
                  } else {
                    updateOutputSpec({
                      ...parsedOutput.spec,
                      preset: "custom",
                    });
                  }
                }}
              >
                <optgroup label={zh ? "图片尺寸" : "Image"}>
                  {imagePresets.map((preset) => (
                    <option key={preset.key} value={preset.key}>
                      {zh ? preset.labelZh : preset.labelEn}
                    </option>
                  ))}
                </optgroup>
                <optgroup label={zh ? "视频尺寸" : "Video"}>
                  {videoPresets.map((preset) => (
                    <option key={preset.key} value={preset.key}>
                      {zh ? preset.labelZh : preset.labelEn}
                    </option>
                  ))}
                </optgroup>
                <option value="custom">{zh ? "自定义尺寸" : "Custom size"}</option>
              </select>
              <ChevronDown size={13} className="board-preset-chevron" aria-hidden="true" />
            </div>

            <div className="board-ratio-grid" role="group" aria-label={zh ? "画幅比例" : "Aspect ratio"}>
              {OUTPUT_ASPECT_RATIOS.map((ratioKey) => {
                const active = parsedOutput.spec.ratio === ratioKey;
                const glyph = RATIO_GLYPH_SIZE[ratioKey];
                return (
                  <button
                    key={ratioKey}
                    type="button"
                    className={`board-ratio-chip${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    onClick={() => {
                      if (ratioKey === "custom") {
                        updateOutputSpec({
                          ...parsedOutput.spec,
                          ratio: "custom",
                          preset: "custom",
                        });
                        return;
                      }
                      const dims = dimensionsForRatioAndTier(
                        ratioKey,
                        parsedOutput.spec.resolution,
                        parsedOutput.spec.mediaType,
                      );
                      updateOutputSpec({
                        mediaType: parsedOutput.spec.mediaType,
                        preset: findPresetMatch({
                          mediaType: parsedOutput.spec.mediaType,
                          ratio: ratioKey,
                          resolution: parsedOutput.spec.resolution,
                          width: dims.width,
                          height: dims.height,
                        }),
                        ratio: ratioKey,
                        resolution: parsedOutput.spec.resolution,
                        width: dims.width,
                        height: dims.height,
                      });
                    }}
                  >
                    <span
                      className={`board-ratio-glyph${ratioKey === "custom" ? " is-custom" : ""}`}
                      style={{ width: glyph.w, height: glyph.h }}
                      aria-hidden="true"
                    />
                    <span>{ratioKey === "custom" ? (zh ? "自定义" : "Custom") : ratioKey}</span>
                  </button>
                );
              })}
            </div>

            <div className="board-output-bottom-row">
              <div className="board-res-group" role="group" aria-label={zh ? "分辨率档位" : "Resolution"}>
                {resolutionTiersForMedia(parsedOutput.spec.mediaType).map((tier) => {
                  const active = parsedOutput.spec.resolution === tier;
                  return (
                    <button
                      key={tier}
                      type="button"
                      className={`board-res-pill${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => {
                        const dims =
                          parsedOutput.spec.ratio === "custom"
                            ? scaleDimensionsToTier(
                                parsedOutput.spec.width,
                                parsedOutput.spec.height,
                                tier,
                                parsedOutput.spec.mediaType,
                              )
                            : dimensionsForRatioAndTier(
                                parsedOutput.spec.ratio,
                                tier,
                                parsedOutput.spec.mediaType,
                              );
                        updateOutputSpec({
                          mediaType: parsedOutput.spec.mediaType,
                          preset: findPresetMatch({
                            mediaType: parsedOutput.spec.mediaType,
                            ratio: parsedOutput.spec.ratio,
                            resolution: tier,
                            width: dims.width,
                            height: dims.height,
                          }),
                          ratio: parsedOutput.spec.ratio,
                          resolution: tier,
                          width: dims.width,
                          height: dims.height,
                        });
                      }}
                    >
                      {tier}
                    </button>
                  );
                })}
              </div>

              <div className="board-dim-compound">
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label={zh ? "输出宽度（像素）" : "Output width in pixels"}
                  value={widthDraft}
                  onChange={(event) => {
                    const digits = event.target.value.replace(/[^\d]/g, "");
                    setWidthDraft(digits);
                    const nextW = Number(digits);
                    if (Number.isFinite(nextW) && nextW >= 64 && nextW <= 8192) {
                      applyCustomDimensions(nextW, parsedOutput.spec.height);
                    }
                  }}
                  onBlur={() => {
                    const nextW = Number(widthDraft);
                    applyCustomDimensions(
                      Number.isFinite(nextW) && nextW > 0 ? nextW : parsedOutput.spec.width,
                      parsedOutput.spec.height,
                    );
                  }}
                />
                <button
                  type="button"
                  className="board-dim-swap"
                  title={zh ? "互换宽高方向" : "Swap width and height"}
                  aria-label={zh ? "互换宽高方向" : "Swap width and height"}
                  onClick={() =>
                    applyCustomDimensions(
                      parsedOutput.spec.height,
                      parsedOutput.spec.width,
                    )
                  }
                >
                  <ArrowLeftRight size={11} />
                </button>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label={zh ? "输出高度（像素）" : "Output height in pixels"}
                  value={heightDraft}
                  onChange={(event) => {
                    const digits = event.target.value.replace(/[^\d]/g, "");
                    setHeightDraft(digits);
                    const nextH = Number(digits);
                    if (Number.isFinite(nextH) && nextH >= 64 && nextH <= 8192) {
                      applyCustomDimensions(parsedOutput.spec.width, nextH);
                    }
                  }}
                  onBlur={() => {
                    const nextH = Number(heightDraft);
                    applyCustomDimensions(
                      parsedOutput.spec.width,
                      Number.isFinite(nextH) && nextH > 0 ? nextH : parsedOutput.spec.height,
                    );
                  }}
                />
                <span className="board-dim-unit">px</span>
              </div>
            </div>
          </div>
        ) : null}
        {parsedAssetLock && assetAssembly && assetProfile ? (
          <div className="board-asset-lock">
            <div className="board-asset-lock-top">
              <div className="board-preset-select-wrap board-asset-cat-select">
                <select
                  aria-label={zh ? "资产类别" : "Asset category"}
                  value={parsedAssetLock.state.category}
                  onChange={(event) => {
                    const nextCat = normalizeAssetCategory(event.target.value) as AssetCategory;
                    const prevSlots = parsedAssetLock.state.slots;
                    const defaults = defaultSlotsForCategory(nextCat, zh);
                    const mergedSlots = defaults.map((slot) => {
                      const existing = prevSlots.find((s) => s.axis === slot.axis);
                      return existing ? { ...slot, status: existing.status, uri: existing.uri } : slot;
                    });
                    const extraSlots = prevSlots.filter(
                      (s) => !defaults.some((d) => d.axis === s.axis) && s.uri.trim(),
                    );
                    updateAssetLock({
                      ...parsedAssetLock.state,
                      category: nextCat,
                      slots: [...mergedSlots, ...extraSlots],
                    });
                  }}
                >
                  {(Object.keys(ASSET_CATEGORY_PROFILES) as AssetCategory[]).map((catKey) => {
                    const p = ASSET_CATEGORY_PROFILES[catKey];
                    return (
                      <option key={catKey} value={catKey}>
                        {zh ? p.label_zh : p.label_en}
                      </option>
                    );
                  })}
                </select>
                <ChevronDown size={13} className="board-preset-chevron" aria-hidden="true" />
              </div>
              <div className="board-asset-kb-actions">
                <button
                  type="button"
                  className="board-asset-kb-btn"
                  title={zh ? "从知识库选择复用资产" : "Pick reusable asset from KB"}
                  onClick={() => dispatchAssetLockAction("pick")}
                >
                  <FolderSearch size={12} />
                  <span>{zh ? "选库" : "Pick KB"}</span>
                </button>
                <button
                  type="button"
                  className="board-asset-kb-btn is-primary"
                  title={zh ? "保存到知识库以便跨任务复用" : "Save Dimension Cards to KB"}
                  onClick={() => dispatchAssetLockAction("promote")}
                >
                  <Save size={12} />
                  <span>{zh ? "存库" : "Save KB"}</span>
                </button>
              </div>
            </div>

            {parsedAssetLock.state.assetName ? (
              <div className="board-asset-linked-pill">
                <Layers size={11} />
                <span>
                  {zh ? "关联资产：" : "KB: "}
                  <strong>{parsedAssetLock.state.assetName}</strong>
                </span>
              </div>
            ) : null}

            {assetAssembly.requiresFusion ? (
              <div className="board-asset-fusion-warn" role="status">
                <AlertTriangle size={12} />
                <span>
                  {zh
                    ? "同时存在尺寸白模与姿态卡：需先 2→1 融合为 fused_structure。"
                    : "Geometry + Pose both set: fuse 2→1 into fused_structure first."}
                </span>
              </div>
            ) : null}

            <div className="board-asset-grid">
              {parsedAssetLock.state.slots.map((slot, idx) => {
                const statusOrder: DimensionCardStatus[] = ["raw", "blueprint", "washed", "locked"];
                const statusLabel =
                  slot.status === "blueprint"
                    ? zh
                      ? "底稿"
                      : "Blueprint"
                    : slot.status === "washed"
                      ? zh
                        ? "白底卡"
                        : "Washed"
                      : slot.status === "locked"
                        ? zh
                          ? "锁定"
                          : "Locked"
                        : zh
                          ? "原图"
                          : "Raw";
                const isFusedTarget =
                  assetAssembly.requiresFusion && slot.axis === "fused_structure";
                return (
                  <div
                    key={`${slot.axis}-${idx}`}
                    className={`board-asset-tile${isFusedTarget ? " is-fusion-target" : ""}${slot.uri.trim() ? " has-media" : ""}`}
                  >
                    <div className="board-asset-tile-head">
                      <span className="board-asset-axis-tag">{slot.axis}</span>
                      <button
                        type="button"
                        className={`board-asset-status-chip is-${slot.status}`}
                        title={zh ? "点击切换卡状态" : "Click to cycle status"}
                        onClick={() => {
                          const nextStatus =
                            statusOrder[(statusOrder.indexOf(slot.status) + 1) % statusOrder.length];
                          const next = parsedAssetLock.state.slots.map((s, i) =>
                            i === idx ? { ...s, status: nextStatus } : s,
                          );
                          updateAssetLock({ ...parsedAssetLock.state, slots: next });
                        }}
                      >
                        {statusLabel}
                      </button>
                      {slot.uri.trim() ? (
                        <button
                          type="button"
                          className="board-brief-field-remove"
                          aria-label={zh ? "清空槽位" : "Clear slot"}
                          title={zh ? "清空槽位" : "Clear slot"}
                          onClick={() => {
                            const next = parsedAssetLock.state.slots.map((s, i) =>
                              i === idx ? { ...s, uri: "" } : s,
                            );
                            updateAssetLock({ ...parsedAssetLock.state, slots: next });
                          }}
                        >
                          <X size={11} />
                        </button>
                      ) : null}
                    </div>
                    <div className="board-asset-tile-thumb">
                      {slot.uri.trim() ? (
                        <img src={mediaUrl(slot.uri)} alt={slot.label || slot.axis} />
                      ) : (
                        <span>{slot.axis.toUpperCase()}</span>
                      )}
                    </div>
                    <div className="board-asset-tile-label" title={slot.label || slot.axis}>
                      {slot.label || slot.axis}
                    </div>
                  </div>
                );
              })}
            </div>

            {parsedAssetLock.state.metricSpec || parsedAssetLock.state.specialModification ? (
              <div className="board-asset-readonly-meta">
                {parsedAssetLock.state.metricSpec ? (
                  <div className="board-asset-meta-pill">
                    <strong>{zh ? "比例" : "Scale"}</strong>
                    <span>{parsedAssetLock.state.metricSpec}</span>
                  </div>
                ) : null}
                {parsedAssetLock.state.specialModification ? (
                  <div className="board-asset-meta-pill">
                    <strong>{zh ? "专项约束" : "Special"}</strong>
                    <span>{parsedAssetLock.state.specialModification}</span>
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="board-asset-assembly-strip">
              <span className="board-asset-assembly-label">
                {zh ? "合图顺序" : "Order"}
              </span>
              {assetAssembly.orderedSlots.length ? (
                <div className="board-asset-assembly-chain">
                  {assetAssembly.orderedSlots.map((slot, i) => (
                    <span key={`${slot.axis}-${i}`} className="board-asset-order-chip">
                      <strong>{i + 1}</strong>
                      {slot.axis}
                    </span>
                  ))}
                </div>
              ) : (
                <span className="board-asset-assembly-empty">
                  {zh ? "从知识库载入或由 Agent 填充维度卡" : "Pick from KB or let agent populate cards"}
                </span>
              )}
            </div>
          </div>
        ) : null}
        {parsedCameraLighting ? (
          <div className="board-cam-light">
            <div className="board-preset-select-wrap">
              <select
                aria-label={zh ? "画面风格预设" : "Camera & lighting preset"}
                value={parsedCameraLighting.state.preset}
                onChange={(event) => {
                  const key = event.target.value;
                  const found = CAMERA_LIGHTING_PRESETS.find((item) => item.key === key);
                  if (found) {
                    updateCameraLighting(
                      {
                        ...found.state,
                        textures: [...found.state.textures],
                        avoids: [...found.state.avoids],
                      },
                      found.key,
                    );
                  } else {
                    updateCameraLighting({}, "custom");
                  }
                }}
              >
                {CAMERA_LIGHTING_PRESETS.map((preset) => (
                  <option key={preset.key} value={preset.key}>
                    {zh ? preset.labelZh : preset.labelEn}
                  </option>
                ))}
                <option value="custom">
                  {zh ? "自定义参数" : "Custom camera & lighting"}
                </option>
              </select>
              <ChevronDown size={13} className="board-preset-chevron" aria-hidden="true" />
            </div>

            {(() => {
              const st = parsedCameraLighting.state;
              const activeDir =
                LIGHT_DIRECTIONS.find((d) => d.key === st.lightDirection) ??
                LIGHT_DIRECTIONS[0];
              const fillDir = secondaryLightDirection(st.lightDirection);
              const compiledPrompt = compileCameraLightingPrompt(st, zh);
              const toggleTexture = (key: TextureCueKey) => {
                const next = st.textures.includes(key)
                  ? st.textures.filter((t) => t !== key)
                  : [...st.textures, key];
                updateCameraLighting({ textures: next });
              };
              const toggleAvoid = (key: AvoidCueKey) => {
                const next = st.avoids.includes(key)
                  ? st.avoids.filter((a) => a !== key)
                  : [...st.avoids, key];
                updateCameraLighting({ avoids: next });
              };

              return (
                <>
                  <CameraLightingStage
                    state={st}
                    zh={zh}
                    onApplyPatch={(patch) => updateCameraLighting(patch)}
                  />
                  <div className="board-cam-top-grid">
                    <div className="board-cam-dial-col">
                      <div
                        className="board-light-compass"
                        role="group"
                        aria-label={zh ? "主光方位盘" : "Key light direction dial"}
                      >
                        <svg
                          viewBox="0 0 108 108"
                          className="board-light-compass-svg"
                          aria-hidden="true"
                        >
                          <circle
                            cx="54"
                            cy="54"
                            r="36"
                            className="board-light-ring"
                          />
                          {st.secondaryLight ? (
                            <line
                              x1={fillDir.cx}
                              y1={fillDir.cy}
                              x2="54"
                              y2="54"
                              className="board-light-fill-ray"
                            />
                          ) : null}
                          <line
                            x1={activeDir.cx}
                            y1={activeDir.cy}
                            x2="54"
                            y2="54"
                            className="board-light-key-ray"
                          />
                          <circle
                            cx="54"
                            cy="54"
                            r="9"
                            className="board-light-subject"
                          />
                          <rect
                            x="47"
                            y="95"
                            width="14"
                            height="7"
                            rx="2"
                            className="board-light-camera"
                          />
                        </svg>
                        {LIGHT_DIRECTIONS.map((dir) => {
                          const isKey = st.lightDirection === dir.key;
                          const isFill = st.secondaryLight && fillDir.key === dir.key;
                          return (
                            <button
                              key={dir.key}
                              type="button"
                              className={`board-light-dot${isKey ? " is-key" : ""}${isFill ? " is-fill" : ""}`}
                              style={{
                                left: `${(dir.cx / 108) * 100}%`,
                                top: `${(dir.cy / 108) * 100}%`,
                              }}
                              title={zh ? dir.shortZh : dir.shortEn}
                              aria-label={zh ? dir.shortZh : dir.shortEn}
                              aria-pressed={isKey}
                              onClick={() => updateCameraLighting({ lightDirection: dir.key })}
                            />
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        className={`board-cam-fill-toggle${st.secondaryLight ? " is-active" : ""}`}
                        aria-pressed={st.secondaryLight}
                        onClick={() =>
                          updateCameraLighting({ secondaryLight: !st.secondaryLight })
                        }
                      >
                        {st.secondaryLight
                          ? zh
                            ? "双光源（含辅光）"
                            : "2-Light (Key+Rim)"
                          : zh
                            ? "+ 辅光 / 轮廓"
                            : "+ Fill / Rim"}
                      </button>
                    </div>

                    <div className="board-cam-optics-col">
                      <div className="board-cam-section">
                        <span className="board-cam-label">
                          {zh ? "焦段镜头" : "Lens"}
                        </span>
                        <div className="board-cam-chip-row">
                          {LENS_OPTIONS.map((opt) => (
                            <button
                              key={opt.key}
                              type="button"
                              className={`board-cam-chip${st.lens === opt.key ? " is-active" : ""}`}
                              aria-pressed={st.lens === opt.key}
                              onClick={() => updateCameraLighting({ lens: opt.key })}
                            >
                              {zh ? opt.shortZh : opt.shortEn}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="board-cam-section">
                        <span className="board-cam-label">
                          {zh ? "机位视角" : "Angle"}
                        </span>
                        <div className="board-cam-chip-row">
                          {ANGLE_OPTIONS.map((opt) => (
                            <button
                              key={opt.key}
                              type="button"
                              className={`board-cam-chip${st.angle === opt.key ? " is-active" : ""}`}
                              aria-pressed={st.angle === opt.key}
                              onClick={() => updateCameraLighting({ angle: opt.key })}
                            >
                              {zh ? opt.shortZh : opt.shortEn}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="board-cam-section">
                    <span className="board-cam-label">
                      {zh ? "光质与布光" : "Lighting"}
                    </span>
                    <div className="board-cam-chip-row">
                      {LIGHT_QUALITY_OPTIONS.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          className={`board-cam-chip${st.lightQuality === opt.key ? " is-active" : ""}`}
                          aria-pressed={st.lightQuality === opt.key}
                          onClick={() => updateCameraLighting({ lightQuality: opt.key })}
                        >
                          {zh ? opt.shortZh : opt.shortEn}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="board-cam-section">
                    <span className="board-cam-label">
                      {zh ? "色温白平衡" : "Color Temp"}
                    </span>
                    <div className="board-cam-chip-row">
                      {COLOR_TEMP_OPTIONS.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          className={`board-cam-chip${st.colorTemp === opt.key ? " is-active" : ""}`}
                          aria-pressed={st.colorTemp === opt.key}
                          onClick={() => updateCameraLighting({ colorTemp: opt.key })}
                        >
                          <span
                            className="board-cam-temp-dot"
                            style={{
                              background: `linear-gradient(135deg, ${opt.keyColor} 0%, ${opt.ambientColor} 100%)`,
                            }}
                            aria-hidden="true"
                          />
                          {zh ? opt.shortZh : opt.shortEn}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="board-cam-section">
                    <span className="board-cam-label">
                      {zh ? "质感细节" : "Texture"}
                    </span>
                    <div className="board-cam-chip-row">
                      {TEXTURE_OPTIONS.map((opt) => {
                        const active = st.textures.includes(opt.key);
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            className={`board-cam-chip${active ? " is-active" : ""}`}
                            aria-pressed={active}
                            onClick={() => toggleTexture(opt.key)}
                          >
                            {zh ? opt.shortZh : opt.shortEn}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="board-cam-section">
                    <span className="board-cam-label">
                      {zh ? "画质避坑" : "Avoid"}
                    </span>
                    <div className="board-cam-chip-row">
                      {AVOID_OPTIONS.map((opt) => {
                        const active = st.avoids.includes(opt.key);
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            className={`board-cam-chip is-avoid${active ? " is-active" : ""}`}
                            aria-pressed={active}
                            onClick={() => toggleAvoid(opt.key)}
                          >
                            {zh ? opt.shortZh : opt.shortEn}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="board-cam-prompt-box">
                    <div className="board-cam-prompt-head">
                      <span>{zh ? "提示词引导预览" : "Compiled Guidance"}</span>
                      <button
                        type="button"
                        className="board-cam-copy-btn"
                        title={zh ? "复制提示词引导" : "Copy prompt guidance"}
                        onClick={() => {
                          void navigator.clipboard
                            ?.writeText(compiledPrompt)
                            .then(() =>
                              notify(
                                zh ? "已复制提示词引导" : "Copied prompt guidance",
                              ),
                            )
                            .catch(() =>
                              notify(
                                zh ? "复制失败，请手动复制" : "Copy failed",
                              ),
                            );
                        }}
                      >
                        <Copy size={11} />
                        <span>{zh ? "复制" : "Copy"}</span>
                      </button>
                    </div>
                    <p>{compiledPrompt}</p>
                  </div>
                </>
              );
            })()}
          </div>
        ) : null}
        {displayFields.length > 0 && (
          <div className="board-brief-fields">
            {displayFields.map((field, index) => (
              <div key={index} className="board-brief-field-row">
                <input
                  type="text"
                  className="board-brief-field-label"
                  value={field.label}
                  maxLength={80}
                  placeholder={zh ? "字段" : "Label"}
                  onChange={(event) => {
                    const next = displayFields.map((f, i) =>
                      i === index ? { ...f, label: event.target.value } : f,
                    );
                    patchExtraFields(next);
                  }}
                />
                <input
                  type="text"
                  className="board-brief-field-value"
                  value={field.value}
                  maxLength={500}
                  placeholder={zh ? "填写要求…" : "Enter detail…"}
                  onChange={(event) => {
                    const next = displayFields.map((f, i) =>
                      i === index ? { ...f, value: event.target.value } : f,
                    );
                    patchExtraFields(next);
                  }}
                />
                <button
                  type="button"
                  className="board-brief-field-remove"
                  aria-label={zh ? "移除字段" : "Remove field"}
                  onClick={() => {
                    const next = displayFields.filter((_, i) => i !== index);
                    patchExtraFields(next);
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
              const nextExtra = [
                ...displayFields,
                { label: zh ? "要求" : "Spec", value: "" },
              ];
              const merged = parsedOutput
                ? mergeOutputSpecIntoFields(parsedOutput.spec, nextExtra)
                : parsedAssetLock
                  ? mergeAssetLockIntoFields(parsedAssetLock.state, nextExtra)
                  : parsedCameraLighting
                    ? mergeCameraLightingIntoFields(parsedCameraLighting.state, nextExtra, zh)
                    : nextExtra;
              patchProps({
                fieldsJson: JSON.stringify(merged),
                h: Math.max(h, 230 + merged.length * 32),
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
      w: BRIEF_CARD_WIDTH,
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

  override onResize(shape: BoardBriefShape, info: TLResizeInfo<BoardBriefShape>) {
    const resized = resizeBox(shape, info, {
      minWidth: BRIEF_CARD_WIDTH,
      maxWidth: BRIEF_CARD_WIDTH,
      minHeight: 160,
    });
    return {
      ...resized,
      x: shape.x,
      props: {
        ...resized.props,
        w: BRIEF_CARD_WIDTH,
      },
    };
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

