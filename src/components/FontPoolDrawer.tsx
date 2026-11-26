import { useMemo, useState } from 'react';
import { Eye, EyeOff, Pin, Plus, Search, Trash2, X } from 'lucide-react';
import { computeNormalizedLayerWeights } from '../engine/glyphMath';
import type {
  BlendLayer,
  CategoryWeightMap,
  FontCategory,
} from '../engine/types';

interface FontPoolDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  layers: BlendLayer[];
  readyCount: number;
  totalCatalogCount: number;
  warming: boolean;
  categoryWeights: CategoryWeightMap;
  onUpdateLayer: (layerId: string, patch: Partial<BlendLayer>) => void;
  onRemoveLayer: (layerId: string) => void;
  onOpenCatalog: () => void;
}

const CATEGORY_LABELS: { key: FontCategory; label: string }[] = [
  { key: 'sans-serif', label: 'Sans-Serif' },
  { key: 'serif', label: 'Serif' },
  { key: 'display', label: 'Display' },
  { key: 'monospace', label: 'Monospace' },
  { key: 'handwriting', label: 'Handwriting' },
];

export function FontPoolDrawer({
  isOpen,
  onClose,
  layers,
  readyCount,
  totalCatalogCount,
  warming,
  categoryWeights,
  onUpdateLayer,
  onRemoveLayer,
  onOpenCatalog,
}: FontPoolDrawerProps) {
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<'all' | FontCategory>('all');

  const normWeights = useMemo(
    () => computeNormalizedLayerWeights(layers, categoryWeights),
    [layers, categoryWeights]
  );

  const filteredLayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return layers
      .filter((l) => {
        if (catFilter !== 'all' && l.category !== catFilter) return false;
        if (q && !l.family.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return (normWeights.get(b.id) || 0) - (normWeights.get(a.id) || 0);
      })
      .slice(0, 80);
  }, [layers, search, catFilter, normWeights]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-40 flex">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/25"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Left Slide-Over Drawer */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Google Open Web Font Pool"
        className="relative z-50 w-full max-w-[400px] h-full bg-white border-r border-[#DFDED7] shadow-2xl flex flex-col"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E4E3DD] flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-[15px] font-semibold text-[#141413]">
              Google Font Blend Pool
            </h2>
            <p className="text-[11px] text-[#6E6D68] tabular-nums">
              {readyCount} of {layers.length} fonts loaded
              {totalCatalogCount > 0 ? ` · ${totalCatalogCount.toLocaleString()} Google Fonts available` : ''}
              {warming ? ' · Syncing…' : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close font pool drawer"
            className="p-1.5 text-[#6E6D68] hover:text-[#141413] hover:bg-[#F2F1EC] rounded transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Browse Full Google Fonts Catalog */}
        <div className="px-5 py-3 border-b border-[#E4E3DD] bg-[#FAFAF8]">
          <button
            type="button"
            onClick={onOpenCatalog}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 text-[12px] font-medium text-[#141413] bg-white hover:bg-[#F0EFEA] border border-[#DFDED7] rounded-md transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Browse All {totalCatalogCount > 0 ? totalCatalogCount.toLocaleString() : '1,900+'} Google Open Fonts
          </button>
        </div>

        {/* Filter Active Fonts */}
        <div className="px-5 py-2.5 border-b border-[#E4E3DD] bg-[#FAFAF8] space-y-2">
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-[#8D8C86] absolute left-2.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              aria-label="Filter active pool fonts"
              placeholder="Filter active fonts…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8 pr-2.5 py-1.5 text-[12px] bg-white border border-[#DFDED7] rounded text-[#141413] focus:border-blue-700 focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => setCatFilter('all')}
              className={`px-2 py-0.5 text-[10.5px] font-medium rounded border cursor-pointer ${
                catFilter === 'all'
                  ? 'bg-[#141413] text-white border-[#141413]'
                  : 'bg-white text-[#5B5A55] border-[#DFDED7]'
              }`}
            >
              All
            </button>
            {CATEGORY_LABELS.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => setCatFilter(key)}
                className={`px-2 py-0.5 text-[10.5px] font-medium rounded border cursor-pointer ${
                  catFilter === key
                    ? 'bg-[#141413] text-white border-[#141413]'
                    : 'bg-white text-[#5B5A55] border-[#DFDED7]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable Font List */}
        <div className="flex-1 overflow-y-auto studio-scroll divide-y divide-[#ECEBE6]">
          {filteredLayers.map((layer) => {
            const sharePct = ((normWeights.get(layer.id) || 0) * 100).toFixed(1);
            return (
              <div
                key={layer.id}
                className={`px-5 py-3 transition-opacity ${
                  layer.muted ? 'opacity-50 bg-[#FAFAF8]' : 'bg-white'
                }`}
              >
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: layer.color }}
                        aria-hidden="true"
                      />
                      <span className="font-display text-[13px] font-semibold text-[#141413] truncate">
                        {layer.family}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#6E6D68] tabular-nums">
                      <span className="capitalize">{layer.category}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{layer.loaded === false ? 'Syncing…' : `Share ${sharePct}%`}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onUpdateLayer(layer.id, { pinned: !layer.pinned })}
                      aria-label={`Pin ${layer.family} as hero construction layer`}
                      aria-pressed={Boolean(layer.pinned)}
                      title="Pin construction outline"
                      className={`p-1 rounded transition-colors cursor-pointer ${
                        layer.pinned
                          ? 'text-blue-700 bg-blue-50'
                          : 'text-[#8D8C86] hover:bg-[#F2F1EC]'
                      }`}
                    >
                      <Pin className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onUpdateLayer(layer.id, { visible: !layer.visible })}
                      aria-label={
                        layer.visible
                          ? `Hide ${layer.family} source layer`
                          : `Show ${layer.family} source layer`
                      }
                      className="p-1 text-[#5B5A55] hover:bg-[#F2F1EC] rounded transition-colors cursor-pointer"
                    >
                      {layer.visible ? (
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onUpdateLayer(layer.id, { solo: !layer.solo, muted: false })}
                      aria-label={`Solo ${layer.family}`}
                      aria-pressed={layer.solo}
                      className={`px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded border cursor-pointer ${
                        layer.solo
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-[#6E6D68] border-[#DFDED7]'
                      }`}
                    >
                      S
                    </button>

                    <button
                      type="button"
                      onClick={() => onUpdateLayer(layer.id, { muted: !layer.muted, solo: false })}
                      aria-label={`Mute ${layer.family}`}
                      aria-pressed={layer.muted}
                      className={`px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded border cursor-pointer ${
                        layer.muted
                          ? 'bg-[#141413] text-white border-[#141413]'
                          : 'bg-white text-[#6E6D68] border-[#DFDED7]'
                      }`}
                    >
                      M
                    </button>

                    {layers.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onRemoveLayer(layer.id)}
                        aria-label={`Remove ${layer.family}`}
                        className="p-1 text-[#8D8C86] hover:text-red-700 rounded cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 items-center">
                  <div>
                    <div className="flex justify-between text-[10.5px] text-[#6E6D68] mb-0.5 tabular-nums">
                      <span>Weight</span>
                      <span className="font-mono text-[#141413]">{layer.blendRatio}</span>
                    </div>
                    <input
                      type="range"
                      aria-label={`${layer.family} blend ratio`}
                      min={0}
                      max={100}
                      value={layer.blendRatio}
                      onChange={(e) =>
                        onUpdateLayer(layer.id, { blendRatio: Number(e.target.value) })
                      }
                      className="w-full studio-slider"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[10.5px] text-[#6E6D68] mb-0.5 tabular-nums">
                      <span>Stroke</span>
                      <span className="font-mono text-[#141413]">
                        {layer.strokeOffset > 0 ? `+${layer.strokeOffset}` : layer.strokeOffset}
                      </span>
                    </div>
                    <input
                      type="range"
                      aria-label={`${layer.family} stroke offset`}
                      min={-30}
                      max={30}
                      value={layer.strokeOffset}
                      onChange={(e) =>
                        onUpdateLayer(layer.id, { strokeOffset: Number(e.target.value) })
                      }
                      className="w-full studio-slider"
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </aside>
    </div>
  );
}
