# 按任务选择营销方法

从用户目标、当前店铺/产品、已有产物和证据出发，读取适用的 `SKILL.md`。复用已有且适用的上下文；只询问阻碍当前交付的缺项。可组合方法，不要求串行运行整个营销流程。

| 要做什么 | 方法 | 可交付什么 |
| --- | --- | --- |
| 整理产品知识、定位、品牌语气或事实变更 | [brand-context](brand-context/SKILL.md) | 确认事实与建议变更清单 |
| 导入或共创品牌视觉规范（配色/字体/Logo/风格） | [brand-vi](brand-vi/SKILL.md) | 可在 `#/brand-vi` 展示并复用的 Brand VI |
| 研究市场、竞品或客户问题 | [market-research](market-research/SKILL.md) | 带来源、日期和范围的发现 |
| 拆解竞品营销体系（Offer/广告/搜索/外链/AI 引用/趋势） | [marketing-teardown](marketing-teardown/SKILL.md) | 6 层证据拆解表、AI 引用对比与 5 条可复用打法（优先复用当前 harness 已连接的 Firecrawl） |
| 写社媒、安排内容批次或一稿多用 | [social-content](social-content/SKILL.md) | 帖文、素材需求、排期草稿 |
| 写营销邮件、newsletter、欢迎/召回序列 | [email-campaign](email-campaign/SKILL.md) | 邮件内容与序列规则草稿 |
| 写产品视频、分镜或分析已有视频 | [creative-video](creative-video/SKILL.md) | 脚本、分镜、媒体观察与修改方案 |
| 用维度卡锁死商品/人物/宠物/装备生图确定性 | [dimension-cards](dimension-cards/SKILL.md) | 纯白底维度卡、比例底稿、2→1 结构融合与按序合图 |
| 按本店偏好与实测信任榜调度任意 AIGC 模型/工具 | [aigc-routing](aigc-routing/SKILL.md) | 执行解耦的三步路由、多模态 `ingest_artifact` 回执与交接指令包 |
| 核对具体内容的事实、品牌或渠道交付 | [content-review](content-review/SKILL.md) | 定位到版本和段落的检查意见 |
| 解释内容、渠道或广告表现变化 | [performance-review](performance-review/SKILL.md) | 可比指标、解释与行动建议 |
| 检查订阅/询盘/注册/购买路径 | [conversion-review](conversion-review/SKILL.md) | 漏斗诊断与改进任务 |
| 把已选内容交给发布、排期或人工导出 | [publication-handoff](publication-handoff/SKILL.md) | 版本明确的渠道交付包 |

上下文按需携带：workspace/shop、产品、目标受众、语言/市场、已确认事实与证据、产物版本、当前用户决定。不能把其他店铺的同名产品或过期研究混入当前任务。缺少产品知识时可以局部补充，不要求先运行 brand-context。

现有对象只是可选关联：`Campaign`、`PipelineRun`、`RunVariant`、`VariantAsset`、`ContentSchedule`、`GmMemory`。有真实 ID 才引用；产物可以直接在聊天交付，或按用户要求保存到任务文件。此处产物字段是交接约定，不是已上线的 API schema。

人和 agent 编辑同一份成果，修改后引用新的版本；已经批准的正文待发布时直接准备交付，不重启研究或自动重写。事实修订建议与已确认知识分开，批准、发送和发布遵循当前授权。

这些文件由编码 agent 读取使用，尚未接入后台 agent runtime 或全局技能安装。覆盖、来源和维护方式见 [设计记录](../docs/local-skills-design.md)；静态图片、HTML 邮件渲染、网站编辑等执行任务使用会话已有的专门能力。

## 专项任务

- [活动策划](campaign-plan/SKILL.md) — 从业务目标、预算和现有渠道制作可执行的活动简报与交付时间表。
- [邮件模板与预览](email-template/SKILL.md) — 把已选邮件正文制作成可预览的邮件模板，或检查指定版本的可访问性和投递条件。
- [广告素材变体](ad-creative/SKILL.md) — 按平台、投放版位及商品证据生成可比较的广告文案和素材简报。
- [营销实验设计](experiment-design/SKILL.md) — 把可验证的营销假设写成包含对照、分配、指标及停止规则的实验方案。

本地方法链接到 third_party/marketing 中的固定版本。按子任务读取相应参考；上游示例中的账号、工具占位符、默认发布动作和产品上下文路径，以当前店铺资料与实际授权为准。
