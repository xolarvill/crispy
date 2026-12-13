---
name: brand-vi
description: 建立、导入或协同共创店铺品牌视觉规范（Brand VI）；适用于把已有 VI 资料整理入库、或从零共创视觉方向并在 #/brand-vi 长期复用，不替代日常单次出图。
---

# Brand VI — 品牌视觉规范

Brand VI 是面向人与 agent 的**长期、简洁视觉指南**（配色、字体、视觉风格、Do / Don't、Logo 与参考图），存放在 `#/brand-vi`，并在任务 `get_task` 中自动注入。

## 先查现有状态

开始前调用 `list_brand_vis(workspace_project_id=...)` 查看该店铺是否已有 VI 或冲突：
- 每个店铺默认保留 **1 套** `status="active"` + `scope="primary"` 的主 VI。
- 季节活动、子品牌或特定渠道差异，使用 `scope="campaign" | "sub_brand" | "channel"` + `scope_label` 区分，不要直接覆盖已确认的主 VI。

## 路径 A：用户已有 VI（导入与展示）

1. 读取用户提供的任意材料（品牌手册 PDF、网站 URL、Figma/截图、口述规则或本地 Logo 文件）。
2. 提炼成简洁、可执行的 `guide` 字段：
   - `colors`：`[{name, hex, role}]`（`role`: `primary | secondary | accent | neutral`）
   - `typography`：`{display_font, body_font, notes}`
   - `visual_style`：1–2 段摄影/构图/光线与质感描述
   - `dos` / `donts`：各 3–6 条明确可执行规则
   - `logos` / `references`：用 `local_path` 或 `data_uri` 传入本地 Logo 与代表性参考图（`kind`: `on_brand | off_brand | source`）
3. 若店铺尚无有效主 VI，可直接存为 `status="active"`；若已有生效主 VI，先存为 `status="draft"` 并提示用户在 `#/brand-vi` 对比确认或解决冲突。
4. 调用 `save_brand_vi(..., source_mode="imported")`，引导用户在 `#/brand-vi` 审阅视觉画板。

## 路径 B：用户尚无 VI（白板共创）

1. 先读任务与店铺上下文：`get_task("TSK-xxx")`，复用已有店铺资料（[brand-context](../brand-context/SKILL.md)、商品图、`shop_profile`），只向用户补问缺失的方向偏好（人群气质、参考品牌、禁忌元素）。
2. 在白板上用 `create_frame` + 3-tier 生图 + `compose` 制作 **2–3 套差异明显的视觉方向卡**（每套含主辅色条、字体气质与 1–2 张应用场景参考图），并列钉在画布上供人圈选和批注。
3. 根据用户在白板上的标注收敛最终方向，调用 `save_brand_vi(..., source_mode="co_created", source_task_code="TSK-xxx", status="active")` 发布到 `#/brand-vi`。

## 完成判断

另一位执行者打开 `#/brand-vi` 或调用 `get_task` 时，无需再翻聊天记录即可看清主色、字体、画面气质、禁用项与官方 Logo。
