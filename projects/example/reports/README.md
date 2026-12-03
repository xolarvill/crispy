# Shop Project Workspace (`projects/<id>/`)

Each shop gets an isolated local folder under `projects/<id>/`. Only `projects/example/` is tracked in git to expose the standard directory layout; all real shop folders under `projects/*/` are git-ignored.

## Folder layout

- `project.json` — Shop manifest (`id`, `name`, `shop_name`, `url`, `industry_code`, `market`, `locale`, `channels`, `notes`).
- `context/` — Brand context, tone of voice, SKU highlights, compliance boundaries.
- `research/` — Market, competitor, and audience research notes with source URLs and dates.
- `strategy/briefs/` — Campaign briefs, angles, and creative specs.
- `strategy/calendar/` — Channel schedules and campaign batch plans.
- `content/references/` — Shop-level product photos, logos, and visual references.
- `content/drafts/` — Copy, storyboard, and social post drafts.
- `content/deliverables/` — Approved channel packages and exported media handoffs.
- `reports/` — Decision records and periodic summaries (`YYYYMMDD_<category>_<topic>.md`).

## Naming & Rules

- Report naming: `YYYYMMDD_<category>_<topic>.md` (`category`: `campaign` / `content` / `research` / `decision` / `outcome`).
- Keep raw drafts in `content/drafts/` and approved deliverables in `content/deliverables/`; `reports/` stores decisions, evidence pointers, and follow-up dates.
- Never mix facts or assets across different `projects/<id>/` directories.
