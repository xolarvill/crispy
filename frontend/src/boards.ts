/**
 * Instruction board wire types and API access.
 *
 * The scene is the server-authoritative document (see app/schemas/boards.py).
 * The canvas is only a view of it: everything the agent reads is compiled on
 * the server from these items and links.
 */
import { api, type RunMedia } from "./data";

export type BoardRole = "source" | "reference" | "style" | "output";
export type BoardLinkKind = "annotation" | "data";
export type BriefSection =
  | "goal"
  | "deliverables"
  | "channel"
  | "constraints"
  | "copy"
  | "references"
  | "asset_lock"
  | "camera_lighting"
  | "brand_vi"
  | "custom";

export type BoardBriefField = {
  label: string;
  value: string;
};

type BoardNodeBase = {
  id: string;
  parent?: string | null;
  x: number;
  y: number;
  /** "human" or "agent:<name>"; omitted means the operator wrote it. */
  created_by?: string;
  /** Optional monotonic generation round stamped by agent sessions (1, 2, 3...). */
  generation_turn?: number | null;
};

export type BoardAssetItem = BoardNodeBase & {
  type: "asset";
  mark: number;
  assetId: string;
  uri: string;
  role: BoardRole;
  caption: string;
  w: number;
  h: number;
};

/** `x/y/w/h` are normalized to the referenced asset's own 0–1 space. */
export type BoardRegionItem = BoardNodeBase & {
  type: "region";
  assetId: string;
  w: number;
  h: number;
  note: string;
  intent?: string;
};

export type BoardNoteItem = BoardNodeBase & {
  type: "note";
  text: string;
  w: number;
  h: number;
  intent?: string;
};

export type BoardTextItem = BoardNodeBase & {
  type: "text";
  text: string;
  fontSize: number;
};

export type BoardSketchItem = BoardNodeBase & {
  type: "sketch";
  points: [number, number][];
  color: string;
  width: number;
};

export type BoardStageItem = BoardNodeBase & {
  type: "stage";
  stage: string;
  w: number;
  h: number;
  params: Record<string, unknown>;
};

export type BoardFrameItem = BoardNodeBase & {
  type: "frame";
  title: string;
  w: number;
  h: number;
};

export type BoardBriefItem = BoardNodeBase & {
  type: "brief";
  section: BriefSection;
  title: string;
  body: string;
  fields: BoardBriefField[];
  w: number;
  h: number;
};

export type BoardItem =
  | BoardAssetItem
  | BoardRegionItem
  | BoardNoteItem
  | BoardTextItem
  | BoardSketchItem
  | BoardStageItem
  | BoardFrameItem
  | BoardBriefItem;

export type BoardLink = {
  id: string;
  kind: BoardLinkKind;
  from: string;
  to: string;
  label: string;
  port?: string;
  dataType?: string | null;
  created_by?: string;
  generation_turn?: number | null;
};

export type BoardScene = {
  version: 1;
  goal: string;
  goal_created_by?: string;
  items: BoardItem[];
  links: BoardLink[];
  viewport: { x: number; y: number; zoom: number };
};

export type CompiledBoard = {
  revision: number;
  digest: string;
  frames?: {
    node_id: string;
    title: string;
    parent?: string | null;
    box: number[];
    child_ids: string[];
    child_marks: number[];
    created_by?: string;
  }[];
  brief_cards?: {
    node_id: string;
    section: string;
    title: string;
    body: string;
    fields: BoardBriefField[];
    parent?: string | null;
  }[];
  output_specs?: {
    node_id: string;
    title: string;
    parent?: string | null;
    media_type?: "image" | "video";
    preset: string;
    aspect_ratio: string;
    width: number | null;
    height: number | null;
    dimensions: string;
    resolution: string;
    linked_targets: string[];
    linked_sources: string[];
  }[];
  asset_locks?: {
    node_id: string;
    title: string;
    parent?: string | null;
    category: string;
    asset_id: string;
    asset_name: string;
    metric_spec: string;
    special_modification: string;
    slots: { axis: string; label: string; status: string; uri: string }[];
    requires_structural_fusion: boolean;
    ready: boolean;
    ordered_reference_uris: string[];
    warnings: string[];
    linked_targets: string[];
    linked_sources: string[];
  }[];
  camera_lighting?: {
    node_id: string;
    title: string;
    parent?: string | null;
    preset: string;
    lens: string;
    angle: string;
    lighting_direction: string;
    lighting_quality: string;
    color_temp: string;
    texture: string;
    avoid: string;
    prompt_guidance: string;
    linked_targets: string[];
    linked_sources: string[];
  }[];
  assets: {
    id: string;
    assetId: string;
    mark: number;
    uri: string;
    role: string;
    caption: string;
    parent?: string | null;
  }[];
  regions: { id: string; assetId: string; asset_mark: number; note: string }[];
  links: { id: string; kind: string; from: string; to: string; label: string }[];
  stage_nodes: { id: string; stage: string }[];
  snapshot_uri: string;
};

export type BoardPayload = {
  id: string;
  run_id: string;
  workspace_id: string;
  title: string;
  revision: number;
  stage_scope: string | null;
  snapshot_uri: string;
  scene: BoardScene;
  compiled: CompiledBoard;
  created_at: string | null;
  updated_at: string | null;
};

export type BoardSavePayload = {
  scene: BoardScene;
  title: string;
  actor?: string;
  expected_revision: number | null;
  snapshot: string;
};

export type BoardHistoryItem = {
  revision: number;
  snapshot_uri: string;
  created_at: string | null;
};

export const MAX_ASSET_MARK = 99;

export function circledMark(mark: number) {
  if (mark >= 1 && mark <= 20) return String.fromCharCode(0x2460 + mark - 1);
  return `[${mark}]`;
}

/** Stable board node id. Assigned when a shape is created, so regions and
 * links can reference an asset before the first save. */
export function newBoardId(prefix: string) {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${random}`;
}

export function mediaUrl(uri: string) {
  if (/^(data:|https?:\/\/|blob:)/i.test(uri)) return uri;
  return `/api/media?path=${encodeURIComponent(uri)}`;
}

export function isVideoUri(uri: string) {
  return /\.(mp4|mov|m4v|webm)(\?|$)/i.test(uri);
}

/** The latest board, or null when this run has never had one. */
export async function fetchBoard(runId: string): Promise<BoardPayload | null> {
  try {
    return await api<BoardPayload>(`/runs/${encodeURIComponent(runId)}/board`);
  } catch (error) {
    if ((error as { status?: number }).status === 404) return null;
    throw error;
  }
}

export function fetchBoardHistory(runId: string): Promise<BoardHistoryItem[]> {
  return api<BoardHistoryItem[]>(`/runs/${encodeURIComponent(runId)}/boards`);
}

export function fetchBoardRevision(runId: string, revision: number): Promise<BoardPayload> {
  return api<BoardPayload>(
    `/runs/${encodeURIComponent(runId)}/boards/${revision}`,
  );
}

export function saveBoard(runId: string, payload: BoardSavePayload): Promise<BoardPayload> {
  return api<BoardPayload>(`/runs/${encodeURIComponent(runId)}/board`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function compileBoard(runId: string, scene: BoardScene) {
  return api<CompiledBoard>(`/runs/${encodeURIComponent(runId)}/board/compile`, {
    method: "POST",
    body: JSON.stringify({ scene }),
  });
}

export type BoardEvent = {
  id: string;
  revision: number;
  actor: string;
  actor_kind: "agent" | "human";
  op: string;
  payload: Record<string, unknown>;
  created_at: string | null;
};

/** One board tab. ``is_current`` marks the board agents will read. */
export type BoardTab = {
  id: string;
  run_id: string;
  title: string;
  revision: number;
  stage_scope: string | null;
  is_current: boolean;
  created_at: string | null;
  updated_at: string | null;
};

export type BoardDocRevisionItem = {
  revision: number;
  snapshot_uri: string;
  created_at: string | null;
};

export type BoardDocRevision = BoardDocRevisionItem & {
  scene: BoardScene;
};

export function fetchBoardTabs(runId: string): Promise<BoardTab[]> {
  return api<BoardTab[]>(`/runs/${encodeURIComponent(runId)}/board-docs`);
}

export function fetchBoardDoc(runId: string, boardId: string): Promise<BoardPayload> {
  return api<BoardPayload>(
    `/runs/${encodeURIComponent(runId)}/board-docs/${encodeURIComponent(boardId)}`,
  );
}

export function saveBoardDoc(
  runId: string,
  boardId: string,
  payload: BoardSavePayload,
): Promise<BoardPayload> {
  return api<BoardPayload>(
    `/runs/${encodeURIComponent(runId)}/board-docs/${encodeURIComponent(boardId)}`,
    { method: "PUT", body: JSON.stringify(payload) },
  );
}

export function createBoardDoc(
  runId: string,
  options: { source_board_id?: string; title?: string } = {},
): Promise<BoardPayload> {
  return api<BoardPayload>(`/runs/${encodeURIComponent(runId)}/board-docs`, {
    method: "POST",
    body: JSON.stringify(options),
  });
}

export function renameBoardDoc(
  runId: string,
  boardId: string,
  title: string,
): Promise<BoardPayload> {
  return api<BoardPayload>(
    `/runs/${encodeURIComponent(runId)}/board-docs/${encodeURIComponent(boardId)}`,
    { method: "PATCH", body: JSON.stringify({ title }) },
  );
}

export function deleteBoardDoc(runId: string, boardId: string): Promise<{ ok: boolean }> {
  return api<{ ok: boolean }>(
    `/runs/${encodeURIComponent(runId)}/board-docs/${encodeURIComponent(boardId)}`,
    { method: "DELETE" },
  );
}

export function fetchBoardDocEvents(
  runId: string,
  boardId: string,
  limit = 40,
): Promise<BoardEvent[]> {
  return api<BoardEvent[]>(
    `/runs/${encodeURIComponent(runId)}/board-docs/${encodeURIComponent(boardId)}/events?limit=${limit}`,
  );
}

export function fetchBoardDocRevisions(
  runId: string,
  boardId: string,
): Promise<BoardDocRevisionItem[]> {
  return api<BoardDocRevisionItem[]>(
    `/runs/${encodeURIComponent(runId)}/board-docs/${encodeURIComponent(boardId)}/revisions`,
  );
}

export function fetchBoardDocRevision(
  runId: string,
  boardId: string,
  revision: number,
): Promise<BoardDocRevision> {
  return api<BoardDocRevision>(
    `/runs/${encodeURIComponent(runId)}/board-docs/${encodeURIComponent(boardId)}/revisions/${revision}`,
  );
}

export async function fetchBoardEvents(
  runId: string,
  limit = 40,
): Promise<BoardEvent[]> {
  return api<BoardEvent[]>(
    `/runs/${encodeURIComponent(runId)}/board/events?limit=${limit}`,
  );
}

export async function fetchBoardAssets(runId: string): Promise<RunMedia[]> {
  const response = await api<{ media_previews: RunMedia[] }>(
    `/runs/${encodeURIComponent(runId)}/media`,
  );
  return (response.media_previews || []).filter((item) => item.uri);
}
