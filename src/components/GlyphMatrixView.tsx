import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import opentype from 'opentype.js';
import { compileFontOnServer } from '../engine/fontCompiler';
import {
  BASIC_LATIN_CHARS,
  type BlendLayer,
  type BlendMethod,
  type CategoryWeightMap,
  type CharacterOverrideMap,
  type GlyphAspectSettings,
  type RegistrationMode,
} from '../engine/types';

interface GlyphMatrixViewProps {
  selectedChar: string;
  onSelectCharAndInspect: (char: string) => void;
  layers: BlendLayer[];
  categoryWeights: CategoryWeightMap;
  globalSettings: GlyphAspectSettings;
  overrides: CharacterOverrideMap;
  readyFontCount: number;
  registrationMode: RegistrationMode;
  blendMethod: BlendMethod;
  fillCutoff: number;
}

type MatrixFilter = 'all' | 'upper' | 'lower' | 'numerals' | 'symbols' | 'customized';

export function GlyphMatrixView({
  selectedChar,
  onSelectCharAndInspect,
  layers,
  categoryWeights,
  globalSettings,
  overrides,
  readyFontCount,
  registrationMode,
  blendMethod,
  fillCutoff,
}: GlyphMatrixViewProps) {
  const [filter, setFilter] = useState<MatrixFilter>('all');
  const [compiledFont, setCompiledFont] = useState<opentype.Font | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    if (layers.length === 0) {
      return () => {
        cancelled = true;
      };
    }
    compileFontOnServer({
      familyName: 'MatrixPreview',
      styleName: 'Regular',
      scope: 'basic',
      layers,
      categoryWeights,
      globalSettings,
      overrides,
      format: 'otf',
      samplePoints: 44,
      registrationMode,
      blendMethod,
      fillCutoff,
    })
      .then((res) => {
        if (cancelled) return;
        const parsed = opentype.parse(res.buffer);
        setCompiledFont(parsed);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    layers,
    categoryWeights,
    globalSettings,
    overrides,
    readyFontCount,
    registrationMode,
    blendMethod,
    fillCutoff,
  ]);

  const filteredChars = useMemo(() => {
    return BASIC_LATIN_CHARS.filter((ch) => {
      if (filter === 'upper') return ch >= 'A' && ch <= 'Z';
      if (filter === 'lower') return ch >= 'a' && ch <= 'z';
      if (filter === 'numerals') return ch >= '0' && ch <= '9';
      if (filter === 'symbols')
        return !((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9'));
      if (filter === 'customized') return Boolean(overrides[ch]);
      return true;
    });
  }, [filter, overrides]);

  const glyphs = useMemo(() => {
    if (!compiledFont) return [];
    return filteredChars.map((ch) => {
      const g = compiledFont.charToGlyph(ch);
      const path = g ? g.getPath(0, 0, 1000) : new opentype.Path();
      return {
        char: ch,
        svgPath: path.toPathData(1),
        advanceWidth: Math.round(g?.advanceWidth || 500),
        customized: Boolean(overrides[ch]),
      };
    });
  }, [compiledFont, filteredChars, overrides]);

  const overrideCount = Object.keys(overrides).length;

  return (
    <main className="flex-1 min-h-0 overflow-y-auto studio-scroll bg-[#F8F8F6] p-6 sm:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="bg-white border border-[#E4E3DD] rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-[18px] font-semibold text-[#141413]">
              Character Glyph Matrix
            </h1>
            <p className="mt-0.5 text-[12px] text-[#6E6D68] tabular-nums">
              {loading
                ? `Compiling ${BASIC_LATIN_CHARS.length} blended glyphs across ${readyFontCount} Google Fonts…`
                : `${BASIC_LATIN_CHARS.length} printable glyphs · ${readyFontCount} Google Fonts influencing · ${overrideCount} custom ${overrideCount === 1 ? 'override' : 'overrides'}`}
            </p>
          </div>

          <div
            role="group"
            aria-label="Glyph set filter"
            className="flex flex-wrap items-center gap-1 p-1 bg-[#F4F3EF] border border-[#E4E3DD] rounded-md"
          >
            {(
              [
                ['all', 'All'],
                ['upper', 'Uppercase'],
                ['lower', 'Lowercase'],
                ['numerals', 'Numerals'],
                ['symbols', 'Symbols'],
                ['customized', `Customized (${overrideCount})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                aria-pressed={filter === key}
                className={`px-3 py-1 text-[12px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  filter === key
                    ? 'bg-white text-[#141413] shadow-xs'
                    : 'text-[#6E6D68] hover:text-[#141413]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {loading && (
          <div
            role="status"
            aria-live="polite"
            className="bg-white border border-[#D5D4CD] rounded-lg px-5 py-4 flex items-center gap-3.5"
          >
            <Loader2 className="w-4 h-4 text-blue-700 animate-spin shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#141413]">
                {compiledFont ? 'Updating glyph matrix…' : 'Loading blended glyph matrix…'}
              </p>
              <p className="text-[11.5px] text-[#6E6D68] tabular-nums">
                {readyFontCount > 0
                  ? `Generating ${BASIC_LATIN_CHARS.length} OpenType glyph previews across ${readyFontCount} Google Fonts.`
                  : 'Waiting for Google Font catalog to finish loading…'}
              </p>
            </div>
          </div>
        )}

        {loading && !compiledFont ? (
          <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2.5">
            {Array.from({ length: 30 }).map((_, idx) => (
              <div key={idx} className="h-28 bg-white border border-[#E4E3DD] rounded-md animate-pulse" />
            ))}
          </div>
        ) : glyphs.length === 0 ? (
          <div className="bg-white border border-[#E4E3DD] rounded-lg p-12 text-center">
            <p className="text-[14px] font-medium text-[#141413]">
              No customized characters yet
            </p>
            <p className="mt-1 text-[12px] text-[#6E6D68]">
              Open Customize Aspects on the Type Stage to apply per-character Serif, Height, Philosophy, or Precision overrides.
            </p>
            <button
              type="button"
              onClick={() => setFilter('all')}
              className="mt-4 px-4 py-2 text-[12px] font-medium text-white bg-[#141413] hover:bg-blue-700 rounded-md transition-colors cursor-pointer"
            >
              Show All Glyphs
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2.5">
            {glyphs.map((g) => {
              const isSelected = g.char === selectedChar;
              return (
                <button
                  key={g.char}
                  type="button"
                  onClick={() => onSelectCharAndInspect(g.char)}
                  aria-label={`Inspect glyph ${g.char}${g.customized ? ' (customized)' : ''}`}
                  className={`group relative bg-white border rounded-md p-2.5 flex flex-col items-center justify-between transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-blue-700 ring-1 ring-blue-700'
                      : 'border-[#E4E3DD] hover:border-[#141413]'
                  }`}
                >
                  <div className="w-full flex items-center justify-between text-[10px] font-mono text-[#6E6D68] tabular-nums">
                    <span>{g.char}</span>
                    {g.customized && (
                      <span className="text-blue-700 font-semibold">Custom</span>
                    )}
                  </div>

                  <svg
                    viewBox={`${Math.min(-100, g.advanceWidth * 0.5 - 520)} -860 1040 1120`}
                    className="w-14 h-16 my-1"
                    aria-hidden="true"
                  >
                    <line
                      x1="-400"
                      y1="0"
                      x2="1200"
                      y2="0"
                      stroke="#E4E3DD"
                      strokeWidth="18"
                    />
                    <path d={g.svgPath} fill="#141413" fillRule="nonzero" />
                  </svg>

                  <span className="text-[10px] font-mono tabular-nums text-[#8D8C86]">
                    {g.advanceWidth} u
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
