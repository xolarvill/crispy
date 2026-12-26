/**
 * Visual hierarchy engine for InstructionBoard (Issue #30).
 *
 * - Media-type color hierarchy: image = blue, text = orange, video = purple.
 * - Provenance stroke hierarchy: human = solid line, agent = dotted line.
 * - Generation turn visibility: progressive darkening across turns (T1 -> T4+).
 */
import type { BoardBriefField, BoardScene, BriefSection } from "./boards";

export type BoardMediaHue = "image" | "text" | "video";

export type BoardVisualPalette = {
  border: string;
  badge: string;
  tint: string;
  ink: string;
  tldraw: string;
};

const PALETTES: Record<
  BoardMediaHue,
  Record<"human" | "t1" | "t2" | "t3" | "t4", BoardVisualPalette>
> = {
  image: {
    human: {
      border: "#3b82f6",
      badge: "#2563eb",
      tint: "#eff6ff",
      ink: "#1d4ed8",
      tldraw: "blue",
    },
    t1: {
      border: "#60a5fa",
      badge: "#3b82f6",
      tint: "#eff6ff",
      ink: "#1d4ed8",
      tldraw: "light-blue",
    },
    t2: {
      border: "#2563eb",
      badge: "#1d4ed8",
      tint: "#dbeafe",
      ink: "#1e40af",
      tldraw: "blue",
    },
    t3: {
      border: "#1d4ed8",
      badge: "#1e40af",
      tint: "#bfdbfe",
      ink: "#1e3a8a",
      tldraw: "blue",
    },
    t4: {
      border: "#1e3a8a",
      badge: "#172554",
      tint: "#93c5fd",
      ink: "#172554",
      tldraw: "blue",
    },
  },
  text: {
    human: {
      border: "#ea580c",
      badge: "#ea580c",
      tint: "#fff7ed",
      ink: "#9a3412",
      tldraw: "orange",
    },
    t1: {
      border: "#fb923c",
      badge: "#f97316",
      tint: "#fff7ed",
      ink: "#9a3412",
      tldraw: "yellow",
    },
    t2: {
      border: "#ea580c",
      badge: "#c2410c",
      tint: "#ffedd5",
      ink: "#7c2d12",
      tldraw: "orange",
    },
    t3: {
      border: "#c2410c",
      badge: "#9a3412",
      tint: "#fed7aa",
      ink: "#7c2d12",
      tldraw: "orange",
    },
    t4: {
      border: "#7c2d12",
      badge: "#431407",
      tint: "#fdba74",
      ink: "#431407",
      tldraw: "red",
    },
  },
  video: {
    human: {
      border: "#9333ea",
      badge: "#7c3aed",
      tint: "#faf5ff",
      ink: "#6b21a8",
      tldraw: "violet",
    },
    t1: {
      border: "#c084fc",
      badge: "#a855f7",
      tint: "#faf5ff",
      ink: "#6b21a8",
      tldraw: "light-violet",
    },
    t2: {
      border: "#9333ea",
      badge: "#7e22ce",
      tint: "#f3e8ff",
      ink: "#581c87",
      tldraw: "violet",
    },
    t3: {
      border: "#7e22ce",
      badge: "#6b21a8",
      tint: "#e9d5ff",
      ink: "#3b0764",
      tldraw: "violet",
    },
    t4: {
      border: "#4c1d95",
      badge: "#3b0764",
      tint: "#d8b4fe",
      ink: "#2e1065",
      tldraw: "violet",
    },
  },
};

export function isAgentCreated(createdBy?: string): boolean {
  return Boolean(createdBy && createdBy.startsWith("agent:"));
}

export function provenanceStrokeStyle(createdBy?: string): "solid" | "dotted" {
  return isAgentCreated(createdBy) ? "dotted" : "solid";
}

export function paletteForNode(
  hue: BoardMediaHue,
  createdBy?: string,
  turn?: number | null,
): BoardVisualPalette {
  const family = PALETTES[hue];
  if (typeof turn === "number" && turn >= 1) {
    if (turn === 1) return family.t1;
    if (turn === 2) return family.t2;
    if (turn === 3) return family.t3;
    return family.t4;
  }
  return isAgentCreated(createdBy) ? family.t1 : family.human;
}

export function inferAssetMediaHue(uri: string): "image" | "video" {
  return /\.(mp4|mov|m4v|webm)(\?|$)/i.test(uri || "") ? "video" : "image";
}

export function inferBriefMediaHue(
  section: BriefSection | string,
  fieldsJson?: string | BoardBriefField[],
): BoardMediaHue {
  if (section === "deliverables") {
    let fields: BoardBriefField[] = [];
    if (Array.isArray(fieldsJson)) {
      fields = fieldsJson;
    } else if (typeof fieldsJson === "string" && fieldsJson) {
      try {
        const parsed = JSON.parse(fieldsJson);
        if (Array.isArray(parsed)) {
          fields = parsed;
        }
      } catch {
        fields = [];
      }
    }
    const mediaField = fields.find((f) => {
      const lbl = String(f?.label || "").trim().toLowerCase();
      return lbl === "media" || lbl === "media type" || lbl === "输出类型" || lbl === "媒体类型";
    });
    const val = String(mediaField?.value || "").trim().toLowerCase();
    if (val === "video" || val === "视频") return "video";
    return "image";
  }
  if (
    section === "references" ||
    section === "asset_lock" ||
    section === "camera_lighting"
  ) {
    return "image";
  }
  return "text";
}

export function nodeVisualCssVars(
  hue: BoardMediaHue,
  createdBy?: string,
  turn?: number | null,
): Record<string, string> {
  const p = paletteForNode(hue, createdBy, turn);
  return {
    "--board-node-border": p.border,
    "--board-node-badge": p.badge,
    "--board-node-tint": p.tint,
    "--board-node-ink": p.ink,
    "--board-node-stroke": provenanceStrokeStyle(createdBy),
  };
}

export function formatTurnBadge(createdBy?: string, turn?: number | null): string | null {
  const agent = isAgentCreated(createdBy);
  const hasTurn = typeof turn === "number" && turn >= 1;
  if (agent && hasTurn) return `A · T${turn}`;
  if (agent) return "A";
  if (hasTurn) return `T${turn}`;
  return null;
}

/**
 * Compute effective generation turn per node/link ID.
 * Uses explicit `generation_turn` when present, and falls back to legacy
 * `prefix_token_seq` grouping + directed link hops for older boards.
 */
export function computeSceneTurnMap(scene: BoardScene): Map<string, number> {
  const map = new Map<string, number>();
  const tokenOrder: string[] = [];
  const tokenById = new Map<string, string>();

  for (const item of scene.items) {
    if (typeof item.generation_turn === "number" && item.generation_turn >= 1) {
      map.set(item.id, item.generation_turn);
    } else if (isAgentCreated(item.created_by)) {
      const parts = item.id.split("_");
      const token = parts.length >= 3 && parts[1] ? parts[1] : item.id;
      tokenById.set(item.id, token);
      if (!tokenOrder.includes(token)) {
        tokenOrder.push(token);
      }
    }
  }

  for (const link of scene.links) {
    if (typeof link.generation_turn === "number" && link.generation_turn >= 1) {
      map.set(link.id, link.generation_turn);
    } else if (isAgentCreated(link.created_by)) {
      const parts = link.id.split("_");
      const token = parts.length >= 3 && parts[1] ? parts[1] : link.id;
      tokenById.set(link.id, token);
      if (!tokenOrder.includes(token)) {
        tokenOrder.push(token);
      }
    }
  }

  for (const [id, token] of tokenById.entries()) {
    const inferred = tokenOrder.indexOf(token) + 1;
    if (inferred >= 1) {
      map.set(id, inferred);
    }
  }

  // Propagate directed link depth so chained agent outputs always step forward.
  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false;
    for (const link of scene.links) {
      const fromTurn = map.get(link.from);
      if (fromTurn === undefined) continue;
      const targetNode = scene.items.find((n) => n.id === link.to);
      if (targetNode && isAgentCreated(targetNode.created_by) && typeof targetNode.generation_turn !== "number") {
        const current = map.get(targetNode.id) ?? 0;
        if (current <= fromTurn) {
          map.set(targetNode.id, fromTurn + 1);
          changed = true;
        }
      }
      if (isAgentCreated(link.created_by) && typeof link.generation_turn !== "number") {
        const currentLink = map.get(link.id) ?? 0;
        if (currentLink < fromTurn) {
          map.set(link.id, fromTurn);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  return map;
}

export const TURN_LEGEND_STEPS: { label: string; hue: BoardMediaHue; turn: number }[] = [
  { label: "T1", hue: "image", turn: 1 },
  { label: "T2", hue: "image", turn: 2 },
  { label: "T3", hue: "image", turn: 3 },
  { label: "T4+", hue: "image", turn: 4 },
];
