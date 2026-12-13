import { api } from "./data";

export type BrandViStatus = "draft" | "active" | "archived";
export type BrandViScope = "primary" | "sub_brand" | "campaign" | "channel";
export type BrandViSourceMode = "imported" | "co_created" | "manual";
export type BrandViColorRole = "primary" | "secondary" | "accent" | "neutral";
export type BrandViLogoVariant = "primary" | "dark" | "light" | "mark";
export type BrandViRefKind = "on_brand" | "off_brand" | "source";

export type BrandViColor = {
  name: string;
  hex: string;
  role: BrandViColorRole;
};

export type BrandViTypography = {
  display_font: string;
  body_font: string;
  notes: string;
};

export type BrandViLogo = {
  id: string;
  label: string;
  uri: string;
  variant: BrandViLogoVariant;
};

export type BrandViRef = {
  id: string;
  label: string;
  uri: string;
  kind: BrandViRefKind;
};

export type BrandViGuide = {
  colors: BrandViColor[];
  typography: BrandViTypography;
  visual_style: string;
  dos: string[];
  donts: string[];
  logos: BrandViLogo[];
  references: BrandViRef[];
  notes: string;
};

export type BrandViItem = {
  id: string;
  workspace_project_id: string | null;
  scope_origin: "project" | "shared";
  name: string;
  status: BrandViStatus;
  scope: BrandViScope;
  scope_label: string;
  source_mode: BrandViSourceMode;
  source_task_code: string | null;
  summary: string;
  guide: BrandViGuide;
  created_at: string | null;
  updated_at: string | null;
};

export type BrandViDiff = {
  field: "primary_colors" | "display_font" | "body_font" | "primary_logo" | string;
  primary: string | string[];
  conflicting: string | string[];
};

export type BrandViConflict = {
  id: string;
  kind: "scope_overlap" | "draft_differs";
  scope: BrandViScope;
  scope_label: string;
  vi_ids: string[];
  primary_vi_id: string;
  conflicting_vi_id: string;
  primary_name: string;
  conflicting_name: string;
  diffs: BrandViDiff[];
};

export type BrandViListResponse = {
  items: BrandViItem[];
  active_primary_id: string | null;
  conflicts: BrandViConflict[];
};

export function emptyBrandViGuide(): BrandViGuide {
  return {
    colors: [],
    typography: { display_font: "", body_font: "", notes: "" },
    visual_style: "",
    dos: [],
    donts: [],
    logos: [],
    references: [],
    notes: "",
  };
}

export function fetchBrandVis(params?: {
  workspace_project_id?: string;
  include_shared?: boolean;
  status?: string;
  scope?: string;
  q?: string;
}): Promise<BrandViListResponse> {
  const qs = new URLSearchParams();
  if (params?.workspace_project_id) qs.set("workspace_project_id", params.workspace_project_id);
  if (params?.include_shared !== undefined) qs.set("include_shared", String(params.include_shared));
  if (params?.status && params.status !== "all") qs.set("status", params.status);
  if (params?.scope && params.scope !== "all") qs.set("scope", params.scope);
  if (params?.q) qs.set("q", params.q);
  const suffix = qs.toString() ? `?${qs}` : "";
  return api<BrandViListResponse>(`/brand-vi${suffix}`);
}

export function createBrandVi(payload: {
  workspace_project_id?: string | null;
  name: string;
  status?: BrandViStatus;
  scope?: BrandViScope;
  scope_label?: string;
  source_mode?: BrandViSourceMode;
  source_task_code?: string | null;
  summary?: string;
  guide?: Partial<BrandViGuide>;
  archive_conflicting?: boolean;
}): Promise<{ item: BrandViItem; conflicts: BrandViConflict[] }> {
  return api<{ item: BrandViItem; conflicts: BrandViConflict[] }>("/brand-vi", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateBrandVi(
  viId: string,
  payload: {
    workspace_project_id?: string | null;
    name?: string;
    status?: BrandViStatus;
    scope?: BrandViScope;
    scope_label?: string;
    source_mode?: BrandViSourceMode;
    source_task_code?: string | null;
    summary?: string;
    guide?: Partial<BrandViGuide>;
    archive_conflicting?: boolean;
  },
): Promise<{ item: BrandViItem; conflicts: BrandViConflict[] }> {
  return api<{ item: BrandViItem; conflicts: BrandViConflict[] }>(`/brand-vi/${encodeURIComponent(viId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteBrandVi(viId: string): Promise<{ ok: boolean; deleted: string }> {
  return api<{ ok: boolean; deleted: string }>(`/brand-vi/${encodeURIComponent(viId)}`, {
    method: "DELETE",
  });
}

export function activateBrandVi(
  viId: string,
  archiveConflicting = true,
): Promise<{ item: BrandViItem; conflicts: BrandViConflict[] }> {
  return api<{ item: BrandViItem; conflicts: BrandViConflict[] }>(
    `/brand-vi/${encodeURIComponent(viId)}/activate`,
    {
      method: "POST",
      body: JSON.stringify({ archive_conflicting: archiveConflicting }),
    },
  );
}

export function fetchBrandViMarkdown(
  viId: string,
): Promise<{ filename: string; markdown: string }> {
  return api<{ filename: string; markdown: string }>(
    `/brand-vi/${encodeURIComponent(viId)}/markdown`,
  );
}

export async function uploadBrandViMedia(
  viId: string,
  formData: FormData,
): Promise<{ media: BrandViLogo | BrandViRef; item: BrandViItem }> {
  const res = await fetch(`/api/brand-vi/${encodeURIComponent(viId)}/media`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body?.detail || detail;
    } catch {
      // ignore non-json error bodies
    }
    throw new Error(detail);
  }
  return res.json();
}

export function deleteBrandViMedia(
  viId: string,
  mediaId: string,
): Promise<{ ok: boolean; deleted: string; item: BrandViItem }> {
  return api<{ ok: boolean; deleted: string; item: BrandViItem }>(
    `/brand-vi/${encodeURIComponent(viId)}/media/${encodeURIComponent(mediaId)}`,
    { method: "DELETE" },
  );
}

export function startBrandViCoCreateTask(payload: {
  workspace_project_id?: string | null;
  brand_name?: string;
  goal?: string;
}): Promise<{
  task_code: string;
  url: string;
  handoff_prompt: string;
}> {
  return api("/brand-vi/co-create-task", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function attachBrandViToTask(
  viId: string,
  taskRef: string,
): Promise<{ ok: boolean; task_code: string; brief_node_id?: string }> {
  return api(`/brand-vi/${encodeURIComponent(viId)}/attach-to-task/${encodeURIComponent(taskRef)}`, {
    method: "POST",
    body: JSON.stringify({ pin_images: true, actor: "human" }),
  });
}

export function buildImportViPrompt(projectId: string, projectName: string): string {
  const target = projectName && projectName !== projectId ? `${projectName} (${projectId})` : projectId || "active shop";
  return (
    `Import our existing Brand VI for "${target}" into Crispy. ` +
    `Read skills/brand-vi/SKILL.md, call list_brand_vis(workspace_project_id="${projectId || ""}") first, ` +
    `extract colors, typography, visual style, do/don't rules, logos, and references from the materials I provide, ` +
    `and save via save_brand_vi(source_mode="imported") so it appears on #/brand-vi.`
  );
}

export function buildCoCreateViPrompt(
  projectId: string,
  projectName: string,
  taskCode?: string,
): string {
  const target = projectName && projectName !== projectId ? `${projectName} (${projectId})` : projectId || "active shop";
  if (taskCode) {
    return (
      `Co-create Brand VI for "${target}" on Crispy task ${taskCode}. ` +
      `Read skills/brand-vi/SKILL.md and call get_task("${taskCode}") via crispy-workbench MCP. ` +
      `Pin 2-3 visual direction boards on the canvas for comparison, then save the approved VI via save_brand_vi.`
    );
  }
  return (
    `Let's build a Brand VI together for "${target}". ` +
    `Read skills/brand-vi/SKILL.md, inspect existing shop context/research, propose 2-3 visual directions, ` +
    `and save the approved VI via save_brand_vi(source_mode="co_created").`
  );
}
