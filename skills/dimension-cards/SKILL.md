---
name: dimension-cards
description: 商业 AIGC 确定性工作流：把任意可复用资产（商品器物、人物服装、宠物 IP、骑行装备等）拆分为正交维度卡，按品类专项约束洗卡、2→1 结构融合并按严格顺序合图。
---

# Dimension Cards — 商业 AIGC 确定性方法

任意商业拍摄主体（咖啡杯、狗、折叠车、服装模特或定制道具）都可以拆解为互相独立的**维度卡（Dimension Cards）**，每一维只锁定一类物理或视觉真相，存入资产库或钉在任务画布 `Asset Lock` 卡上长期复用：

| 维度轴 (`axis`) | 锁定内容 | 典型示例 |
| :--- | :--- | :--- |
| `identity` | 外观、五官、Logo 字形、涂装与材质细节（`#FFFFFF` 多视角标准卡） | 马克杯正/侧/Logo 卡；柯基面部毛色卡；车架涂装卡；模特纯白T正脸卡 |
| `geometry` | 物理尺寸、比例关系与正交轮廓（用确定性脚本出底稿后洗成灰白模） | 9.5×8.2cm 杯身 + 18cm 参考手；158/164/175cm 身材三视图；20寸轮径车架几何 |
| `pose` | 机位仰俯、交互握持、关节动作或摆放状态（单主体中性灰白模） | 手持举杯 30°；坐姿仰望；斜靠墙 15° 停放；扶帽檐站姿 |
| `modifier` | 可替换配件、穿搭、包装或季节挂件（`#FFFFFF` 独立卡） | 杯垫/杯盖；正反透明人服装 + 鞋包特写；项圈/胸背带；车包/水壶架 |
| `fused_structure` | `geometry + pose` 2→1 融合后的单主体结构白模 | 融合了 158cm 身材或小号杯身的最终单人/单物姿态白模 |

## 核心确定性铁律

1. **先用确定性几何出尺度底稿，再洗白模**：生图模型自己画不准跨批次统一比例尺。先调用 `render_scale_blueprint` 生成无任何文字/数字的 `#FFFFFF` 几何比例底稿，再按需要洗成冷灰雕塑白模。
2. **绝不把 `geometry` 和 `pose` 拆开直接硬喂终稿**：单主体姿态白模的权重会压过三视图或尺寸比例卡（把小杯拉大、把矮身拉高）。只要同时指定了 `geometry` 和 `pose`，必须先执行 **2→1 结构融合** 生成 `fused_structure`（若 `pose` 本身已符合目标尺度可跳过）。
3. **严格输入顺序与防白模串味（Anti-Clay-Bleed）**：
   - 最终合图严格按 `[图 1: fused_structure (或单一 pose/geometry)]` → `[图 2: identity]` → `[图 3..N: modifier]` 顺序传入。
   - 提示词必须显式声明：**图 1 仅作结构/姿态/比例参考，彻底渲染为真实材质（陶瓷釉面、真实肌肤纹理、动物毛发、金属烤漆），绝不残留冷灰雕塑质感或关节黑线**。

## 品类专项约束（Special Modifications）

- **`product_object`（商品 / 器物）**：洗成左正面、中侧面/背面、右 Logo/材质微距的 `1:1` 纯白底标准卡；锁定 Logo 字形、釉面/金属/玻璃反光；若有人手交互，必须带 `18 cm` 参考手或标尺避免手杯比例失真。
- **`human_apparel`（人物 / 服装）**：人脸卡用 `2:3` 纯白底平光白 T 剥离彩光与饰品；服装卡用 `1:1` 正反双面透明人 + 右侧鞋包配饰特写；必须 2→1 融合体型与姿态；声明衣物按面料厚度自然垂坠，不把宽松衣裤紧勒在白模轮廓上。
- **`pet_character`（宠物 / IP 角色）**：锁定品种腿身比、耳型、口鼻长度与不对称斑纹；跨品种参考动作时必须先 2→1 融合；项圈/胸背带自然压在毛发表面不穿模。
- **`vehicle_gear`（骑行 / 户外装备）**：严格锁定轮径圆度、轮车比、辐条与传动侧方向（drive-side）、头标与车架贴花，防止椭圆轮或镜像传动。
- **`custom`（自定义资产）**：按 `ReusableAsset.special_modifications` 中定义的 `wash_notes`、`fusion_rule`、`anti_bleed_clause`、`preserve_details`、`avoid` 执行。

## Crispy 执行闭环

1. 收到任务（如 `TSK-042`）时先调 `get_task`，查看 `board.asset_locks` 与 `reusable_assets`。
2. 对状态为 `raw` 的卡按品类规则洗成 `#FFFFFF` 标准卡并回存（`save_dimension_card`）。
3. 若同时存在 `geometry` 与 `pose` 且缺少 `fused_structure`，先 2→1 融合出 `fused_structure`。
4. 按 `assembly.ordered_reference_uris` 顺序生图，并在 `ingest_generated_image` / `generate_image` 中记录 `dimension_card_refs` 溯源，方便局部重绘（只换一张卡，其余维度纹丝不动）。
