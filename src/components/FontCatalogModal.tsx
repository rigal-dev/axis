import { useEffect, useMemo, useState } from 'react';
import { Check, Plus, Search, X } from 'lucide-react';
import type { FontCatalogItem } from '../engine/types';
import { fetchFontCatalog } from '../services/fontLoader';

interface FontCatalogModalProps {
  isOpen: boolean;
  activeFontIds: Set<string>;
  onClose: () => void;
  onAddFont: (font: FontCatalogItem) => void;
}

const CATEGORIES = ['all', 'serif', 'sans-serif', 'display', 'monospace', 'handwriting'] as const;

export function FontCatalogModal({
  isOpen,
  activeFontIds,
  onClose,
  onAddFont,
}: FontCatalogModalProps) {
  const [catalog, setCatalog] = useState<FontCatalogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('all');

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setLoading(true);
    setError(null);
    fetchFontCatalog()
      .then((list) => {
        if (active) setCatalog(list);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load catalog');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = catalog.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (q && !item.family.toLowerCase().includes(q) && !item.category.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    if (q) {
      matches.sort((a, b) => {
        const af = a.family.toLowerCase();
        const bf = b.family.toLowerCase();
        const aExact = af === q ? 0 : af.startsWith(q) ? 1 : 2;
        const bExact = bf === q ? 0 : bf.startsWith(q) ? 1 : 2;
        if (aExact !== bExact) return aExact - bExact;
        return af.localeCompare(bf);
      });
    }

    return matches.slice(0, 120);
  }, [catalog, query, category]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="font-catalog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-6"
    >
      <div className="w-full max-w-3xl max-h-[82vh] bg-white border border-[#DFDED7] rounded-lg shadow-xl flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[#E4E3DD] flex items-center justify-between gap-4">
          <div>
            <h2 id="font-catalog-title" className="font-display text-[16px] font-semibold text-[#141413]">
              Public Open Web Font Catalog
            </h2>
            <p className="text-[12px] text-[#6E6D68] tabular-nums">
              {catalog.length > 0
                ? `${catalog.length.toLocaleString()} public open-source typefaces available`
                : 'Loading open typeface directory…'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close font catalog"
            className="p-1.5 text-[#6E6D68] hover:text-[#141413] hover:bg-[#F2F1EC] rounded transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search & Category Filter */}
        <div className="px-6 py-3 bg-[#FAFAF8] border-b border-[#E4E3DD] flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search
              className="w-4 h-4 text-[#8D8C86] absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              aria-label="Search public open web fonts"
              placeholder="Search by typeface name (e.g. Lora, Space, Bodoni, Inter)…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 text-[13px] bg-white border border-[#DFDED7] rounded-md text-[#141413] focus:border-blue-700 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                aria-pressed={category === cat}
                className={`px-2.5 py-1 text-[11px] font-medium capitalize rounded border transition-colors cursor-pointer whitespace-nowrap ${
                  category === cat
                    ? 'bg-[#141413] text-white border-[#141413]'
                    : 'bg-white text-[#5B5A55] border-[#DFDED7] hover:text-[#141413]'
                }`}
              >
                {cat === 'all' ? 'All' : cat}
              </button>
            ))}
          </div>
        </div>

        {/* Font List */}
        <div className="flex-1 overflow-y-auto studio-scroll divide-y divide-[#ECEBE6]">
          {loading ? (
            <div className="p-8 space-y-3">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="h-12 bg-[#F2F1EC] rounded animate-pulse" />
              ))}
            </div>
          ) : error ? (
            <div className="p-10 text-center text-[13px] text-red-700">{error}</div>
          ) : filtered.length === 0 ? (
            <div className="p-10 text-center text-[13px] text-[#6E6D68]">
              No open web fonts matched &ldquo;{query}&rdquo;.
            </div>
          ) : (
            filtered.map((item) => {
              const isAdded = activeFontIds.has(item.id);
              return (
                <div
                  key={item.id}
                  className="px-6 py-3 flex items-center justify-between gap-4 hover:bg-[#FAFAF8] transition-colors"
                >
                  <div className="min-w-0">
                    <div className="font-display text-[14px] font-semibold text-[#141413] truncate">
                      {item.family}
                    </div>
                    <div className="text-[11px] text-[#6E6D68] tabular-nums flex items-center gap-1.5">
                      <span className="capitalize">{item.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.weights.length} weights</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.bundled ? 'Instant Local' : 'Fontsource CDN'}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isAdded}
                    onClick={() => onAddFont(item)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isAdded
                        ? 'bg-[#F4F3EF] text-[#6E6D68] border-[#E4E3DD] cursor-default'
                        : 'bg-white text-[#141413] border-[#DFDED7] hover:bg-[#141413] hover:text-white hover:border-[#141413]'
                    }`}
                  >
                    {isAdded ? (
                      <>
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        In Stack
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        Add to Stack
                      </>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
