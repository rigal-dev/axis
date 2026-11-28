import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AspectDrawer } from './components/AspectDrawer';
import { ExportModal } from './components/ExportModal';
import { FontCatalogModal } from './components/FontCatalogModal';
import { FontPoolDrawer } from './components/FontPoolDrawer';
import { GlyphCanvas } from './components/GlyphCanvas';
import { GlyphMatrixView } from './components/GlyphMatrixView';
import { SpecimenView } from './components/SpecimenView';
import { TopBar, type WorkspaceTab } from './components/TopBar';
import {
  blendPreNormalizedGlyph,
  resolveAspectSettings,
  type PreNormalizedSourceEntry,
} from './engine/glyphMath';
import {
  DEFAULT_ASPECT_SETTINGS,
  DEFAULT_CATEGORY_WEIGHTS,
  LAYER_COLORS,
  type BlendLayer,
  type BlendMethod,
  type CategoryWeightMap,
  type CharacterOverrideMap,
  type FontCatalogItem,
  type FontCategory,
  type GlyphAspectSettings,
  type OverlayVisibility,
  type PreNormalizedGlyphPayload,
  type RegistrationMode,
  type StageViewState,
} from './engine/types';
import {
  fetchBatchGlyphVectors,
  fetchFontPool,
  poolItemsToLayers,
} from './services/fontLoader';

const POOL_SIZE = 1000;

const DEFAULT_OVERLAY: OverlayVisibility = {
  showOverlay: true,
  sourceOutlines: true,
  corpusCloud: true,
  morphVectors: true,
  anchorNodes: true,
  metricGuides: true,
};

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('inspector');
  const [familyName, setFamilyName] = useState('AxisBlend Grotesk');

  const [layers, setLayers] = useState<BlendLayer[]>([]);
  const [enabledCategories, setEnabledCategories] = useState<Record<FontCategory, boolean>>({
    'sans-serif': true,
    serif: true,
    display: true,
    monospace: true,
    handwriting: true,
  });
  const [totalCatalogCount, setTotalCatalogCount] = useState<number>(0);
  const [readyFontIds, setReadyFontIds] = useState<Set<string>>(() => new Set());
  const [warming, setWarming] = useState<boolean>(true);
  const [glyphPayloads, setGlyphPayloads] = useState<
    Map<string, PreNormalizedGlyphPayload>
  >(() => new Map());

  const [selectedChar, setSelectedChar] = useState('R');
  const [editScope, setEditScope] = useState<'global' | 'char'>('global');
  const [globalSettings, setGlobalSettings] = useState<GlyphAspectSettings>(
    DEFAULT_ASPECT_SETTINGS
  );
  const [overrides, setOverrides] = useState<CharacterOverrideMap>({});

  const [registrationMode, setRegistrationMode] =
    useState<RegistrationMode>('baseline');
  const [blendMethod, setBlendMethod] = useState<BlendMethod>('outline');
  const [shapeFilled, setShapeFilled] = useState<boolean>(false);
  const [fillCutoff, setFillCutoff] = useState<number>(0.5);

  // Progressive disclosure drawers & modals (closed on entry so the Type Stage leads)
  const [stageView, setStageView] = useState<StageViewState>({
    zoom: 1,
    panX: 0,
    panY: 0,
    orbitTheta: 0,
    orbitPhi: Math.PI / 2,
  });
  const [reliefHeight, setReliefHeight] = useState(150);
  const [fontPoolOpen, setFontPoolOpen] = useState(false);
  const [aspectDrawerOpen, setAspectDrawerOpen] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const removedFontIdsRef = useRef<Set<string>>(new Set());

  // Sync Google open web font pool & poll while server finishes warming all fonts
  useEffect(() => {
    let cancelled = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;

    const syncPool = async () => {
      try {
        const res = await fetchFontPool(POOL_SIZE);
        if (cancelled) return;

        const readySet = new Set(res.readyIds);
        const poolIds = new Set(res.fonts.map((f) => f.id));
        const filteredPool = res.fonts.filter(
          (f) => !removedFontIdsRef.current.has(f.id)
        );

        setTotalCatalogCount(res.totalCatalog);
        setReadyFontIds((prev) => {
          if (prev.size === readySet.size && [...readySet].every((id) => prev.has(id))) {
            return prev;
          }
          const next = new Set(prev);
          for (const id of readySet) next.add(id);
          return next;
        });
        setWarming(res.warming);

        setLayers((prev) => {
          const nextPoolLayers = poolItemsToLayers(filteredPool, readySet, prev);
          const customAdded = prev.filter((l) => !poolIds.has(l.fontId));
          const merged = [...customAdded, ...nextPoolLayers];
          if (
            merged.length === prev.length &&
            merged.every((l, idx) => l.id === prev[idx].id && l.loaded === prev[idx].loaded)
          ) {
            return prev;
          }
          return merged;
        });

        if (res.warming) {
          pollTimer = setTimeout(syncPool, 350);
        }
      } catch {
        if (!cancelled) {
          setWarming(false);
        }
      }
    };

    syncPool();

    return () => {
      cancelled = true;
      if (pollTimer) clearTimeout(pollTimer);
    };
  }, []);

  // Fetch batch normalized contours for all ready + pinned fonts for the active character
  const targetLayerKey = useMemo(() => {
    return layers
      .filter((l) => l.pinned || readyFontIds.has(l.fontId) || l.loaded)
      .map((l) => `${l.fontId}:${l.weight}`)
      .join(',');
  }, [layers, readyFontIds]);

  useEffect(() => {
    if (!targetLayerKey) return;
    let cancelled = false;

    const targetLayers = layers.filter(
      (l) => l.pinned || readyFontIds.has(l.fontId) || l.loaded
    );
    if (targetLayers.length === 0) return;

    fetchBatchGlyphVectors(selectedChar, targetLayers, 48)
      .then((res) => {
        if (cancelled) return;
        setGlyphPayloads(res.glyphs);
        setReadyFontIds((prev) => {
          let changed = false;
          const next = new Set(prev);
          for (const key of res.glyphs.keys()) {
            const fontId = key.split(':')[0];
            if (fontId && !next.has(fontId)) {
              next.add(fontId);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [selectedChar, targetLayerKey]);

  const handleToggleCategory = useCallback((category: FontCategory) => {
    setEnabledCategories((prev) => ({ ...prev, [category]: !prev[category] }));
  }, []);

  const effectiveCategoryWeights = useMemo<CategoryWeightMap>(
    () => ({
      serif: enabledCategories.serif ? DEFAULT_CATEGORY_WEIGHTS.serif : 0,
      'sans-serif': enabledCategories['sans-serif'] ? DEFAULT_CATEGORY_WEIGHTS['sans-serif'] : 0,
      display: enabledCategories.display ? DEFAULT_CATEGORY_WEIGHTS.display : 0,
      monospace: enabledCategories.monospace ? DEFAULT_CATEGORY_WEIGHTS.monospace : 0,
      handwriting: enabledCategories.handwriting ? DEFAULT_CATEGORY_WEIGHTS.handwriting : 0,
    }),
    [enabledCategories]
  );

  const handleUpdateLayer = useCallback(
    (layerId: string, patch: Partial<BlendLayer>) => {
      setLayers((prev) =>
        prev.map((l) => (l.id === layerId ? { ...l, ...patch } : l))
      );
    },
    []
  );

  const handleRemoveLayer = useCallback((layerId: string) => {
    setLayers((prev) => {
      if (prev.length <= 1) return prev;
      const target = prev.find((l) => l.id === layerId);
      if (target) removedFontIdsRef.current.add(target.fontId);
      return prev.filter((l) => l.id !== layerId);
    });
  }, []);

  const handleAddCatalogFont = useCallback((item: FontCatalogItem) => {
    removedFontIdsRef.current.delete(item.id);
    const defaultWeight = item.weights.includes(400)
      ? 400
      : item.weights[0] || 400;

    setLayers((prev) => {
      const existing = prev.find((l) => l.fontId === item.id);
      if (existing) {
        return prev.map((l) =>
          l.id === existing.id
            ? { ...l, pinned: true, muted: false, visible: true, blendRatio: Math.max(l.blendRatio, 65) }
            : l
        );
      }

      const pinnedCount = prev.filter((l) => l.pinned).length;
      const newLayer: BlendLayer = {
        id: `${item.id}-${Date.now()}`,
        fontId: item.id,
        family: item.family,
        category: item.category,
        weight: defaultWeight,
        availableWeights: item.weights.length > 0 ? item.weights : [400],
        blendRatio: 72,
        strokeOffset: 0,
        color: LAYER_COLORS[pinnedCount % LAYER_COLORS.length],
        visible: true,
        solo: false,
        muted: false,
        pinned: true,
        loaded: true,
      };
      return [newLayer, ...prev];
    });
    setCatalogOpen(false);
  }, []);

  const effectiveSettings = useMemo(
    () => resolveAspectSettings(globalSettings, overrides, selectedChar),
    [globalSettings, overrides, selectedChar]
  );

  const handleUpdateSettings = useCallback(
    (patch: Partial<GlyphAspectSettings>) => {
      if (editScope === 'global') {
        setGlobalSettings((prev) => ({
          serif: patch.serif ? { ...prev.serif, ...patch.serif } : prev.serif,
          height: patch.height ? { ...prev.height, ...patch.height } : prev.height,
          philosophy: patch.philosophy
            ? { ...prev.philosophy, ...patch.philosophy }
            : prev.philosophy,
          geometricPrecision: patch.geometricPrecision
            ? { ...prev.geometricPrecision, ...patch.geometricPrecision }
            : prev.geometricPrecision,
          strokeWeight: patch.strokeWeight
            ? { ...prev.strokeWeight, ...patch.strokeWeight }
            : prev.strokeWeight,
        }));
      } else {
        setOverrides((prev) => {
          const currentResolved = resolveAspectSettings(
            globalSettings,
            prev,
            selectedChar
          );
          const updated: GlyphAspectSettings = {
            serif: patch.serif
              ? { ...currentResolved.serif, ...patch.serif }
              : currentResolved.serif,
            height: patch.height
              ? { ...currentResolved.height, ...patch.height }
              : currentResolved.height,
            philosophy: patch.philosophy
              ? { ...currentResolved.philosophy, ...patch.philosophy }
              : currentResolved.philosophy,
            geometricPrecision: patch.geometricPrecision
              ? { ...currentResolved.geometricPrecision, ...patch.geometricPrecision }
              : currentResolved.geometricPrecision,
            strokeWeight: patch.strokeWeight
              ? { ...currentResolved.strokeWeight, ...patch.strokeWeight }
              : currentResolved.strokeWeight,
          };
          return {
            ...prev,
            [selectedChar]: updated,
          };
        });
      }
    },
    [editScope, globalSettings, selectedChar]
  );

  const handleResetCharOverride = useCallback(() => {
    setOverrides((prev) => {
      const next = { ...prev };
      delete next[selectedChar];
      return next;
    });
  }, [selectedChar]);

  const handleApplyCharToGlobal = useCallback(() => {
    const resolved = resolveAspectSettings(globalSettings, overrides, selectedChar);
    setGlobalSettings(resolved);
    setOverrides((prev) => {
      const next = { ...prev };
      delete next[selectedChar];
      return next;
    });
    setEditScope('global');
  }, [globalSettings, overrides, selectedChar]);

  const blendedGlyph = useMemo(() => {
    const entries: PreNormalizedSourceEntry[] = [];
    for (const layer of layers) {
      const payload = glyphPayloads.get(`${layer.fontId}:${layer.weight}`);
      if (payload) {
        entries.push({ layer, payload });
      }
    }
    return blendPreNormalizedGlyph(
      selectedChar,
      entries,
      effectiveSettings,
      effectiveCategoryWeights,
      DEFAULT_OVERLAY.showOverlay,
      registrationMode,
      blendMethod,
      fillCutoff
    );
  }, [
    selectedChar,
    layers,
    glyphPayloads,
    effectiveSettings,
    effectiveCategoryWeights,
    registrationMode,
    blendMethod,
    fillCutoff,
  ]);

  const activeFontIds = useMemo(
    () => new Set(layers.map((l) => l.fontId)),
    [layers]
  );

  const readyFontCount = useMemo(
    () => layers.filter((l) => readyFontIds.has(l.fontId) || l.loaded).length,
    [layers, readyFontIds]
  );

  // Font-loading toast: counts fonts up as they load, lingers briefly when done.
  const [loaderVisible, setLoaderVisible] = useState(true);
  const loadTotal = layers.length;
  const loadDone = !warming && loadTotal > 0;
  useEffect(() => {
    if (!loadDone) return;
    const t = setTimeout(() => setLoaderVisible(false), 1800);
    return () => clearTimeout(t);
  }, [loadDone]);

  const activeFontCount = blendedGlyph.metrics.influencingFonts || readyFontCount;
  const modeSummary =
    blendMethod === '3d'
      ? `3D Density · ${Math.round(fillCutoff * 100)}%`
      : blendMethod === 'fill-ghost'
        ? `Ghost · ${Math.round(fillCutoff * 100)}%`
        : `Outline · ${Math.round(fillCutoff * 100)}%`;
  const stageSubtitle = `${activeFontCount} Google Fonts · Glyph '${selectedChar}' · ${modeSummary}${warming ? ' · Syncing…' : ''}`;

  return (
    <div
      className={
        activeTab === 'inspector'
          ? 'min-h-[100dvh] md:h-screen w-full flex flex-col bg-[#F4F4F0] text-[#141413] overflow-x-hidden md:overflow-hidden'
          : 'min-h-screen lg:h-screen flex flex-col bg-[#F8F8F6] text-[#141413] lg:overflow-hidden'
      }
    >
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenExport={() => setExportOpen(true)}
        seamlessStage={activeTab === 'inspector'}
        darkSurface={false}
        subtitle={activeTab === 'inspector' ? stageSubtitle : undefined}
      />

      {activeTab === 'inspector' && (
        <div className="flex-1 flex flex-col min-h-0">
          <GlyphCanvas
            selectedChar={selectedChar}
            onSelectChar={setSelectedChar}
            isCustomizedChar={Boolean(overrides[selectedChar])}
            blended={blendedGlyph}
            layers={layers}
            readyFontCount={readyFontCount}
            totalCatalogCount={totalCatalogCount}
            overlay={DEFAULT_OVERLAY}
            registrationMode={registrationMode}
            onChangeRegistrationMode={setRegistrationMode}
            blendMethod={blendMethod}
            onChangeBlendMethod={setBlendMethod}
            shapeFilled={shapeFilled}
            onToggleShapeFilled={() => setShapeFilled((v) => !v)}
            fillCutoff={fillCutoff}
            onChangeFillCutoff={setFillCutoff}
            darkProof={false}
            stageView={stageView}
            onChangeStageView={setStageView}
            reliefHeight={reliefHeight}
            onChangeReliefHeight={setReliefHeight}
            show3DContours={true}
            show3DCutoffSlice={true}
            enabledCategories={enabledCategories}
            onToggleCategory={handleToggleCategory}
            editScope={editScope}
            onChangeEditScope={setEditScope}
            effectiveSettings={effectiveSettings}
            onUpdateSettings={handleUpdateSettings}
            onResetCharOverride={handleResetCharOverride}
            onOpenFontPool={() => setFontPoolOpen(true)}
            onOpenAspects={() => setAspectDrawerOpen(true)}
            onOpenCatalog={() => setCatalogOpen(true)}
          />
        </div>
      )}

      {activeTab === 'specimen' && (
        <SpecimenView
          familyName={familyName}
          layers={layers}
          categoryWeights={effectiveCategoryWeights}
          globalSettings={globalSettings}
          overrides={overrides}
          readyFontCount={readyFontCount}
          registrationMode={registrationMode}
          blendMethod={blendMethod}
          fillCutoff={fillCutoff}
        />
      )}

      {activeTab === 'matrix' && (
        <GlyphMatrixView
          selectedChar={selectedChar}
          onSelectCharAndInspect={(ch) => {
            setSelectedChar(ch);
            setActiveTab('inspector');
          }}
          layers={layers}
          categoryWeights={effectiveCategoryWeights}
          globalSettings={globalSettings}
          overrides={overrides}
          readyFontCount={readyFontCount}
          registrationMode={registrationMode}
          blendMethod={blendMethod}
          fillCutoff={fillCutoff}
        />
      )}

      <FontPoolDrawer
        isOpen={fontPoolOpen}
        onClose={() => setFontPoolOpen(false)}
        layers={layers}
        readyCount={readyFontCount}
        totalCatalogCount={totalCatalogCount}
        warming={warming}
        categoryWeights={effectiveCategoryWeights}
        onUpdateLayer={handleUpdateLayer}
        onRemoveLayer={handleRemoveLayer}
        onOpenCatalog={() => {
          setFontPoolOpen(false);
          setCatalogOpen(true);
        }}
      />

      <AspectDrawer
        isOpen={aspectDrawerOpen}
        onClose={() => setAspectDrawerOpen(false)}
        selectedChar={selectedChar}
        editScope={editScope}
        onChangeEditScope={setEditScope}
        hasCharOverride={Boolean(overrides[selectedChar])}
        effectiveSettings={effectiveSettings}
        onUpdateSettings={handleUpdateSettings}
        onResetCharOverride={handleResetCharOverride}
        onApplyCharToGlobal={handleApplyCharToGlobal}
      />

      <FontCatalogModal
        isOpen={catalogOpen}
        activeFontIds={activeFontIds}
        onClose={() => setCatalogOpen(false)}
        onAddFont={handleAddCatalogFont}
      />

      <ExportModal
        isOpen={exportOpen}
        onClose={() => setExportOpen(false)}
        familyName={familyName}
        onChangeFamilyName={setFamilyName}
        layers={layers}
        categoryWeights={effectiveCategoryWeights}
        globalSettings={globalSettings}
        overrides={overrides}
        readyFontCount={readyFontCount}
        registrationMode={registrationMode}
        blendMethod={blendMethod}
        fillCutoff={fillCutoff}
      />

      <div
        role="status"
        aria-live="polite"
        className={`pointer-events-none fixed bottom-4 left-1/2 z-50 -translate-x-1/2 w-[min(92vw,320px)] rounded-xl border border-black/10 bg-white/90 px-4 py-2.5 shadow-lg backdrop-blur-sm transition-all duration-500 ${
          loaderVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
        }`}
      >
        <div className="flex items-baseline justify-between text-[12px] font-medium text-[#141413]">
          <span>{loadDone ? 'All fonts loaded' : 'Loading fonts…'}</span>
          <span className="font-mono tabular-nums">
            {loadDone
              ? `${readyFontCount.toLocaleString()} ready`
              : `${readyFontCount.toLocaleString()} / ${loadTotal > 0 ? loadTotal.toLocaleString() : '…'}`}
          </span>
        </div>
        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-black/10">
          <div
            className="h-full rounded-full bg-[#141413] transition-[width] duration-300"
            style={{ width: `${loadTotal > 0 ? Math.min(100, (readyFontCount / loadTotal) * 100) : 0}%` }}
          />
        </div>
      </div>
    </div>
  );
}
