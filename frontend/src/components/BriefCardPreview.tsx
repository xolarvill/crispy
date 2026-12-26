/**
 * Extensible hover preview catalog & renderer for the Add Brief Card menu.
 *
 * Each section ships with a crisp built-in visual diagram (`kind: "component"`),
 * and the `BriefCardPreviewMedia` contract natively accepts animated images
 * (GIF/WebP) or looping video clips (MP4/WebM) when you want to drop in real demos.
 */
import { useEffect, useState } from "react";
import type { BriefSection } from "../boards";
import { inferBriefMediaHue } from "../board-visual";
import { defaultCameraLightingState } from "../camera-lighting";
import { CameraLightingPreviewSvg } from "./CameraLightingVisual";

export type BriefCardPreviewMedia =
  | { kind: "component" }
  | { kind: "image"; src: string; alt?: string }
  | { kind: "video"; src: string; poster?: string; loop?: boolean };

export type BriefCardPreviewSpec = {
  section: BriefSection;
  titleEn: string;
  titleZh: string;
  summaryEn: string;
  summaryZh: string;
  highlightsEn: string[];
  highlightsZh: string[];
  media: BriefCardPreviewMedia;
};

export const BRIEF_CARD_PREVIEW_CATALOG: Record<BriefSection, BriefCardPreviewSpec> = {
  goal: {
    section: "goal",
    titleEn: "Goal & Idea",
    titleZh: "核心想法与目标",
    summaryEn: "Anchor the task's core creative objective so every agent output stays aligned.",
    summaryZh: "明确本次创作的核心目标与方向，确保后续 Agent 输出不跑偏。",
    highlightsEn: ["Objective", "Key message", "Success bar"],
    highlightsZh: ["核心目标", "主诉求", "验收标准"],
    media: { kind: "component" },
  },
  deliverables: {
    section: "deliverables",
    titleEn: "Output Size & Deliverables",
    titleZh: "输出尺寸与交付规格",
    summaryEn: "Pick image or video mode, channel presets, aspect ratio, resolution tier, and exact pixels.",
    summaryZh: "切换图片/视频类型、渠道预设、画幅比例、分辨率档位与精确像素。",
    highlightsEn: ["Image / Video", "Aspect ratio", "Exact px"],
    highlightsZh: ["图/视切换", "画幅比例", "精确像素"],
    media: { kind: "component" },
  },
  asset_lock: {
    section: "asset_lock",
    titleEn: "Asset Dimensions Lock",
    titleZh: "资产维度锁（确定性）",
    summaryEn: "Lock identity, geometry blueprint, pose, and modifiers — with 2→1 structural fusion before synthesis.",
    summaryZh: "锁定主体身份、比例蓝图、姿态与修饰层，并提示先做 2→1 结构融合再合成。",
    highlightsEn: ["Identity + Geo", "2→1 Fusion", "KB reusable"],
    highlightsZh: ["身份+比例", "2→1 融合", "资产库复用"],
    media: { kind: "component" },
  },
  camera_lighting: {
    section: "camera_lighting",
    titleEn: "Camera Lens & Lighting",
    titleZh: "镜头与布光引导",
    summaryEn: "Live studio preview with interactive light compass, focal length, angle, color temp, and visual guide.",
    summaryZh: "带实时棚拍取景预览、主光方位盘、焦段机位、色温及可点击图解参考。",
    highlightsEn: ["Live preview", "Light compass", "Visual guide"],
    highlightsZh: ["实时取景", "布光罗盘", "图解参考"],
    media: { kind: "component" },
  },
  channel: {
    section: "channel",
    titleEn: "Channel & Audience",
    titleZh: "渠道与受众",
    summaryEn: "Specify where the creative runs and who it speaks to (e.g. TikTok Shop, IG Reels, PDP).",
    summaryZh: "定义投放渠道、目标人群与阅读语境（如 TikTok、小红书、详情页）。",
    highlightsEn: ["Platform", "Audience", "Placement"],
    highlightsZh: ["投放渠道", "目标受众", "展示场景"],
    media: { kind: "component" },
  },
  constraints: {
    section: "constraints",
    titleEn: "Must-Haves & Avoid",
    titleZh: "必含与禁忌",
    summaryEn: "Guardrails for brand safety: required badges, label preservation, and styles to avoid.",
    summaryZh: "约束必须保留的卖点/包装元素，以及明确禁止出现的视觉或文案。",
    highlightsEn: ["Must keep", "Hard avoid", "Compliance"],
    highlightsZh: ["必须保留", "明确禁止", "合规红线"],
    media: { kind: "component" },
  },
  copy: {
    section: "copy",
    titleEn: "Copy & Tone",
    titleZh: "文案与语气",
    summaryEn: "Draft hooks, headlines, CTA, and voice notes directly alongside your visual references.",
    summaryZh: "紧挨视觉参考记录标题钩子、正文卖点、CTA 与品牌语气要求。",
    highlightsEn: ["Hook", "Headline & CTA", "Brand voice"],
    highlightsZh: ["黄金钩子", "标题与CTA", "语气风格"],
    media: { kind: "component" },
  },
  references: {
    section: "references",
    titleEn: "Visual Direction",
    titleZh: "视觉方向",
    summaryEn: "Capture mood, palette, texture, and composition cues to steer art direction.",
    summaryZh: "归纳情绪氛围、配色方案、材质肌理与构图关键词，统一美术方向。",
    highlightsEn: ["Mood & style", "Palette", "Composition"],
    highlightsZh: ["情绪风格", "配色", "构图参考"],
    media: { kind: "component" },
  },
  brand_vi: {
    section: "brand_vi",
    titleEn: "Brand VI",
    titleZh: "品牌 VI",
    summaryEn: "Attach brand colors, typography, logo usage, and do/don't rules to keep assets on-brand.",
    summaryZh: "引用品牌色板、字体规范、Logo 用法与视觉禁忌，保证输出调性一致。",
    highlightsEn: ["Palette", "Typography", "Do / Don't"],
    highlightsZh: ["品牌色", "字体规范", "红黑榜"],
    media: { kind: "component" },
  },
  custom: {
    section: "custom",
    titleEn: "Custom Card",
    titleZh: "自定义卡片",
    summaryEn: "A flexible key-value card for any extra creative spec, checklist, or experiment note.",
    summaryZh: "灵活的键值对卡片，适合补充任意自定义参数、清单或实验备注。",
    highlightsEn: ["Key-value", "Flexible notes", "Agent-readable"],
    highlightsZh: ["自定义字段", "补充说明", "Agent可读"],
    media: { kind: "component" },
  },
};

function BuiltinSectionDiagram({ section }: { section: BriefSection }) {
  if (section === "camera_lighting") {
    return (
      <CameraLightingPreviewSvg
        state={defaultCameraLightingState("moody_ambient")}
        compact
      />
    );
  }

  return (
    <svg viewBox="0 0 240 136" className="board-brief-preview-svg" aria-hidden="true">
      <rect width="240" height="136" fill="#f7f5f0" />
      {section === "goal" && (
        <g>
          <rect x="20" y="20" width="200" height="96" rx="10" fill="#fffdf9" stroke="#ea580c" strokeWidth="1.5" />
          <rect x="34" y="34" width="44" height="14" rx="7" fill="#ffedd5" />
          <circle cx="43" cy="41" r="3" fill="#ea580c" />
          <rect x="50" y="39" width="20" height="4" rx="2" fill="#ea580c" opacity="0.7" />
          <rect x="34" y="59" width="142" height="9" rx="4" fill="#1c1917" opacity="0.82" />
          <rect x="34" y="76" width="168" height="6" rx="3" fill="#78716c" opacity="0.45" />
          <rect x="34" y="88" width="128" height="6" rx="3" fill="#78716c" opacity="0.35" />
          <circle cx="196" cy="41" r="10" fill="#fff7ed" stroke="#ea580c" strokeWidth="1.4" />
          <circle cx="196" cy="41" r="5" fill="none" stroke="#ea580c" strokeWidth="1.2" />
          <circle cx="196" cy="41" r="1.8" fill="#ea580c" />
        </g>
      )}
      {section === "deliverables" && (
        <g>
          <rect x="20" y="18" width="200" height="100" rx="10" fill="#fffdf9" stroke="#3b82f6" strokeWidth="1.5" />
          <rect x="34" y="34" width="38" height="38" rx="5" fill="#dbeafe" stroke="#2563eb" strokeWidth="1.4" />
          <text x="53" y="57" textAnchor="middle" fontSize="10" fontWeight="700" fill="#1d4ed8">1:1</text>
          <rect x="82" y="30" width="36" height="48" rx="5" fill="#eff6ff" stroke="#60a5fa" strokeWidth="1.2" />
          <text x="100" y="58" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#2563eb">3:4</text>
          <rect x="128" y="38" width="76" height="40" rx="5" fill="#eff6ff" stroke="#60a5fa" strokeWidth="1.2" />
          <text x="166" y="61" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#2563eb">16:9</text>
          <rect x="34" y="88" width="48" height="16" rx="8" fill="#2563eb" />
          <text x="58" y="99" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#fff">2K</text>
          <rect x="88" y="88" width="40" height="16" rx="8" fill="#eff6ff" stroke="#93c5fd" />
          <text x="108" y="99" textAnchor="middle" fontSize="8.5" fontWeight="600" fill="#1d4ed8">4K</text>
          <rect x="136" y="88" width="68" height="16" rx="4" fill="#f1f5f9" />
          <text x="170" y="99" textAnchor="middle" fontSize="8" fontWeight="600" fill="#334155">1080×1440</text>
        </g>
      )}
      {section === "asset_lock" && (
        <g>
          <rect x="16" y="22" width="54" height="42" rx="7" fill="#eff6ff" stroke="#3b82f6" strokeWidth="1.3" />
          <circle cx="43" cy="39" r="9" fill="#93c5fd" />
          <text x="43" y="58" textAnchor="middle" fontSize="7.5" fontWeight="700" fill="#1e40af">ID</text>
          <rect x="16" y="72" width="54" height="42" rx="7" fill="#ffffff" stroke="#3b82f6" strokeDasharray="3 2" strokeWidth="1.2" />
          <rect x="32" y="80" width="22" height="18" rx="2" fill="none" stroke="#1d4ed8" strokeWidth="1.2" />
          <text x="43" y="108" textAnchor="middle" fontSize="7.5" fontWeight="700" fill="#1e40af">GEO</text>
          <path d="M74 43 L92 64 M74 93 L92 72" stroke="#2563eb" strokeWidth="1.6" strokeLinecap="round" />
          <rect x="96" y="42" width="58" height="52" rx="8" fill="#dbeafe" stroke="#2563eb" strokeWidth="1.6" />
          <text x="125" y="65" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#1e3a8a">2→1</text>
          <text x="125" y="79" textAnchor="middle" fontSize="7.5" fontWeight="600" fill="#1e40af">FUSED</text>
          <path d="M158 68 L174 68" stroke="#1d4ed8" strokeWidth="1.8" strokeLinecap="round" />
          <rect x="178" y="34" width="46" height="68" rx="8" fill="#1d4ed8" />
          <circle cx="201" cy="60" r="11" fill="#dbeafe" />
          <text x="201" y="90" textAnchor="middle" fontSize="8" fontWeight="700" fill="#fff">FINAL</text>
        </g>
      )}
      {section === "channel" && (
        <g>
          <rect x="20" y="24" width="58" height="88" rx="10" fill="#fffdf9" stroke="#ea580c" strokeWidth="1.4" />
          <rect x="30" y="36" width="38" height="46" rx="5" fill="#ffedd5" />
          <text x="49" y="98" textAnchor="middle" fontSize="8" fontWeight="700" fill="#9a3412">TikTok</text>
          <rect x="91" y="24" width="58" height="88" rx="10" fill="#fffdf9" stroke="#fb923c" strokeWidth="1.2" />
          <rect x="101" y="36" width="38" height="38" rx="5" fill="#fff7ed" stroke="#fdba74" />
          <text x="120" y="98" textAnchor="middle" fontSize="8" fontWeight="700" fill="#9a3412">IG</text>
          <rect x="162" y="24" width="58" height="88" rx="10" fill="#fffdf9" stroke="#fb923c" strokeWidth="1.2" />
          <rect x="172" y="42" width="38" height="24" rx="4" fill="#fff7ed" stroke="#fdba74" />
          <text x="191" y="98" textAnchor="middle" fontSize="8" fontWeight="700" fill="#9a3412">PDP</text>
        </g>
      )}
      {section === "constraints" && (
        <g>
          <rect x="20" y="22" width="200" height="92" rx="10" fill="#fffdf9" stroke="#ea580c" strokeWidth="1.4" />
          <rect x="34" y="36" width="172" height="28" rx="7" fill="#ecfdf5" stroke="#86efac" />
          <circle cx="48" cy="50" r="6" fill="#16a34a" />
          <path d="M45 50 l2 2 4 -4" stroke="#fff" strokeWidth="1.5" fill="none" strokeLinecap="round" />
          <rect x="62" y="47" width="110" height="6" rx="3" fill="#166534" opacity="0.65" />
          <rect x="34" y="72" width="172" height="28" rx="7" fill="#fef2f2" stroke="#fca5a5" />
          <circle cx="48" cy="86" r="6" fill="#dc2626" />
          <path d="M45.5 83.5 l5 5 M50.5 83.5 l-5 5" stroke="#fff" strokeWidth="1.5" fill="none" strokeLinecap="round" />
          <rect x="62" y="83" width="96" height="6" rx="3" fill="#991b1b" opacity="0.65" />
        </g>
      )}
      {section === "copy" && (
        <g>
          <rect x="20" y="20" width="200" height="96" rx="10" fill="#fffdf9" stroke="#ea580c" strokeWidth="1.4" />
          <rect x="34" y="34" width="42" height="14" rx="4" fill="#ffedd5" />
          <text x="55" y="44" textAnchor="middle" fontSize="8" fontWeight="700" fill="#c2410c">HOOK</text>
          <rect x="82" y="37" width="122" height="8" rx="3" fill="#1c1917" opacity="0.8" />
          <rect x="34" y="59" width="170" height="6" rx="3" fill="#78716c" opacity="0.48" />
          <rect x="34" y="71" width="144" height="6" rx="3" fill="#78716c" opacity="0.35" />
          <rect x="34" y="88" width="66" height="18" rx="9" fill="#ea580c" />
          <text x="67" y="100" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#fff">CTA →</text>
        </g>
      )}
      {section === "references" && (
        <g>
          <rect x="20" y="18" width="92" height="100" rx="8" fill="#dbeafe" stroke="#3b82f6" strokeWidth="1.4" />
          <circle cx="66" cy="54" r="18" fill="#93c5fd" />
          <path d="M28 102 L58 72 L80 92 L92 80 L106 102 Z" fill="#2563eb" opacity="0.6" />
          <rect x="120" y="18" width="100" height="46" rx="8" fill="#eff6ff" stroke="#60a5fa" strokeWidth="1.2" />
          <circle cx="144" cy="41" r="10" fill="#3b82f6" opacity="0.7" />
          <circle cx="170" cy="41" r="10" fill="#60a5fa" opacity="0.75" />
          <circle cx="196" cy="41" r="10" fill="#bfdbfe" />
          <rect x="120" y="72" width="100" height="46" rx="8" fill="#eff6ff" stroke="#60a5fa" strokeWidth="1.2" />
          <rect x="134" y="86" width="72" height="6" rx="3" fill="#1d4ed8" opacity="0.6" />
          <rect x="134" y="98" width="52" height="6" rx="3" fill="#60a5fa" opacity="0.6" />
        </g>
      )}
      {(section === "custom" || section === "brand_vi") && (
        <g>
          <rect x="20" y="20" width="200" height="96" rx="10" fill="#fffdf9" stroke="#ea580c" strokeWidth="1.4" />
          {[36, 62, 88].map((y, idx) => (
            <g key={y}>
              <rect x="34" y={y} width="54" height="16" rx="4" fill="#ffedd5" />
              <rect x="96" y={y} width={idx === 1 ? 88 : 110} height="16" rx="4" fill="#f5f5f4" stroke="#e7e5e4" />
            </g>
          ))}
        </g>
      )}
    </svg>
  );
}

export function BriefCardPreviewCard({
  section,
  zh,
  mediaOverride,
}: {
  section: BriefSection;
  zh: boolean;
  mediaOverride?: BriefCardPreviewMedia;
}) {
  const spec = BRIEF_CARD_PREVIEW_CATALOG[section] ?? BRIEF_CARD_PREVIEW_CATALOG.custom;
  const media = mediaOverride ?? spec.media;
  const hue = inferBriefMediaHue(section);
  const [mediaFailed, setMediaFailed] = useState(false);

  const mediaSrc = media.kind === "image" || media.kind === "video" ? media.src : "";
  useEffect(() => {
    setMediaFailed(false);
  }, [media.kind, mediaSrc]);

  return (
    <div className={`board-brief-preview is-media-${hue}`} role="tooltip">
      <div className="board-brief-preview-stage">
        {media.kind === "video" && !mediaFailed ? (
          <video
            className="board-brief-preview-media"
            src={media.src}
            poster={media.poster}
            autoPlay
            muted
            loop={media.loop ?? true}
            playsInline
            onError={() => setMediaFailed(true)}
          />
        ) : media.kind === "image" && !mediaFailed ? (
          <img
            className="board-brief-preview-media"
            src={media.src}
            alt={media.alt ?? (zh ? spec.titleZh : spec.titleEn)}
            onError={() => setMediaFailed(true)}
          />
        ) : (
          <BuiltinSectionDiagram section={section} />
        )}
      </div>
      <div className="board-brief-preview-body">
        <div className="board-brief-preview-head">
          <strong>{zh ? spec.titleZh : spec.titleEn}</strong>
          <span className={`board-brief-preview-hue is-${hue}`}>
            {hue === "image"
              ? zh
                ? "图片"
                : "Image"
              : hue === "video"
                ? zh
                  ? "视频"
                  : "Video"
                : zh
                  ? "文字"
                  : "Text"}
          </span>
        </div>
        <p>{zh ? spec.summaryZh : spec.summaryEn}</p>
        <div className="board-brief-preview-tags">
          {(zh ? spec.highlightsZh : spec.highlightsEn).map((tag) => (
            <span key={tag}>{tag}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
