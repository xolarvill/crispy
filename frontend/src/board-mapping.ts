/**
 * Translation between the server document (`BoardScene`) and the tldraw store.
 *
 * The document is canonical. This module is deliberately mechanical: it only
 * moves values, never invents meaning, so the agent-facing digest compiled on
 * the server always matches what the operator sees on the canvas.
 */
import {
  b64Vecs,
  createShapeId,
  getArrowBindings,
  getPointsFromDrawSegments,
  renderPlaintextFromRichText,
  toRichText,
  type Editor,
  type TLArrowShape,
  type TLDrawShape,
  type TLShape,
  type TLShapeId,
} from "tldraw";
import {
  ASSET_SHAPE,
  BRIEF_CARD_WIDTH,
  BRIEF_SHAPE,
  REGION_SHAPE,
  STAGE_SHAPE,
  boardIdOf,
  boardKindOf,
  metaOf,
  type BoardMeta,
} from "./board-shapes";
import type {
  BoardAssetItem,
  BoardBriefField,
  BoardBriefItem,
  BoardFrameItem,
  BoardItem,
  BoardLink,
  BoardNoteItem,
  BoardRegionItem,
  BoardScene,
  BoardSketchItem,
  BoardTextItem,
  BriefSection,
} from "./boards";
import { newBoardId } from "./boards";
import {
  computeSceneTurnMap,
  inferAssetMediaHue,
  inferBriefMediaHue,
  isAgentCreated,
  paletteForNode,
  provenanceStrokeStyle,
  type BoardMediaHue,
} from "./board-visual";

export type ReadResult = {
  scene: BoardScene;
  warnings: string[];
  /** Shapes that received a freshly generated document id, for write-back. */
  assignments: [TLShapeId, string, "boardId" | "linkId"][];
};

const COLOR_TO_HEX: Record<string, string> = {
  black: "#1d1d1d",
  grey: "#868e96",
  "light-violet": "#e599f7",
  violet: "#ae3ec9",
  blue: "#4263eb",
  "light-blue": "#4dabf7",
  yellow: "#ffc078",
  orange: "#f76707",
  green: "#099268",
  "light-green": "#40c057",
  red: "#e03131",
  "light-red": "#ff8787",
  white: "#ffffff",
};

const HEX_TO_COLOR = Object.entries(COLOR_TO_HEX) as [string, string][];

const SIZE_TO_WIDTH: Record<string, number> = {
  s: 2,
  m: 3.5,
  l: 6,
  xl: 10,
};

const WIDTH_TO_SIZE: [number, string][] = [
  [10, "xl"],
  [6, "l"],
  [3.5, "m"],
  [2, "s"],
];

const SIZE_TO_FONT: Record<string, number> = {
  s: 14,
  m: 18,
  l: 24,
  xl: 36,
};

function fontToSize(fontSize: number): string {
  if (fontSize <= 14) return "s";
  if (fontSize <= 18) return "m";
  if (fontSize <= 24) return "l";
  return "xl";
}

export function colorHex(color: string) {
  return COLOR_TO_HEX[color] ?? "#1d1d1d";
}

export function colorName(hex: string) {
  let best = "black";
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const [name, value] of HEX_TO_COLOR) {
    const distance = colorDistance(hex, value);
    if (distance < bestDistance) {
      best = name;
      bestDistance = distance;
    }
  }
  return best;
}

function colorDistance(a: string, b: string) {
  const parse = (value: string) => {
    const match = /^#?([0-9a-f]{6})$/i.exec(value.trim());
    if (!match) return [0, 0, 0];
    const int = Number.parseInt(match[1], 16);
    return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
  };
  const [ar, ag, ab] = parse(a);
  const [br, bg, bb] = parse(b);
  return (ar - br) ** 2 + (ag - bg) ** 2 + (ab - bb) ** 2;
}

function widthToSize(width: number) {
  for (const [max, size] of WIDTH_TO_SIZE) {
    if (width >= max - 0.5) return size;
  }
  return "s";
}

export function newNodeId(prefix: string) {
  return newBoardId(prefix);
}

type RichText = Parameters<typeof renderPlaintextFromRichText>[1];

function withMeta(
  boardId: string,
  kind: BoardMeta["boardKind"],
  createdBy?: string,
  intent?: string,
  generationTurn?: number | null,
): Partial<BoardMeta> {
  return {
    boardId,
    boardKind: kind,
    ...(createdBy ? { createdBy } : {}),
    ...(intent ? { intent } : {}),
    ...(typeof generationTurn === "number" && generationTurn >= 1
      ? { generationTurn }
      : {}),
  };
}

/** Native tldraw shapes carry media hue & turn darkening; agents get dotted strokes. */
function noteColor(createdBy?: string, intent?: string, turn?: number | null) {
  if (isAgentCreated(createdBy) && intent === "question") return "light-red";
  return paletteForNode("text", createdBy, turn).tldraw;
}

function textColor(createdBy?: string, turn?: number | null) {
  return paletteForNode("text", createdBy, turn).tldraw;
}

function inferLinkHue(link: BoardLink, items: BoardItem[]): BoardMediaHue {
  if (link.dataType === "video") return "video";
  if (link.dataType === "image") return "image";
  if (link.dataType === "text") return "text";
  const source = items.find((item) => item.id === link.from);
  if (source?.type === "asset") return inferAssetMediaHue(source.uri);
  if (source?.type === "brief") return inferBriefMediaHue(source.section, source.fields);
  if (source?.type === "note" || source?.type === "text" || source?.type === "sketch") {
    return "text";
  }
  return "image";
}

/** Create every shape for a scene. Returns board node id → shape id. */
export function loadScene(editor: Editor, scene: BoardScene) {
  const shapeByNode = new Map<string, TLShapeId>();
  const turnMap = computeSceneTurnMap(scene);
  const turnOf = (id: string, explicit?: number | null) =>
    typeof explicit === "number" && explicit >= 1 ? explicit : (turnMap.get(id) ?? null);

  editor.run(
    () => {
      // Pass 1: create frames first (top-level then nested) so child parentId resolves.
      const frames = scene.items.filter(
        (item): item is BoardFrameItem => item.type === "frame",
      );
      const pendingFrames = [...frames];
      let guard = 0;
      while (pendingFrames.length && guard < frames.length + 2) {
        guard += 1;
        let progressed = false;
        for (let index = 0; index < pendingFrames.length; ) {
          const item = pendingFrames[index];
          const needsParent = Boolean(
            item.parent && frames.some((candidate) => candidate.id === item.parent),
          );
          const resolvedParentId = item.parent ? shapeByNode.get(item.parent) : undefined;
          if (needsParent && !resolvedParentId && guard <= frames.length) {
            index += 1;
            continue;
          }
          const shapeId = createShapeId();
          editor.createShape({
            id: shapeId,
            type: "frame",
            ...(resolvedParentId ? { parentId: resolvedParentId } : {}),
            x: item.x,
            y: item.y,
            meta: withMeta(
              item.id,
              "frame",
              item.created_by,
              undefined,
              turnOf(item.id, item.generation_turn),
            ),
            props: {
              w: Math.max(1, item.w || 640),
              h: Math.max(1, item.h || 480),
              name: item.title || "",
            },
          });
          shapeByNode.set(item.id, shapeId);
          pendingFrames.splice(index, 1);
          progressed = true;
        }
        if (!progressed) break;
      }

      // Pass 2: create assets (region parenting depends on asset shapes existing first).
      for (const item of scene.items) {
        if (item.type === "asset") {
          const parentId = item.parent ? shapeByNode.get(item.parent) : undefined;
          const shapeId = createShapeId();
          editor.createShape({
            id: shapeId,
            type: ASSET_SHAPE,
            ...(parentId ? { parentId } : {}),
            x: item.x,
            y: item.y,
            meta: withMeta(
              item.id,
              "asset",
              item.created_by,
              undefined,
              turnOf(item.id, item.generation_turn),
            ),
            props: {
              w: item.w,
              h: item.h,
              uri: item.uri,
              assetId: item.assetId,
              mark: item.mark,
              role: item.role,
              caption: item.caption,
              mediaKind: /\.(mp4|mov|m4v|webm)(\?|$)/i.test(item.uri)
                ? "video"
                : "image",
            },
          });
          shapeByNode.set(item.id, shapeId);
        }
      }

      // Pass 3: create regions, notes, text, sketches, stages, and brief cards.
      for (const item of scene.items) {
        const parentId = item.parent ? shapeByNode.get(item.parent) : undefined;
        if (item.type === "region") {
          const assetShapeId = shapeByNode.get(item.assetId);
          if (!assetShapeId) continue;
          const assetShape = editor.getShape(assetShapeId);
          const width = (assetShape?.props as { w?: number })?.w ?? 1;
          const height = (assetShape?.props as { h?: number })?.h ?? 1;
          const shapeId = createShapeId();
          editor.createShape({
            id: shapeId,
            type: REGION_SHAPE,
            parentId: assetShapeId,
            x: item.x * width,
            y: item.y * height,
            meta: withMeta(
              item.id,
              "region",
              item.created_by,
              item.intent,
              turnOf(item.id, item.generation_turn),
            ),
            props: {
              w: Math.max(8, item.w * width),
              h: Math.max(8, item.h * height),
              assetId: item.assetId,
              note: item.note,
            },
          });
          shapeByNode.set(item.id, shapeId);
        } else if (item.type === "note") {
          const shapeId = createShapeId();
          editor.createShape({
            id: shapeId,
            type: "note",
            ...(parentId ? { parentId } : {}),
            x: item.x,
            y: item.y,
            meta: withMeta(
              item.id,
              "note",
              item.created_by,
              item.intent,
              turnOf(item.id, item.generation_turn),
            ),
            props: {
              richText: toRichText(item.text),
              color: noteColor(
                item.created_by,
                item.intent,
                turnOf(item.id, item.generation_turn),
              ) as never,
            },
          });
          shapeByNode.set(item.id, shapeId);
        } else if (item.type === "text") {
          const shapeId = createShapeId();
          editor.createShape({
            id: shapeId,
            type: "text",
            ...(parentId ? { parentId } : {}),
            x: item.x,
            y: item.y,
            meta: withMeta(
              item.id,
              "text",
              item.created_by,
              undefined,
              turnOf(item.id, item.generation_turn),
            ),
            props: {
              richText: toRichText(item.text),
              color: textColor(
                item.created_by,
                turnOf(item.id, item.generation_turn),
              ) as never,
              autoSize: true,
              w: 360,
              size: fontToSize(item.fontSize) as "s" | "m" | "l" | "xl",
            },
          });
          shapeByNode.set(item.id, shapeId);
        } else if (item.type === "sketch") {
          shapeByNode.set(
            item.id,
            createSketchShape(editor, item, parentId, turnOf(item.id, item.generation_turn)),
          );
        } else if (item.type === "stage") {
          const shapeId = createShapeId();
          editor.createShape({
            id: shapeId,
            type: STAGE_SHAPE,
            ...(parentId ? { parentId } : {}),
            x: item.x,
            y: item.y,
            meta: withMeta(
              item.id,
              "stage",
              item.created_by,
              undefined,
              turnOf(item.id, item.generation_turn),
            ),
            props: {
              w: item.w,
              h: item.h,
              stage: item.stage,
            },
          });
          shapeByNode.set(item.id, shapeId);
        } else if (item.type === "brief") {
          const shapeId = createShapeId();
          editor.createShape({
            id: shapeId,
            type: BRIEF_SHAPE,
            ...(parentId ? { parentId } : {}),
            x: item.x,
            y: item.y,
            meta: withMeta(
              item.id,
              "brief",
              item.created_by,
              undefined,
              turnOf(item.id, item.generation_turn),
            ),
            props: {
              w: BRIEF_CARD_WIDTH,
              h: item.h,
              section: item.section,
              title: item.title,
              body: item.body,
              fieldsJson: JSON.stringify(item.fields || []),
            },
          });
          shapeByNode.set(item.id, shapeId);
        }
      }

      for (const link of scene.links) {
        const from = shapeByNode.get(link.from);
        const to = shapeByNode.get(link.to);
        if (!from || !to) continue;
        createLinkArrow(
          editor,
          link,
          from,
          to,
          inferLinkHue(link, scene.items),
          turnOf(link.id, link.generation_turn),
        );
      }
    },
    { history: "ignore" },
  );

  const { x, y, zoom } = scene.viewport;
  editor.setCamera({ x, y, z: zoom });

  return shapeByNode;
}

function createSketchShape(
  editor: Editor,
  item: BoardSketchItem,
  parentId?: TLShapeId,
  turn?: number | null,
): TLShapeId {
  const points = item.points.map(([x, y]) => ({ x, y }));
  const originX = Math.min(...points.map((point) => point.x));
  const originY = Math.min(...points.map((point) => point.y));
  const local = points.map((point) => ({
    x: point.x - originX,
    y: point.y - originY,
  }));
  const path = b64Vecs.encodePoints2D(local);
  const shapeId = createShapeId();
  editor.createShape({
    id: shapeId,
    type: "draw",
    ...(parentId ? { parentId } : {}),
    x: originX,
    y: originY,
    meta: withMeta(item.id, "sketch", item.created_by, undefined, turn),
    props: {
      color: colorName(item.color) as never,
      fill: "none",
      dash: provenanceStrokeStyle(item.created_by) as never,
      size: widthToSize(item.width) as never,
      segments: [{ type: "free", path, dim: 2 }],
      isComplete: true,
      isClosed: false,
      isPen: false,
      scale: 1,
      scaleX: 1,
      scaleY: 1,
    },
  });
  return shapeId;
}

function createLinkArrow(
  editor: Editor,
  link: BoardLink,
  from: TLShapeId,
  to: TLShapeId,
  hue: BoardMediaHue,
  turn?: number | null,
) {
  const fromBounds = editor.getShapePageBounds(from);
  const toBounds = editor.getShapePageBounds(to);
  if (!fromBounds || !toBounds) return;
  const arrowId = createShapeId();
  const palette = paletteForNode(hue, link.created_by, turn);
  editor.createShape({
    id: arrowId,
    type: "arrow",
    x: 0,
    y: 0,
    meta: {
      boardId: link.id,
      linkId: link.id,
      linkKind: link.kind,
      linkPort: link.port ?? "",
      linkDataType: link.dataType ?? null,
      ...(link.created_by ? { createdBy: link.created_by } : {}),
      ...(typeof turn === "number" && turn >= 1 ? { generationTurn: turn } : {}),
    } satisfies BoardMeta,
    props: {
      start: { x: fromBounds.maxX, y: fromBounds.center.y },
      end: { x: toBounds.minX, y: toBounds.center.y },
      richText: toRichText(link.label),
      color: palette.tldraw as never,
      dash: provenanceStrokeStyle(link.created_by) as never,
      arrowheadEnd: "arrow",
    },
  });
  editor.createBindings([
    {
      type: "arrow",
      fromId: arrowId,
      toId: from,
      props: {
        terminal: "start",
        normalizedAnchor: { x: 0.5, y: 0.5 },
        isExact: false,
        isPrecise: true,
      },
    },
    {
      type: "arrow",
      fromId: arrowId,
      toId: to,
      props: {
        terminal: "end",
        normalizedAnchor: { x: 0.5, y: 0.5 },
        isExact: false,
        isPrecise: true,
      },
    },
  ]);
}

function uniqueId(
  seed: string | null,
  prefix: string,
  used: Set<string>,
  assign?: (id: string) => void,
) {
  const generated = !seed || used.has(seed);
  let id = seed && !used.has(seed) ? seed : newNodeId(prefix);
  while (used.has(id)) id = newNodeId(prefix);
  used.add(id);
  if (generated) assign?.(id);
  return id;
}

/**
 * Read the canvas back into a document. `unmanaged` items (future node types
 * not rendered natively yet) are passed through untouched.
 */
export function readScene(
  editor: Editor,
  options: {
    goal: string;
    unmanaged?: BoardItem[];
  },
): ReadResult {
  const warnings: string[] = [];
  const shapes = editor.getCurrentPageShapes();
  const used = new Set<string>();
  const assignments: ReadResult["assignments"] = [];
  const items: BoardItem[] = [];
  const nodeIdByShape = new Map<TLShapeId, string>();
  const idFor = (shape: TLShape, prefix: string) =>
    uniqueId(boardIdOf(shape), prefix, used, (id) =>
      assignments.push([shape.id, id, "boardId"]),
    );

  const assetWidth = new Map<TLShapeId, number>();
  const assetHeight = new Map<TLShapeId, number>();

  const frameParentOf = (shape: TLShape): string | undefined => {
    const parent = editor.getShape(shape.parentId);
    if (parent?.type !== "frame") return undefined;
    return nodeIdByShape.get(parent.id);
  };

  // Pass 1: frames first so any child shape (or nested frame) resolves its parent id.
  const frameEntries: { shape: TLShape; item: BoardFrameItem }[] = [];
  const turnMetaOf = (shape: TLShape) =>
    typeof metaOf(shape).generationTurn === "number"
      ? { generation_turn: metaOf(shape).generationTurn }
      : {};
  for (const shape of shapes) {
    if (shape.type === "frame") {
      const props = shape.props as { w?: number; h?: number; name?: string };
      const id = idFor(shape, "f");
      nodeIdByShape.set(shape.id, id);
      const frameItem: BoardFrameItem = {
        type: "frame",
        id,
        x: shape.x,
        y: shape.y,
        w: Math.max(1, Number(props.w ?? 640)),
        h: Math.max(1, Number(props.h ?? 480)),
        title: String(props.name ?? "").slice(0, 160),
        created_by: metaOf(shape).createdBy,
        ...turnMetaOf(shape),
      };
      frameEntries.push({ shape, item: frameItem });
      items.push(frameItem);
    }
  }
  for (const entry of frameEntries) {
    const parent = frameParentOf(entry.shape);
    if (parent) entry.item.parent = parent;
  }

  for (const shape of shapes) {
    if (shape.type === ASSET_SHAPE) {
      const props = shape.props as {
        w: number;
        h: number;
        uri: string;
        assetId: string;
        mark: number;
        role: BoardAssetItem["role"];
        caption: string;
      };
      const id = idFor(shape, "a");
      nodeIdByShape.set(shape.id, id);
      assetWidth.set(shape.id, props.w);
      assetHeight.set(shape.id, props.h);
      const parent = frameParentOf(shape);
      items.push({
        type: "asset",
        id,
        ...(parent ? { parent } : {}),
        x: shape.x,
        y: shape.y,
        w: props.w,
        h: props.h,
        uri: props.uri,
        assetId: props.assetId || id,
        mark: props.mark,
        role: props.role,
        caption: props.caption,
        created_by: metaOf(shape).createdBy,
        ...turnMetaOf(shape),
      });
    }
  }

  for (const shape of shapes) {
    const kind = boardKindOf(shape);
    const parent = frameParentOf(shape);
    if (shape.type === "note") {
      const text = renderPlaintextFromRichText(
        editor,
        (shape.props as unknown as { richText: RichText }).richText,
      ).trim();
      if (!text) continue;
      const id = idFor(shape, "n");
      nodeIdByShape.set(shape.id, id);
      const bounds = editor.getShapePageBounds(shape);
      items.push({
        type: "note",
        id,
        ...(parent ? { parent } : {}),
        x: shape.x,
        y: shape.y,
        w: bounds?.width ?? 240,
        h: bounds?.height ?? 120,
        text,
        created_by: metaOf(shape).createdBy,
        intent: metaOf(shape).intent,
        ...turnMetaOf(shape),
      } satisfies BoardNoteItem);
    } else if (shape.type === "text") {
      const text = renderPlaintextFromRichText(
        editor,
        (shape.props as unknown as { richText: RichText }).richText,
      ).trim();
      if (!text) continue;
      const id = idFor(shape, "t");
      nodeIdByShape.set(shape.id, id);
      const size = (shape.props as { size?: string }).size ?? "m";
      items.push({
        type: "text",
        id,
        ...(parent ? { parent } : {}),
        x: shape.x,
        y: shape.y,
        text,
        fontSize: SIZE_TO_FONT[size] ?? 18,
        created_by: metaOf(shape).createdBy,
        ...turnMetaOf(shape),
      } satisfies BoardTextItem);
    } else if (shape.type === "draw") {
      const id = idFor(shape, "s");
      nodeIdByShape.set(shape.id, id);
      const props = shape.props as unknown as {
        segments: TLDrawShape["props"]["segments"];
        scaleX: number;
        scaleY: number;
        color: string;
        size: string;
      };
      const points = getPointsFromDrawSegments(
        props.segments,
        props.scaleX,
        props.scaleY,
      ).map((point) => [shape.x + point.x, shape.y + point.y] as [number, number]);
      if (points.length < 2) continue;
      const stride = Math.max(1, Math.ceil(points.length / 2000));
      const sampled = points.filter((_, index) => index % stride === 0);
      items.push({
        type: "sketch",
        id,
        ...(parent ? { parent } : {}),
        x: shape.x,
        y: shape.y,
        points: sampled,
        color: colorHex(props.color),
        width: SIZE_TO_WIDTH[props.size] ?? 2,
        created_by: metaOf(shape).createdBy,
        ...turnMetaOf(shape),
      } satisfies BoardSketchItem);
    } else if (shape.type === REGION_SHAPE) {
      const props = shape.props as {
        w: number;
        h: number;
        assetId: string;
        note: string;
      };
      const parent = editor.getShape(shape.parentId);
      const parentBoardId = parent ? nodeIdByShape.get(parent.id) : null;
      const width = parent ? assetWidth.get(parent.id) : undefined;
      const height = parent ? assetHeight.get(parent.id) : undefined;
      if (!parentBoardId || !width || !height) {
        warnings.push(
          shape.id + ": region is not attached to a known asset",
        );
        continue;
      }
      const note = props.note.trim();
      if (!note) {
        warnings.push(
          shape.id + ": region has no note and was not saved",
        );
        continue;
      }
      const id = idFor(shape, "r");
      nodeIdByShape.set(shape.id, id);
      const xn = clamp01(shape.x / width);
      const yn = clamp01(shape.y / height);
      items.push({
        type: "region",
        id,
        x: xn,
        y: yn,
        w: clamp01(props.w / width, 0.01),
        h: clamp01(props.h / height, 0.01),
        assetId: parentBoardId,
        note,
        created_by: metaOf(shape).createdBy,
        intent: metaOf(shape).intent,
        ...turnMetaOf(shape),
      } satisfies BoardRegionItem);
    } else if (shape.type === STAGE_SHAPE) {
      const props = shape.props as { w: number; h: number; stage: string };
      const id = idFor(shape, "st");
      nodeIdByShape.set(shape.id, id);
      items.push({
        type: "stage",
        id,
        ...(parent ? { parent } : {}),
        x: shape.x,
        y: shape.y,
        w: props.w,
        h: props.h,
        stage: props.stage,
        params: {},
        created_by: metaOf(shape).createdBy,
        ...turnMetaOf(shape),
      });
    } else if (shape.type === BRIEF_SHAPE) {
      const props = shape.props as {
        w: number;
        h: number;
        section: BriefSection;
        title: string;
        body: string;
        fieldsJson: string;
      };
      const id = idFor(shape, "br");
      nodeIdByShape.set(shape.id, id);
      let fields: BoardBriefField[] = [];
      try {
        const parsed = JSON.parse(props.fieldsJson || "[]");
        if (Array.isArray(parsed)) {
          fields = parsed
            .filter(
              (f): f is BoardBriefField =>
                Boolean(f && typeof f.label === "string" && f.label.trim()),
            )
            .map((f) => ({
              label: f.label.trim().slice(0, 80),
              value: String(f.value || "").trim().slice(0, 500),
            }));
        }
      } catch {
        fields = [];
      }
      items.push({
        type: "brief",
        id,
        ...(parent ? { parent } : {}),
        x: shape.x,
        y: shape.y,
        w: props.w,
        h: props.h,
        section: props.section || "custom",
        title: (props.title || "Brief").trim().slice(0, 120) || "Brief",
        body: (props.body || "").slice(0, 2000),
        fields,
        created_by: metaOf(shape).createdBy,
        ...turnMetaOf(shape),
      } satisfies BoardBriefItem);
    }
    void kind;
  }

  for (const item of options.unmanaged ?? []) {
    if (!used.has(item.id)) {
      used.add(item.id);
      items.push(item);
    }
  }

  const links: BoardLink[] = [];
  for (const shape of shapes) {
    if (shape.type !== "arrow") continue;
    const bindings = getArrowBindings(editor, shape as TLArrowShape);
    const fromShape = bindings.start
      ? editor.getShape(bindings.start.toId)
      : undefined;
    const toShape = bindings.end ? editor.getShape(bindings.end.toId) : undefined;
    if (!fromShape || !toShape) {
      warnings.push("an arrow is not connected at both ends");
      continue;
    }
    const from = nodeIdByShape.get(fromShape.id);
    const to = nodeIdByShape.get(toShape.id);
    if (!from || !to) {
      warnings.push("an arrow points to an empty note or unsaved item and was not saved");
      continue;
    }
    const meta = metaOf(shape);
    const label = renderPlaintextFromRichText(
      editor,
      (shape.props as unknown as { richText: RichText }).richText,
    ).trim();
    links.push({
      id: uniqueId(meta.linkId ?? null, "l", used, (id) =>
        assignments.push([shape.id, id, "linkId"]),
      ),
      kind: meta.linkKind === "data" ? "data" : "annotation",
      from,
      to,
      label,
      port: meta.linkKind === "data" ? meta.linkPort ?? "in" : undefined,
      dataType: meta.linkKind === "data" ? meta.linkDataType ?? undefined : undefined,
      created_by: meta.createdBy,
      ...turnMetaOf(shape),
    });
  }

  const camera = editor.getCamera();
  return {
    warnings,
    assignments,
    scene: {
      version: 1,
      goal: options.goal,
      items,
      links,
      viewport: { x: camera.x, y: camera.y, zoom: camera.z },
    },
  };
}

function clamp01(value: number, minimum = 0) {
  if (!Number.isFinite(value)) return minimum;
  return Math.min(1, Math.max(minimum, value));
}

/** Arrow shapes created by the operator are annotation links by definition. */
export function markArrowMeta(editor: Editor, shapeId: TLShapeId) {
  const shape = editor.getShape(shapeId);
  if (!shape || shape.type !== "arrow" || metaOf(shape).linkId) return;
  editor.updateShape({
    id: shapeId,
    type: "arrow",
    meta: {
      ...shape.meta,
      linkId: `l_${String(shapeId).replace(/^shape:/, "")}`,
      linkKind: "annotation",
    },
  });
}

export function makeArrowShapeId() {
  return createShapeId();
}
