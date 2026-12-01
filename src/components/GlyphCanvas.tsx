import { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minus, Plus, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { getGlyphAnchorPoint } from '../engine/glyphMath';
import {
  CATEGORY_COLORS,
  type BlendedGlyphResult,
  type BlendLayer,
  type BlendMethod,
  type DesignPhilosophy,
  type FontCategory,
  type GlyphAspectSettings,
  type OverlayVisibility,
  type RegistrationMode,
  type StageViewState,
} from '../engine/types';
import { GlyphVolume3D, type GlyphVolume3DHandle } from './GlyphVolume3D';

type AccordionSection = 'blend' | 'aspects' | 'fonts';

interface GlyphCanvasProps {
  selectedChar: string;
  onSelectChar: (char: string) => void;
  isCustomizedChar: boolean;
  blended: BlendedGlyphResult;
  layers: BlendLayer[];
  readyFontCount: number;
  totalCatalogCount: number;
  overlay: OverlayVisibility;
  registrationMode: RegistrationMode;
  onChangeRegistrationMode: (mode: RegistrationMode) => void;
  blendMethod: BlendMethod;
  onChangeBlendMethod: (method: BlendMethod) => void;
  shapeFilled: boolean;
  onToggleShapeFilled: () => void;
  fillCutoff: number;
  onChangeFillCutoff: (cutoff: number) => void;
  darkProof: boolean;
  stageView: StageViewState;
  onChangeStageView: (next: StageViewState) => void;
  reliefHeight: number;
  onChangeReliefHeight: (height: number) => void;
  show3DContours: boolean;
  show3DCutoffSlice: boolean;
  enabledCategories: Record<FontCategory, boolean>;
  onToggleCategory: (category: FontCategory) => void;
  editScope: 'global' | 'char';
  onChangeEditScope: (scope: 'global' | 'char') => void;
  effectiveSettings: GlyphAspectSettings;
  onUpdateSettings: (patch: Partial<GlyphAspectSettings>) => void;
  onResetCharOverride: () => void;
  onOpenFontPool: () => void;
  onOpenAspects: () => void;
  onOpenCatalog: () => void;
}

const QUICK_CHARS = ['R', 'A', 'G', 'Q', 'S', 'a', 'g', 'e', '8', '&'];

const REGISTRATION_OPTIONS: { mode: RegistrationMode; label: string; title: string }[] = [
  { mode: 'baseline', label: 'Baseline', title: 'Metrics Origin (Baseline y=0, LSB x=0)' },
  { mode: 'bbox-center', label: 'BBox Center', title: 'Glyph Bounding-Box Center' },
  { mode: 'upper-counter', label: 'Upper Counter', title: 'Register on Upper Interior Counter' },
  { mode: 'lower-counter', label: 'Lower Counter', title: 'Register on Lower Interior Counter' },
];

const PHILOSOPHIES: { id: DesignPhilosophy; label: string }[] = [
  { id: 'balanced', label: 'Balanced' },
  { id: 'humanist', label: 'Humanist' },
  { id: 'swiss', label: 'Swiss' },
  { id: 'inktrap', label: 'Ink-Trap' },
  { id: 'didone', label: 'Didone' },
];

const CATEGORY_CONTROLS: { key: FontCategory; label: string }[] = [
  { key: 'sans-serif', label: 'Sans-Serif' },
  { key: 'serif', label: 'Serif' },
  { key: 'display', label: 'Display' },
  { key: 'monospace', label: 'Monospace' },
  { key: 'handwriting', label: 'Handwriting' },
];

export function GlyphCanvas({
  selectedChar,
  onSelectChar,
  isCustomizedChar,
  blended,
  layers,
  totalCatalogCount,
  overlay,
  registrationMode,
  onChangeRegistrationMode,
  blendMethod,
  onChangeBlendMethod,
  shapeFilled,
  onToggleShapeFilled,
  fillCutoff,
  onChangeFillCutoff,
  darkProof,
  stageView,
  onChangeStageView,
  reliefHeight,
  onChangeReliefHeight,
  show3DContours,
  show3DCutoffSlice,
  enabledCategories,
  onToggleCategory,
  editScope,
  onChangeEditScope,
  effectiveSettings,
  onUpdateSettings,
  onResetCharOverride,
  onOpenFontPool,
  onOpenAspects,
  onOpenCatalog,
}: GlyphCanvasProps) {
  const [openSection, setOpenSection] = useState<AccordionSection | null>(null);

  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const corpusCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenGhostRef = useRef<HTMLCanvasElement | null>(null);
  const path2dCacheRef = useRef<Map<string, Path2D>>(new Map());
  const volume3DRef = useRef<GlyphVolume3DHandle | null>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  const zoom = stageView.zoom;
  const pan = { x: stageView.panX, y: stageView.panY };

  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });

  const visibleLayerIds = useMemo(
    () => new Set(layers.filter((l) => l.visible).map((l) => l.id)),
    [layers]
  );
  const { metrics } = blended;
  const adv = Math.max(240, metrics.advanceWidth);

  const vbWidth = 1440 / zoom;
  const vbHeight = 1280 / zoom;
  const centerX = adv * 0.5 - pan.x;
  const centerY = -245 - pan.y;
  const vbX = centerX - vbWidth / 2;
  const vbY = centerY - vbHeight / 2;

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: stageView.panX,
      origY: stageView.panY,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragRef.current.active) return;
    const dx = ((e.clientX - dragRef.current.startX) * 1.4) / zoom;
    const dy = ((e.clientY - dragRef.current.startY) * 1.4) / zoom;
    onChangeStageView({
      ...stageView,
      panX: dragRef.current.origX + dx,
      panY: dragRef.current.origY + dy,
    });
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const handleZoomOut = () => {
    if (blendMethod === '3d') {
      volume3DRef.current?.zoomOut();
      return;
    }
    onChangeStageView({
      ...stageView,
      zoom: Math.max(0.45, Number((zoom - 0.25).toFixed(2))),
    });
  };

  const handleZoomIn = () => {
    if (blendMethod === '3d') {
      volume3DRef.current?.zoomIn();
      return;
    }
    onChangeStageView({
      ...stageView,
      zoom: Math.min(4, Number((zoom + 0.25).toFixed(2))),
    });
  };

  const resetView = () => {
    if (blendMethod === '3d') {
      volume3DRef.current?.resetView();
      return;
    }
    onChangeStageView({
      zoom: 1,
      panX: 0,
      panY: 0,
      orbitTheta: 0,
      orbitPhi: Math.PI / 2,
    });
  };

  const handleExpandAndFit = () => {
    setOpenSection(null);
    resetView();
  };

  const paperBg = darkProof ? '#111318' : '#F4F4F0';
  const gridMinor = darkProof ? 'rgba(255,255,255,0.032)' : 'rgba(20,20,19,0.032)';
  const gridMajor = darkProof ? 'rgba(255,255,255,0.068)' : 'rgba(20,20,19,0.068)';
  const metricLineColor = darkProof ? 'rgba(148,163,184,0.3)' : 'rgba(100,116,139,0.3)';
  const metricTextColor = darkProof ? '#94A3B8' : '#64748B';
  const derivedFill = shapeFilled
    ? darkProof
      ? '#F8FAFC'
      : '#141413'
    : 'none';
  const derivedStroke = overlay.showOverlay
    ? darkProof
      ? '#F8FAFC'
      : '#141413'
    : 'none';

  const visibleOverlays = useMemo(
    () =>
      blended.sourceOverlays.filter(
        (src) =>
          visibleLayerIds.has(src.layerId) &&
          (enabledCategories[src.category as FontCategory] ?? true)
      ),
    [blended.sourceOverlays, visibleLayerIds, enabledCategories]
  );
  const pinnedOverlays = useMemo(
    () => visibleOverlays.filter((src) => src.pinned),
    [visibleOverlays]
  );
  const corpusOverlays = useMemo(
    () => visibleOverlays.filter((src) => !src.pinned),
    [visibleOverlays]
  );

  // First-load build-in: source font outlines appear one by one over ~4s.
  const [revealProgress, setRevealProgress] = useState(1);
  const [revealStarted, setRevealStarted] = useState(false);
  const corpusCount = corpusOverlays.length;
  useEffect(() => {
    if (revealStarted || corpusCount < 12) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    setRevealStarted(true);
  }, [corpusCount, revealStarted]);
  useEffect(() => {
    if (!revealStarted) return;
    const DURATION = 4500;
    const start = performance.now();
    let raf = 0;
    setRevealProgress(0);
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / DURATION);
      setRevealProgress(1 - Math.pow(1 - t, 1.8)); // ease-out
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [revealStarted]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const l of layers) {
      counts[l.category] = (counts[l.category] || 0) + 1;
    }
    return counts;
  }, [layers]);

  const activeAnchorPoint = useMemo(() => {
    if (registrationMode === 'baseline' || blended.derivedContours.length === 0) {
      return null;
    }
    return getGlyphAnchorPoint(blended.derivedContours, registrationMode);
  }, [blended.derivedContours, registrationMode]);

  useEffect(() => {
    const el = stageBoxRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setStageSize({ width: rect.width, height: rect.height });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // High-DPI 2D canvas pass for 500+ source outlines or Fill Ghost density field
  useEffect(() => {
    if (blendMethod === '3d') return;
    const canvas = corpusCanvasRef.current;
    if (!canvas) return;
    const { width, height } = stageSize;
    if (width <= 0 || height <= 0) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, targetW, targetH);

    if (!overlay.showOverlay) {
      return;
    }

    const scale = Math.min(width / vbWidth, height / vbHeight);
    const offsetX = (width - vbWidth * scale) / 2 - vbX * scale;
    const offsetY = (height - vbHeight * scale) / 2 - vbY * scale;

    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offsetX, dpr * offsetY);

    if (blendMethod === 'fill-ghost') {
      const gf = blended.ghostField;
      if (!gf) return;

      let off = offscreenGhostRef.current;
      if (!off) {
        off = document.createElement('canvas');
        offscreenGhostRef.current = off;
      }
      if (off.width !== gf.width || off.height !== gf.height) {
        off.width = gf.width;
        off.height = gf.height;
      }
      const octx = off.getContext('2d');
      if (!octx) return;

      const img = octx.createImageData(gf.width, gf.height);
      const data = img.data;
      // Constant ghost pattern: colour/opacity depend ONLY on density, never on the cutoff.
      // (The cutoff only moves the outline stroke.) Soft violet mist -> deep ink core.
      const lo = darkProof ? [96, 120, 214] : [138, 150, 232];
      const hi = darkProof ? [236, 244, 255] : [18, 22, 64];
      const mid = darkProof ? [150, 196, 255] : [72, 62, 168];

      for (let imgY = 0; imgY < gf.height; imgY++) {
        const fieldRow = gf.height - 1 - imgY;
        const srcOff = fieldRow * gf.width;
        const dstRowOff = imgY * gf.width * 4;
        for (let c = 0; c < gf.width; c++) {
          const val = gf.values[srcOff + c];
          if (val <= 0.004) continue;
          const t = val > 1 ? 1 : val;
          const eased = t * t * (3 - 2 * t); // smoothstep
          // two-stage gradient lo -> mid -> hi
          const k = eased < 0.5 ? eased * 2 : (eased - 0.5) * 2;
          const from = eased < 0.5 ? lo : mid;
          const to = eased < 0.5 ? mid : hi;
          const idx = dstRowOff + c * 4;
          data[idx] = from[0] + (to[0] - from[0]) * k;
          data[idx + 1] = from[1] + (to[1] - from[1]) * k;
          data[idx + 2] = from[2] + (to[2] - from[2]) * k;
          data[idx + 3] = Math.round(10 + Math.pow(t, 0.85) * 215);
        }
      }
      octx.putImageData(img, 0, 0);

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      // Soften the last of the grid stair-stepping: blur by ~0.8 field cell (device px).
      const cellDevicePx = ((gf.maxX - gf.minX) / Math.max(1, gf.width - 1)) * scale * dpr;
      ctx.filter = `blur(${Math.min(8, Math.max(0.5, cellDevicePx * 0.8)).toFixed(2)}px)`;
      ctx.drawImage(
        off,
        gf.minX,
        -gf.maxY,
        gf.maxX - gf.minX,
        gf.maxY - gf.minY
      );
      ctx.filter = 'none';
      return;
    }

    if (!overlay.corpusCloud || corpusOverlays.length === 0) {
      return;
    }

    ctx.lineWidth = 0.9 / scale;
    ctx.globalAlpha = 0.14;

    const cache = path2dCacheRef.current;
    if (cache.size > 1500) cache.clear();

    const revealCount = Math.ceil(corpusOverlays.length * revealProgress);
    for (let i = 0; i < revealCount; i++) {
      const src = corpusOverlays[i];
      if (!src.svgPath) continue;
      // newest outlines fade in for a smoother build
      ctx.globalAlpha = i > revealCount - 6 ? 0.14 * ((revealCount - i) / 6) : 0.14;
      let p2d = cache.get(src.svgPath);
      if (!p2d) {
        p2d = new Path2D(src.svgPath);
        cache.set(src.svgPath, p2d);
      }
      ctx.strokeStyle = src.color;
      ctx.stroke(p2d);
    }
  }, [
    blendMethod,
    blended.ghostField,
    corpusOverlays,
    revealProgress,
    darkProof,
    overlay.showOverlay,
    overlay.corpusCloud,
    stageSize,
    vbX,
    vbY,
    vbWidth,
    vbHeight,
  ]);

  const toggleSection = (section: AccordionSection) => {
    setOpenSection((curr) => (curr === section ? null : section));
  };

  // Surface tokens (translucent textured backdrop without backdrop-blur so WebGL never stalls)
  const hairline = darkProof ? 'border-white/15' : 'border-[#D5D4CD]';
  const textPrimary = darkProof ? 'text-slate-100' : 'text-[#141413]';
  const textMuted = darkProof ? 'text-slate-400' : 'text-[#5E5D58]';
  const chipIdle = darkProof
    ? 'text-slate-400 hover:text-slate-100 border-white/15'
    : 'text-[#5E5D58] hover:text-[#141413] border-[#D5D4CD]';
  const chipActive = darkProof
    ? 'bg-slate-100 text-[#111318] border-slate-100'
    : 'bg-[#141413] text-white border-[#141413]';

  const { serif, height, philosophy, geometricPrecision, strokeWeight } = effectiveSettings;
  const activeZoomPercent = Math.round(zoom * 100);

  return (
    <div
      className="flex-1 flex flex-col min-h-0 select-none transition-colors"
      style={{ backgroundColor: paperBg }}
    >
      {/* Top Control Strip Above the Canvas: Quick Glyph Selector + Recessive Corner Zoom/Expand */}
      <div className="shrink-0 px-4 sm:px-7 pt-1 pb-2 flex items-center justify-between gap-x-4">
        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full min-w-0">
          {QUICK_CHARS.map((ch) => {
            const active = selectedChar === ch;
            return (
              <button
                key={ch}
                type="button"
                onClick={() => onSelectChar(ch)}
                aria-label={`Inspect glyph ${ch}`}
                aria-pressed={active}
                className={`px-1 py-0.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-[15px] sm:text-[13px] font-mono transition-colors cursor-pointer border-b-[1.5px] shrink-0 ${
                  active
                    ? darkProof
                      ? 'text-sky-400 border-sky-400 font-semibold'
                      : 'text-[#141413] border-[#141413] font-semibold'
                    : `${textMuted} border-transparent hover:${textPrimary}`
                }`}
              >
                {ch}
              </button>
            );
          })}

          <input
            type="text"
            aria-label="Type any character to inspect"
            maxLength={2}
            value={selectedChar}
            onChange={(e) => {
              const val = e.target.value;
              if (val.length > 0) onSelectChar(val.slice(-1));
            }}
            className={`w-11 min-h-11 sm:w-6 sm:min-h-0 py-0.5 text-center font-mono text-[13px] font-semibold bg-transparent border-b border-dashed focus:outline-none focus:border-solid shrink-0 ${
              darkProof
                ? 'text-slate-100 border-white/30 focus:border-sky-400'
                : 'text-[#141413] border-[#141413]/30 focus:border-[#1D4ED8]'
            }`}
            title="Type any character"
          />
        </div>

        {/* Recessive Zoom & Expand Corner Controls Above Canvas */}
        <div
          className={`hidden sm:flex items-center gap-0.5 font-mono text-[11px] tabular-nums shrink-0 opacity-55 hover:opacity-100 transition-opacity ${textMuted}`}
        >
          <button
            type="button"
            onClick={handleZoomOut}
            aria-label="Zoom out"
            title="Zoom out"
            className={`p-1 transition-colors cursor-pointer hover:${textPrimary}`}
          >
            <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={resetView}
            aria-label="Reset zoom"
            title="Reset zoom to 100%"
            className={`px-1 min-w-[2.75rem] text-center cursor-pointer hover:${textPrimary}`}
          >
            {activeZoomPercent}%
          </button>
          <button
            type="button"
            onClick={handleZoomIn}
            aria-label="Zoom in"
            title="Zoom in"
            className={`p-1 transition-colors cursor-pointer hover:${textPrimary}`}
          >
            <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleExpandAndFit}
            aria-label="Expand and fit canvas"
            title="Fit glyph & collapse controls"
            className={`p-1 ml-0.5 transition-colors cursor-pointer hover:${textPrimary}`}
          >
            <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Main Drafting Canvas / 3D Viewport + Responsive Settings */}
      <div className="relative flex-1 flex flex-col min-h-0">
        <section
          aria-label="Type Stage Drafting Canvas"
          ref={stageBoxRef}
          className="relative w-full h-[50dvh] min-h-[300px] sm:h-[56dvh] md:h-auto md:flex-1 md:min-h-0 overflow-hidden"
          style={{ backgroundColor: paperBg }}
        >
        {blendMethod === '3d' ? (
          <GlyphVolume3D
            ref={volume3DRef}
            ghostField={blended.ghostField}
            metrics={metrics}
            reliefHeight={reliefHeight}
            fillCutoff={fillCutoff}
            darkProof={darkProof}
            showContours={show3DContours}
            showCutoffSlice={show3DCutoffSlice}
            showMetricGuides={overlay.metricGuides}
            viewState={stageView}
            onViewChange={onChangeStageView}
          />
        ) : (
          <>
            <canvas
              ref={corpusCanvasRef}
              aria-hidden="true"
              className="absolute inset-0 w-full h-full pointer-events-none"
            />

            <svg
              data-testid="glyph-vector-canvas"
              viewBox={`${vbX} ${vbY} ${vbWidth} ${vbHeight}`}
              className="absolute inset-0 z-[1] w-full h-full cursor-grab active:cursor-grabbing"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onWheel={(e) => {
                const delta = e.deltaY > 0 ? -0.1 : 0.1;
                onChangeStageView({
                  ...stageView,
                  zoom: Math.min(4, Math.max(0.45, Number((zoom + delta).toFixed(2)))),
                });
              }}
            >
              <defs>
                <pattern id="grid-minor" width="25" height="25" patternUnits="userSpaceOnUse">
                  <path d="M 25 0 L 0 0 0 25" fill="none" stroke={gridMinor} strokeWidth="1" />
                </pattern>
                <pattern id="grid-major" width="100" height="100" patternUnits="userSpaceOnUse">
                  <rect width="100" height="100" fill="url(#grid-minor)" />
                  <path d="M 100 0 L 0 0 0 100" fill="none" stroke={gridMajor} strokeWidth="1.1" />
                </pattern>
              </defs>

              {overlay.showOverlay && (
                <rect
                  x={vbX - 400}
                  y={vbY - 400}
                  width={vbWidth + 800}
                  height={vbHeight + 800}
                  fill="url(#grid-major)"
                />
              )}

              {overlay.showOverlay && overlay.metricGuides && (
                <g aria-hidden="true">
                  {[
                    { label: `ASC ${metrics.ascender}`, y: -metrics.ascender },
                    { label: `CAP ${metrics.capHeight}`, y: -metrics.capHeight },
                    { label: `x-H ${metrics.xHeight}`, y: -metrics.xHeight },
                    { label: 'BASE 0', y: 0 },
                    { label: `DESC ${metrics.descender}`, y: -metrics.descender },
                  ].map((line) => (
                    <g key={line.label}>
                      <line
                        x1={vbX - 200}
                        y1={line.y}
                        x2={vbX + vbWidth + 200}
                        y2={line.y}
                        stroke={line.y === 0 ? '#1D4ED8' : metricLineColor}
                        strokeWidth={line.y === 0 ? 1.4 : 0.9}
                        strokeDasharray={line.y === 0 ? undefined : '5 5'}
                      />
                      <text
                        x={vbX + 26 / zoom}
                        y={line.y - 6 / zoom}
                        fill={line.y === 0 ? '#1D4ED8' : metricTextColor}
                        fontSize={11 / zoom}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {line.label}
                      </text>
                    </g>
                  ))}

                  <line x1={0} y1={-1100} x2={0} y2={500} stroke={metricLineColor} strokeWidth="1" />
                  <line
                    x1={adv}
                    y1={-1100}
                    x2={adv}
                    y2={500}
                    stroke={metricLineColor}
                    strokeWidth="1"
                    strokeDasharray="4 4"
                  />
                </g>
              )}

              {overlay.showOverlay && overlay.sourceOutlines && (
                <g>
                  {pinnedOverlays.map((src) => (
                    <path
                      key={src.layerId}
                      d={src.svgPath}
                      fill="none"
                      stroke={src.color}
                      strokeWidth={1.65 / zoom}
                      strokeDasharray={`${6 / zoom} ${4 / zoom}`}
                      strokeOpacity={0.88}
                    />
                  ))}
                </g>
              )}

              {overlay.showOverlay && overlay.morphVectors && (
                <g opacity={0.55}>
                  {blended.morphVectors.map((vec, idx) => (
                    <line
                      key={idx}
                      x1={vec.from.x}
                      y1={-vec.from.y}
                      x2={vec.to.x}
                      y2={-vec.to.y}
                      stroke={vec.color}
                      strokeWidth={1 / zoom}
                    />
                  ))}
                </g>
              )}

              <path
                data-testid="derived-glyph-path"
                d={blended.derivedSvgPath}
                fill={derivedFill}
                fillRule="nonzero"
                stroke={derivedStroke}
                strokeWidth={overlay.showOverlay ? 2.1 / zoom : 0}
                strokeLinejoin="round"
              />

              {overlay.showOverlay && overlay.anchorNodes && (
                <g>
                  {blended.derivedContours.map((ring, rIdx) =>
                    ring.map((pt, pIdx) =>
                      pIdx % 2 === 0 ? (
                        <circle
                          key={`${rIdx}-${pIdx}`}
                          cx={pt.x}
                          cy={-pt.y}
                          r={2.5 / zoom}
                          fill={darkProof ? '#111318' : '#FFFFFF'}
                          stroke="#1D4ED8"
                          strokeWidth={1.1 / zoom}
                        />
                      ) : null
                    )
                  )}
                </g>
              )}

              {overlay.showOverlay && activeAnchorPoint && (
                <g aria-hidden="true" data-testid="overlay-anchor-reticle">
                  <circle
                    cx={activeAnchorPoint.x}
                    cy={-activeAnchorPoint.y}
                    r={14 / zoom}
                    fill="none"
                    stroke="#1D4ED8"
                    strokeWidth={1.3 / zoom}
                    strokeOpacity={0.75}
                  />
                  <line
                    x1={activeAnchorPoint.x - 22 / zoom}
                    y1={-activeAnchorPoint.y}
                    x2={activeAnchorPoint.x + 22 / zoom}
                    y2={-activeAnchorPoint.y}
                    stroke="#1D4ED8"
                    strokeWidth={1.1 / zoom}
                    strokeOpacity={0.75}
                  />
                  <line
                    x1={activeAnchorPoint.x}
                    y1={-activeAnchorPoint.y - 22 / zoom}
                    x2={activeAnchorPoint.x}
                    y2={-activeAnchorPoint.y + 22 / zoom}
                    stroke="#1D4ED8"
                    strokeWidth={1.1 / zoom}
                    strokeOpacity={0.75}
                  />
                </g>
              )}
            </svg>
          </>
        )}
        </section>

        {/* Progressive-Disclosure Accordion: Below glyphs on mobile, floating upper-right on desktop */}
        <div className="relative w-full px-4 pt-2 pb-6 md:p-0 md:absolute md:top-3 md:right-7 md:z-10 md:w-[272px] md:max-h-[calc(100%-24px)] flex flex-col md:pointer-events-none">
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute -inset-x-3 -top-3 -bottom-5 md:-top-8 md:-bottom-16 md:-left-24 md:-right-7 transition-opacity duration-200 ${
              darkProof
                ? 'settings-textured-spread-dark'
                : openSection
                  ? 'settings-textured-spread'
                  : 'settings-textured-spread-collapsed'
            }`}
          />
          <aside
            aria-label="Typeface Controls"
            className={`relative z-10 pointer-events-auto w-full md:min-h-0 md:overflow-y-auto studio-scroll border-t ${hairline} bg-transparent`}
          >
          {/* 1. BLEND */}
          <div className={`border-b ${hairline}`}>
            <button
              type="button"
              onClick={() => toggleSection('blend')}
              aria-expanded={openSection === 'blend'}
              className={`w-full py-2.5 px-1 flex items-center justify-between text-left cursor-pointer transition-colors ${textPrimary}`}
            >
              <span className="text-[11px] font-mono uppercase tracking-[0.14em] font-medium">
                Blend
              </span>
              {openSection === 'blend' ? (
                <Minus className={`w-3.5 h-3.5 ${textMuted}`} aria-hidden="true" />
              ) : (
                <Plus className={`w-3.5 h-3.5 ${textMuted}`} aria-hidden="true" />
              )}
            </button>

            {openSection === 'blend' && (
              <div className="px-1 pb-3.5 pt-1 space-y-3.5">
                <div>
                  <div className={`text-[10.5px] font-mono uppercase tracking-wider mb-1.5 ${textMuted}`}>
                    Method
                  </div>
                  <div role="group" aria-label="Blend version" className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'outline', label: 'Outline' },
                        { id: 'fill-ghost', label: 'Ghost' },
                        { id: '3d', label: '3D' },
                      ] as const
                    ).map((item) => {
                      const active = blendMethod === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => onChangeBlendMethod(item.id)}
                          aria-pressed={active}
                          className={`py-1.5 text-[11.5px] font-medium border transition-colors cursor-pointer ${
                            active ? chipActive : chipIdle
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {blendMethod !== '3d' && (
                  <div className="flex items-center justify-between">
                    <span className={`text-[11px] ${textMuted}`}>Fill Shape</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={shapeFilled}
                      aria-label="Toggle derived shape fill"
                      onClick={onToggleShapeFilled}
                      className={`px-2.5 py-1 text-[11px] font-mono border transition-colors cursor-pointer ${
                        shapeFilled ? chipActive : chipIdle
                      }`}
                    >
                      {shapeFilled ? 'On' : 'Off'}
                    </button>
                  </div>
                )}

                {/* Unified Cutoff Control across Outline, Ghost, and 3D */}
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <label htmlFor="blend-density-cutoff" className={textMuted}>
                      Density Cutoff
                    </label>
                    <span className={`font-mono tabular-nums font-medium ${textPrimary}`}>
                      {Math.round(fillCutoff * 100)}%
                    </span>
                  </div>
                  <input
                    id="blend-density-cutoff"
                    type="range"
                    aria-label="Density cutoff threshold"
                    min={10}
                    max={90}
                    step={1}
                    value={Math.round(fillCutoff * 100)}
                    onChange={(e) => onChangeFillCutoff(Number(e.target.value) / 100)}
                    className="w-full studio-slider"
                  />
                </div>

                {blendMethod === '3d' && (
                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <label htmlFor="relief-height-slider" className={textMuted}>
                        3D Relief Height
                      </label>
                      <span className={`font-mono tabular-nums font-medium ${textPrimary}`}>
                        {reliefHeight} UPM
                      </span>
                    </div>
                    <input
                      id="relief-height-slider"
                      type="range"
                      aria-label="3D relief elevation scale"
                      min={60}
                      max={260}
                      step={5}
                      value={reliefHeight}
                      onChange={(e) => onChangeReliefHeight(Number(e.target.value))}
                      className="w-full studio-slider"
                    />
                  </div>
                )}

                <div>
                  <div className={`text-[10.5px] font-mono uppercase tracking-wider mb-1.5 ${textMuted}`}>
                    Registration
                  </div>
                  <div
                    role="group"
                    aria-label="Overlay and blend registration"
                    className="grid grid-cols-2 gap-1"
                  >
                    {REGISTRATION_OPTIONS.map((opt) => {
                      const active = registrationMode === opt.mode;
                      return (
                        <button
                          key={opt.mode}
                          type="button"
                          title={opt.title}
                          onClick={() => onChangeRegistrationMode(opt.mode)}
                          aria-pressed={active}
                          className={`py-1.5 px-2 text-[11px] font-medium border transition-colors cursor-pointer truncate ${
                            active ? chipActive : chipIdle
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 2. FONTS */}
          <div className={`border-b ${hairline}`}>
            <button
              type="button"
              onClick={() => toggleSection('fonts')}
              aria-expanded={openSection === 'fonts'}
              className={`w-full py-2.5 px-1 flex items-center justify-between text-left cursor-pointer transition-colors ${textPrimary}`}
            >
              <span className="text-[11px] font-mono uppercase tracking-[0.14em] font-medium">
                Fonts
              </span>
              {openSection === 'fonts' ? (
                <Minus className={`w-3.5 h-3.5 ${textMuted}`} aria-hidden="true" />
              ) : (
                <Plus className={`w-3.5 h-3.5 ${textMuted}`} aria-hidden="true" />
              )}
            </button>

            {openSection === 'fonts' && (
              <div className="px-1 pb-3.5 pt-1 space-y-3">
                <div>
                  <div className={`text-[10.5px] font-mono uppercase tracking-wider mb-1.5 ${textMuted}`}>
                    Categories
                  </div>
                  <div
                    role="group"
                    aria-label="Core font categories"
                    className="space-y-1"
                  >
                    {CATEGORY_CONTROLS.map((cat) => {
                      const active = enabledCategories[cat.key];
                      const accent = CATEGORY_COLORS[cat.key] || '#1D4ED8';
                      const count = categoryCounts[cat.key] || 0;
                      return (
                        <button
                          key={cat.key}
                          type="button"
                          onClick={() => onToggleCategory(cat.key)}
                          aria-pressed={active}
                          aria-label={`Toggle ${cat.label} fonts`}
                          className={`w-full flex items-center justify-between px-2 py-1.5 text-[11.5px] border transition-colors cursor-pointer ${
                            active
                              ? `${textPrimary} ${hairline} bg-black/[0.025]`
                              : `${textMuted} ${hairline} opacity-55 hover:opacity-85`
                          }`}
                        >
                          <span className="inline-flex items-center gap-2 min-w-0">
                            <span
                              aria-hidden="true"
                              className="w-2 h-2 inline-block shrink-0"
                              style={{ backgroundColor: active ? accent : 'currentColor' }}
                            />
                            <span className={active ? 'font-medium' : 'line-through'}>
                              {cat.label}
                            </span>
                          </span>
                          <span className="font-mono text-[10.5px] tabular-nums shrink-0">
                            {count > 0 ? `${count} · ` : ''}
                            {active ? 'On' : 'Off'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={onOpenFontPool}
                    className={`py-1.5 px-2 text-[11px] font-medium border transition-colors cursor-pointer ${chipIdle}`}
                  >
                    Pool ({layers.length})
                  </button>
                  <button
                    type="button"
                    onClick={onOpenCatalog}
                    className={`py-1.5 px-2 text-[11px] font-medium border transition-colors cursor-pointer ${chipIdle}`}
                  >
                    {totalCatalogCount > 0 ? `${totalCatalogCount.toLocaleString()} Catalog` : 'Catalog'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 3. ASPECTS */}
          <div className={`border-b ${hairline}`}>
            <button
              type="button"
              onClick={() => toggleSection('aspects')}
              aria-expanded={openSection === 'aspects'}
              className={`w-full py-2.5 px-1 flex items-center justify-between text-left cursor-pointer transition-colors ${textPrimary}`}
            >
              <span className="text-[11px] font-mono uppercase tracking-[0.14em] font-medium">
                Aspects
              </span>
              {openSection === 'aspects' ? (
                <Minus className={`w-3.5 h-3.5 ${textMuted}`} aria-hidden="true" />
              ) : (
                <Plus className={`w-3.5 h-3.5 ${textMuted}`} aria-hidden="true" />
              )}
            </button>

            {openSection === 'aspects' && (
              <div className="px-1 pb-3.5 pt-1 space-y-3">
                <div className="flex items-center gap-1">
                  <div role="group" aria-label="Aspect edit scope" className="grid grid-cols-2 gap-1 flex-1">
                    <button
                      type="button"
                      onClick={() => onChangeEditScope('global')}
                      aria-pressed={editScope === 'global'}
                      className={`py-1 text-[11px] font-medium border transition-colors cursor-pointer ${
                        editScope === 'global' ? chipActive : chipIdle
                      }`}
                    >
                      Global
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeEditScope('char')}
                      aria-pressed={editScope === 'char'}
                      className={`py-1 text-[11px] font-medium border transition-colors cursor-pointer ${
                        editScope === 'char' ? chipActive : chipIdle
                      }`}
                    >
                      Glyph &lsquo;{selectedChar}&rsquo;
                    </button>
                  </div>
                  {isCustomizedChar && (
                    <button
                      type="button"
                      onClick={onResetCharOverride}
                      title={`Reset '${selectedChar}' to global`}
                      className={`p-1.5 border cursor-pointer ${chipIdle}`}
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <label className={textMuted}>
                      <input
                        type="checkbox"
                        checked={serif.enabled}
                        onChange={(e) => onUpdateSettings({ serif: { ...serif, enabled: e.target.checked } })}
                        className="mr-1.5 accent-blue-700 cursor-pointer"
                      />
                      Serif Flare
                    </label>
                    <span className={`font-mono tabular-nums ${textPrimary}`}>
                      {Math.round(serif.intensity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={150}
                    step={5}
                    disabled={!serif.enabled}
                    value={Math.round(serif.intensity * 100)}
                    onChange={(e) =>
                      onUpdateSettings({ serif: { ...serif, intensity: Number(e.target.value) / 100 } })
                    }
                    className="w-full studio-slider"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className={textMuted}>Height Scale</span>
                    <span className={`font-mono tabular-nums ${textPrimary}`}>
                      {height.scale.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={75}
                    max={130}
                    step={1}
                    value={Math.round(height.scale * 100)}
                    onChange={(e) =>
                      onUpdateSettings({ height: { ...height, enabled: true, scale: Number(e.target.value) / 100 } })
                    }
                    className="w-full studio-slider"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className={textMuted}>Stroke Weight</span>
                    <span className={`font-mono tabular-nums ${textPrimary}`}>
                      {strokeWeight.offset > 0 ? `+${strokeWeight.offset}` : strokeWeight.offset} UPM
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-40}
                    max={40}
                    step={1}
                    value={strokeWeight.offset}
                    onChange={(e) =>
                      onUpdateSettings({
                        strokeWeight: { enabled: Number(e.target.value) !== 0, offset: Number(e.target.value) },
                      })
                    }
                    className="w-full studio-slider"
                  />
                </div>

                <div>
                  <div className={`text-[10.5px] font-mono uppercase tracking-wider mb-1.5 ${textMuted}`}>
                    Philosophy
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {PHILOSOPHIES.map((p) => {
                      const active = philosophy.enabled && philosophy.mode === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              philosophy: { ...philosophy, enabled: true, mode: p.id },
                            })
                          }
                          className={`px-2 py-1 text-[10.5px] font-medium border transition-colors cursor-pointer ${
                            active ? chipActive : chipIdle
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className={`flex items-center justify-between text-[11.5px] cursor-pointer pt-0.5 ${textPrimary}`}>
                  <span>Geometric Grid Snap</span>
                  <input
                    type="checkbox"
                    checked={geometricPrecision.enabled}
                    onChange={(e) =>
                      onUpdateSettings({
                        geometricPrecision: { ...geometricPrecision, enabled: e.target.checked },
                      })
                    }
                    className="accent-blue-700 cursor-pointer"
                  />
                </label>

                <button
                  type="button"
                  onClick={onOpenAspects}
                  className={`w-full py-1.5 text-[11px] font-medium border transition-colors cursor-pointer ${chipIdle}`}
                >
                  Open Full Aspect Inspector
                </button>
              </div>
            )}
          </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
