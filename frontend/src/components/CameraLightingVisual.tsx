/**
 * Live SVG studio visual demonstration & clickable numbered Visual Guide
 * for the Camera & Lighting Brief Card (Issue #28).
 */
import { useId, useState } from "react";
import { BookOpen, ChevronUp } from "lucide-react";
import {
  ANGLE_OPTIONS,
  COLOR_TEMP_OPTIONS,
  LENS_OPTIONS,
  LIGHT_DIRECTIONS,
  LIGHT_QUALITY_OPTIONS,
  TEXTURE_OPTIONS,
  defaultCameraLightingState,
  secondaryLightDirection,
  type CameraLightingState,
} from "../camera-lighting";

export function CameraLightingPreviewSvg({
  state,
  compact = false,
}: {
  state: CameraLightingState;
  compact?: boolean;
}) {
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, "");

  const lens = LENS_OPTIONS.find((item) => item.key === state.lens) ?? LENS_OPTIONS[1];
  const angle = ANGLE_OPTIONS.find((item) => item.key === state.angle) ?? ANGLE_OPTIONS[1];
  const dir =
    LIGHT_DIRECTIONS.find((item) => item.key === state.lightDirection) ?? LIGHT_DIRECTIONS[1];
  const quality =
    LIGHT_QUALITY_OPTIONS.find((item) => item.key === state.lightQuality) ??
    LIGHT_QUALITY_OPTIONS[0];
  const temp =
    COLOR_TEMP_OPTIONS.find((item) => item.key === state.colorTemp) ?? COLOR_TEMP_OPTIONS[0];
  const fillDir = secondaryLightDirection(state.lightDirection);

  const hasBokeh = state.textures.includes("bokeh_orbs");
  const hasGrain =
    state.textures.includes("subtle_grain") || state.textures.includes("phone_720p_pores");
  const hasShadowDetail = state.textures.includes("shadow_detail");
  const hasCrispMaterial = state.textures.includes("crisp_material");

  const W = 240;
  const H = 136;
  const cx = W / 2;
  const horizonY = angle.horizonY;
  const subjY = 74 + angle.subjectOffsetY;
  const sphereR = 23;
  const pedTopY = subjY + sphereR - 2;
  const pedH = 26;

  // Highlight position on sphere driven by primary key vector
  const keyCx = 50 + dir.keyVec[0] * 30;
  const keyCy = 46 + dir.keyVec[1] * 28;
  const highlightOpacity = 0.25 + quality.contrast * 0.7;

  // Cast shadow on studio floor driven by light direction
  const shadowCx = cx + dir.shadowVec[0] * 38;
  const shadowCy = pedTopY + pedH - 2 + dir.shadowVec[1] * 14;
  const shadowRx = 26 + Math.abs(dir.shadowVec[0]) * 18;
  const shadowRy = 6.5 + Math.abs(dir.shadowVec[1]) * 4.5;

  // Rim / fill highlight side
  const isBacklit = Boolean(dir.isBacklit);
  const rimSide = state.secondaryLight ? fillDir.keyVec[0] : dir.keyVec[0];
  const rimColor =
    state.lightQuality === "dusk_practical"
      ? "#60a5fa"
      : state.secondaryLight
        ? "#fcd34d"
        : temp.keyColor;

  const bgGradId = `bg-${uid}`;
  const floorGradId = `fl-${uid}`;
  const sphereGradId = `sp-${uid}`;
  const pedGradId = `pd-${uid}`;
  const shadowBlurId = `sh-${uid}`;
  const bokehBlurId = `bk-${uid}`;
  const beamGradId = `bm-${uid}`;
  const lampGradId = `lm-${uid}`;
  const grainId = `gr-${uid}`;
  const clipId = `cl-${uid}`;

  const floorDarkness = hasShadowDetail ? 0.35 : 0.62;
  const beamStartX = cx + dir.keyVec[0] * 125;
  const beamStartY = dir.isBacklit ? -8 : 10;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className={`board-cam-svg${compact ? " is-compact" : ""}`}
      role="img"
      aria-label={`${lens.shortEn} ${angle.shortEn} ${dir.shortEn} ${quality.shortEn}`}
    >
      <defs>
        <clipPath id={clipId}>
          <rect x="0" y="0" width={W} height={H} rx="6" />
        </clipPath>

        <linearGradient id={bgGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={temp.backdropTop} />
          <stop offset="100%" stopColor={temp.backdropBottom} />
        </linearGradient>

        <linearGradient id={floorGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={temp.ambientColor} stopOpacity={0.26} />
          <stop offset="100%" stopColor="#09090b" stopOpacity={floorDarkness} />
        </linearGradient>

        <radialGradient id={sphereGradId} cx={`${keyCx}%`} cy={`${keyCy}%`} r="68%">
          <stop offset="0%" stopColor={temp.keyColor} stopOpacity={highlightOpacity} />
          <stop offset="38%" stopColor="#e7e5e4" stopOpacity={0.82} />
          <stop offset="76%" stopColor={temp.ambientColor} stopOpacity={hasShadowDetail ? 0.56 : 0.34} />
          <stop offset="100%" stopColor="#18181b" stopOpacity={hasShadowDetail ? 0.72 : 0.94} />
        </radialGradient>

        <linearGradient
          id={pedGradId}
          x1={dir.keyVec[0] < 0 ? "0%" : "100%"}
          y1="0%"
          x2={dir.keyVec[0] < 0 ? "100%" : "0%"}
          y2="0%"
        >
          <stop offset="0%" stopColor={temp.keyColor} stopOpacity={0.55 + quality.contrast * 0.25} />
          <stop offset="52%" stopColor="#78716c" stopOpacity={0.62} />
          <stop offset="100%" stopColor="#1c1917" stopOpacity={hasShadowDetail ? 0.65 : 0.92} />
        </linearGradient>

        <filter id={shadowBlurId} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation={Math.max(1.2, quality.shadowBlur * 0.55)} />
        </filter>

        <filter id={bokehBlurId} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation={Math.max(1.5, lens.bgBlur * 0.55)} />
        </filter>

        <radialGradient id={beamGradId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={temp.keyColor} stopOpacity={0.34} />
          <stop offset="100%" stopColor={temp.keyColor} stopOpacity="0" />
        </radialGradient>

        <radialGradient id={lampGradId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#fde68a" stopOpacity="0.95" />
          <stop offset="35%" stopColor="#f59e0b" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
        </radialGradient>

        <filter id={grainId}>
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.9"
            numOctaves="2"
            stitchTiles="stitch"
          />
          <feColorMatrix type="saturate" values="0" />
          <feComponentTransfer>
            <feFuncA type="linear" slope="0.09" />
          </feComponentTransfer>
        </filter>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        {/* Studio cyclorama backdrop */}
        <rect x="0" y="0" width={W} height={H} fill={`url(#${bgGradId})`} />

        {/* Ambient bokeh orbs (and distant lights) */}
        {(hasBokeh || state.lightQuality === "dusk_practical") && (
          <g filter={`url(#${bokehBlurId})`}>
            <circle cx={42} cy={38} r={hasBokeh ? 14 : 9} fill={temp.keyColor} opacity={hasBokeh ? 0.24 : 0.14} />
            <circle cx={194} cy={34} r={hasBokeh ? 18 : 10} fill={temp.ambientColor} opacity={hasBokeh ? 0.28 : 0.16} />
            {hasBokeh && (
              <>
                <circle cx={68} cy={62} r={9} fill="#fef3c7" opacity={0.18} />
                <circle cx={170} cy={58} r={11} fill={temp.keyColor} opacity={0.16} />
              </>
            )}
          </g>
        )}

        {/* Dusk practical warm lamp orb */}
        {state.lightQuality === "dusk_practical" && (
          <g>
            <circle cx={192} cy={52} r={28} fill={`url(#${lampGradId})`} />
            <circle cx={192} cy={52} r={5} fill="#fef3c7" opacity={0.95} />
          </g>
        )}

        {/* Light quality environmental shafts */}
        {state.lightQuality === "soft_window" && (
          <polygon
            points={`${beamStartX - 28},${beamStartY} ${beamStartX + 34},${beamStartY} ${cx + 58},${horizonY + 24} ${cx - 58},${horizonY + 24}`}
            fill={`url(#${beamGradId})`}
            opacity={0.42}
          />
        )}
        {state.lightQuality === "hard_sun" && (
          <polygon
            points={`${beamStartX - 10},${beamStartY} ${beamStartX + 18},${beamStartY} ${cx + 34},${horizonY + 34} ${cx - 34},${horizonY + 34}`}
            fill={temp.keyColor}
            opacity={0.16}
          />
        )}
        {state.lightQuality === "softbox_rim" && (
          <rect
            x={dir.keyVec[0] < 0 ? 18 : W - 56}
            y={16}
            width={38}
            height={52}
            rx={4}
            fill={temp.keyColor}
            opacity={0.18}
            stroke={temp.keyColor}
            strokeOpacity={0.35}
            strokeWidth={1}
          />
        )}

        {/* Perspective studio floor + horizon grid */}
        <g transform={`rotate(${angle.tiltDeg} ${cx} ${H / 2})`}>
          <rect x="-20" y={horizonY} width={W + 40} height={H - horizonY + 24} fill={`url(#${floorGradId})`} />
          <line x1="-20" y1={horizonY} x2={W + 20} y2={horizonY} stroke="#ffffff" strokeOpacity="0.14" strokeWidth="0.8" />
          {/* Subtle radiating perspective lines scaled by lens FOV */}
          {[-2.2, -1.1, 0, 1.1, 2.2].map((step) => {
            const spread = step * (52 / lens.fovScale);
            return (
              <line
                key={step}
                x1={cx + step * 16}
                y1={horizonY}
                x2={cx + spread}
                y2={H + 16}
                stroke="#ffffff"
                strokeOpacity="0.06"
                strokeWidth="0.7"
              />
            );
          })}

          {/* Subject group scaled by lens focal length */}
          <g transform={`translate(${cx} ${subjY}) scale(${lens.fovScale}) translate(${-cx} ${-subjY})`}>
            {/* Directional ground cast shadow */}
            <ellipse
              cx={shadowCx}
              cy={shadowCy}
              rx={shadowRx}
              ry={shadowRy}
              fill="#000000"
              opacity={0.28 + quality.contrast * 0.42}
              filter={`url(#${shadowBlurId})`}
            />

            {/* Pedestal cylinder */}
            <rect
              x={cx - 19}
              y={pedTopY}
              width={38}
              height={pedH}
              fill={`url(#${pedGradId})`}
            />
            <ellipse
              cx={cx}
              cy={pedTopY + pedH}
              rx={19}
              ry={5}
              fill="#1c1917"
              opacity={0.85}
            />
            <ellipse
              cx={cx}
              cy={pedTopY}
              rx={19}
              ry={5}
              fill={temp.keyColor}
              opacity={0.32 + quality.contrast * 0.25}
            />

            {/* Backlit / secondary rim halo */}
            {(isBacklit || state.secondaryLight) && (
              <circle
                cx={cx}
                cy={subjY}
                r={sphereR + 2.2}
                fill="none"
                stroke={rimColor}
                strokeWidth={isBacklit ? 2.6 : 1.8}
                strokeOpacity={isBacklit ? 0.85 : 0.72}
                strokeDasharray={isBacklit ? undefined : "48 96"}
                strokeDashoffset={rimSide < 0 ? 18 : -54}
                filter={`url(#${shadowBlurId})`}
              />
            )}

            {/* Main sculpted subject sphere */}
            <circle
              cx={cx}
              cy={subjY}
              r={sphereR}
              fill={`url(#${sphereGradId})`}
            />

            {/* Softbox rectangular specular glint or crisp material sheen */}
            {state.lightQuality === "softbox_rim" && (
              <rect
                x={cx + dir.keyVec[0] * 11 - 4}
                y={subjY + dir.keyVec[1] * 11 - 5}
                width={8}
                height={10}
                rx={2}
                fill="#ffffff"
                opacity={0.78}
              />
            )}
            {hasCrispMaterial && (
              <ellipse
                cx={cx + dir.keyVec[0] * 10}
                cy={subjY + dir.keyVec[1] * 10}
                rx={4.5}
                ry={2.8}
                fill="#ffffff"
                opacity={0.7}
                transform={`rotate(${dir.angleDeg * 0.35} ${cx + dir.keyVec[0] * 10} ${subjY + dir.keyVec[1] * 10})`}
              />
            )}
          </g>
        </g>

        {/* Subtle analog film grain overlay */}
        {hasGrain && (
          <rect
            x="0"
            y="0"
            width={W}
            height={H}
            filter={`url(#${grainId})`}
            opacity="0.7"
          />
        )}
      </g>
    </svg>
  );
}

type GuideTab = "lighting" | "optics" | "temp";

type GuideCardDef = {
  code: string;
  labelEn: string;
  labelZh: string;
  tipEn: string;
  tipZh: string;
  preview: CameraLightingState;
  patch: Partial<Omit<CameraLightingState, "preset">>;
  isActive: (s: CameraLightingState) => boolean;
};

function buildGuideCards(tab: GuideTab): GuideCardDef[] {
  const base = defaultCameraLightingState("studio_product_hero");
  const make = (patch: Partial<Omit<CameraLightingState, "preset">>): CameraLightingState => ({
    ...base,
    textures: [],
    avoids: [],
    secondaryLight: false,
    ...patch,
  });

  if (tab === "lighting") {
    return [
      {
        code: "01",
        labelEn: "45° Key Light",
        labelZh: "前左 45° 主光",
        tipEn: "Rembrandt modeling, sculpted side shadow.",
        tipZh: "经典立体塑形，暗面自然过渡。",
        preview: make({ lightDirection: "front_left", lightQuality: "soft_window" }),
        patch: { lightDirection: "front_left" },
        isActive: (s) => s.lightDirection === "front_left",
      },
      {
        code: "02",
        labelEn: "Side Split Light",
        labelZh: "侧向分割光",
        tipEn: "Strong contrast reveals surface texture.",
        tipZh: "强明暗对比，最易凸显表面肌理。",
        preview: make({ lightDirection: "side_left", lightQuality: "hard_sun" }),
        patch: { lightDirection: "side_left" },
        isActive: (s) => s.lightDirection === "side_left",
      },
      {
        code: "03",
        labelEn: "Back Rim Light",
        labelZh: "轮廓逆光",
        tipEn: "Bright halo edge separates from backdrop.",
        tipZh: "亮边勾勒轮廓，主体从暗部浮现。",
        preview: make({ lightDirection: "rim_back", lightQuality: "softbox_rim" }),
        patch: { lightDirection: "rim_back" },
        isActive: (s) => s.lightDirection === "rim_back",
      },
      {
        code: "04",
        labelEn: "Front Even Fill",
        labelZh: "正面均匀光",
        tipEn: "Clean frontal fill with minimal shadow.",
        tipZh: "正面来光柔和，弱化硬阴影起伏。",
        preview: make({ lightDirection: "front", lightQuality: "ambient_raw" }),
        patch: { lightDirection: "front" },
        isActive: (s) => s.lightDirection === "front",
      },
      {
        code: "05",
        labelEn: "Soft Window",
        labelZh: "单侧柔窗光",
        tipEn: "Broad diffused falloff, gentle edges.",
        tipZh: "大面积漫射光包裹，阴影逐渐淡开。",
        preview: make({ lightDirection: "front_left", lightQuality: "soft_window" }),
        patch: { lightQuality: "soft_window" },
        isActive: (s) => s.lightQuality === "soft_window",
      },
      {
        code: "06",
        labelEn: "Dusk + Lamp",
        labelZh: "黄昏+暖灯双色温",
        tipEn: "Cool twilight meets warm 3200K orb.",
        tipZh: "冷灰蓝环境碰撞 3200K 暖灯点光。",
        preview: make({
          lightDirection: "side_left",
          secondaryLight: true,
          lightQuality: "dusk_practical",
          colorTemp: "dual_cool_3200k",
        }),
        patch: { lightQuality: "dusk_practical", colorTemp: "dual_cool_3200k", secondaryLight: true },
        isActive: (s) => s.lightQuality === "dusk_practical",
      },
      {
        code: "07",
        labelEn: "Studio Softbox",
        labelZh: "棚拍柔光箱",
        tipEn: "Crisp rectangular glint + edge rim.",
        tipZh: "规整棚拍高光配清晰轮廓分离。",
        preview: make({ lightDirection: "front_left", lightQuality: "softbox_rim", secondaryLight: true }),
        patch: { lightQuality: "softbox_rim" },
        isActive: (s) => s.lightQuality === "softbox_rim",
      },
      {
        code: "08",
        labelEn: "Hard Sunlight",
        labelZh: "自然晴日硬光",
        tipEn: "Directional sunbeam, crisp shadow.",
        tipZh: "清晰直射光束与利落投影边缘。",
        preview: make({ lightDirection: "front_right", lightQuality: "hard_sun", colorTemp: "warm_golden_4200k" }),
        patch: { lightQuality: "hard_sun" },
        isActive: (s) => s.lightQuality === "hard_sun",
      },
    ];
  }

  if (tab === "optics") {
    const lensCards: GuideCardDef[] = LENS_OPTIONS.map((opt, idx) => ({
      code: String(idx + 1).padStart(2, "0"),
      labelEn: opt.shortEn,
      labelZh: opt.shortZh,
      tipEn: opt.visualTipEn ?? "",
      tipZh: opt.visualTipZh ?? "",
      preview: make({ lens: opt.key, angle: "three_quarter", lightDirection: "front_left" }),
      patch: { lens: opt.key },
      isActive: (s) => s.lens === opt.key,
    }));
    const angleCards: GuideCardDef[] = ANGLE_OPTIONS.map((opt, idx) => ({
      code: String(idx + 6).padStart(2, "0"),
      labelEn: opt.shortEn,
      labelZh: opt.shortZh,
      tipEn: opt.visualTipEn ?? "",
      tipZh: opt.visualTipZh ?? "",
      preview: make({ lens: "50mm", angle: opt.key, lightDirection: "front_left" }),
      patch: { angle: opt.key },
      isActive: (s) => s.angle === opt.key,
    }));
    return [...lensCards, ...angleCards];
  }

  const tempCards: GuideCardDef[] = COLOR_TEMP_OPTIONS.map((opt, idx) => ({
    code: String(idx + 1).padStart(2, "0"),
    labelEn: opt.shortEn,
    labelZh: opt.shortZh,
    tipEn: opt.visualTipEn ?? "",
    tipZh: opt.visualTipZh ?? "",
    preview: make({ colorTemp: opt.key, lightDirection: "front_left", lightQuality: "soft_window" }),
    patch: { colorTemp: opt.key },
    isActive: (s) => s.colorTemp === opt.key,
  }));

  const texCards: GuideCardDef[] = (["bokeh_orbs", "subtle_grain", "crisp_material"] as const).map(
    (texKey, idx) => {
      const opt = TEXTURE_OPTIONS.find((item) => item.key === texKey)!;
      return {
        code: String(idx + 6).padStart(2, "0"),
        labelEn: opt.shortEn,
        labelZh: opt.shortZh,
        tipEn: opt.visualTipEn ?? "",
        tipZh: opt.visualTipZh ?? "",
        preview: make({
          lightDirection: "front_left",
          lightQuality: texKey === "crisp_material" ? "softbox_rim" : "dusk_practical",
          colorTemp: texKey === "bokeh_orbs" ? "dual_cool_3200k" : "cool_neutral_5200k",
          textures: [texKey],
        }),
        patch: { textures: [texKey] },
        isActive: (s) => s.textures.includes(texKey),
      };
    },
  );

  return [...tempCards, ...texCards];
}

export function CameraLightingStage({
  state,
  zh,
  onApplyPatch,
}: {
  state: CameraLightingState;
  zh: boolean;
  onApplyPatch: (patch: Partial<Omit<CameraLightingState, "preset">>) => void;
}) {
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideTab, setGuideTab] = useState<GuideTab>("lighting");

  const lens = LENS_OPTIONS.find((item) => item.key === state.lens) ?? LENS_OPTIONS[1];
  const angle = ANGLE_OPTIONS.find((item) => item.key === state.angle) ?? ANGLE_OPTIONS[1];
  const dir =
    LIGHT_DIRECTIONS.find((item) => item.key === state.lightDirection) ?? LIGHT_DIRECTIONS[1];
  const quality =
    LIGHT_QUALITY_OPTIONS.find((item) => item.key === state.lightQuality) ??
    LIGHT_QUALITY_OPTIONS[0];
  const temp =
    COLOR_TEMP_OPTIONS.find((item) => item.key === state.colorTemp) ?? COLOR_TEMP_OPTIONS[0];

  const captionText = zh
    ? `${dir.visualTipZh ?? dir.shortZh} ${quality.visualTipZh ?? ""}`.trim()
    : `${dir.visualTipEn ?? dir.shortEn} ${quality.visualTipEn ?? ""}`.trim();

  const cards = guideOpen ? buildGuideCards(guideTab) : [];

  return (
    <div className="board-cam-stage">
      <div className="board-cam-viewport">
        <CameraLightingPreviewSvg state={state} />
        <div className="board-cam-hud is-tl">
          {`${zh ? lens.shortZh : lens.shortEn} · ${zh ? angle.shortZh : angle.shortEn}`}
        </div>
        <div className="board-cam-hud is-tr">
          {`${temp.kelvinLabel} · ${state.secondaryLight ? "2L" : "1L"}`}
        </div>
        <button
          type="button"
          className={`board-cam-guide-toggle${guideOpen ? " is-open" : ""}`}
          aria-expanded={guideOpen}
          onClick={() => setGuideOpen((open) => !open)}
        >
          {guideOpen ? <ChevronUp size={11} /> : <BookOpen size={11} />}
          <span>{zh ? "图解参考" : "Visual Guide"}</span>
        </button>
      </div>
      <p className="board-cam-caption">{captionText}</p>

      {guideOpen ? (
        <div className="board-cam-guide">
          <div className="board-cam-guide-tabs" role="tablist">
            {(
              [
                { key: "lighting", en: "Lighting", zh: "布光光影" },
                { key: "optics", en: "Optics", zh: "镜头机位" },
                { key: "temp", en: "Temp & Finish", zh: "色温质感" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={guideTab === tab.key}
                className={guideTab === tab.key ? "is-active" : ""}
                onClick={() => setGuideTab(tab.key)}
              >
                {zh ? tab.zh : tab.en}
              </button>
            ))}
          </div>
          <div className="board-cam-guide-grid">
            {cards.map((card) => {
              const active = card.isActive(state);
              return (
                <button
                  key={`${guideTab}-${card.code}`}
                  type="button"
                  className={`board-cam-guide-card${active ? " is-active" : ""}`}
                  aria-pressed={active}
                  onClick={() => {
                    if (guideTab === "temp" && card.patch.textures?.length) {
                      const texKey = card.patch.textures[0];
                      const nextTex = state.textures.includes(texKey)
                        ? state.textures.filter((t) => t !== texKey)
                        : [...state.textures, texKey];
                      onApplyPatch({ textures: nextTex });
                    } else {
                      onApplyPatch(card.patch);
                    }
                  }}
                >
                  <div className="board-cam-guide-thumb">
                    <CameraLightingPreviewSvg state={card.preview} compact />
                    <span className="board-cam-guide-code">{card.code}</span>
                  </div>
                  <div className="board-cam-guide-text">
                    <strong>{zh ? card.labelZh : card.labelEn}</strong>
                    <span>{zh ? card.tipZh : card.tipEn}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
