import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { compileFontOnServer } from '../engine/fontCompiler';
import type {
  BlendLayer,
  BlendMethod,
  CategoryWeightMap,
  CharacterOverrideMap,
  GlyphAspectSettings,
  RegistrationMode,
} from '../engine/types';

interface SpecimenViewProps {
  familyName: string;
  layers: BlendLayer[];
  categoryWeights: CategoryWeightMap;
  globalSettings: GlyphAspectSettings;
  overrides: CharacterOverrideMap;
  readyFontCount: number;
  registrationMode: RegistrationMode;
  blendMethod: BlendMethod;
  fillCutoff: number;
}

const WATERFALL_SIZES = [84, 56, 38, 24, 16];

export function SpecimenView({
  familyName,
  layers,
  categoryWeights,
  globalSettings,
  overrides,
  readyFontCount,
  registrationMode,
  blendMethod,
  fillCutoff,
}: SpecimenViewProps) {
  const [sampleText, setSampleText] = useState(
    'Typography is the craft of endowing human language with durable visual form.'
  );
  const [headlineText, setHeadlineText] = useState('Hamburgefonstiv 1928 & Quartz');
  const [tracking, setTracking] = useState(0);
  const [lineHeight, setLineHeight] = useState(1.18);
  const [liveFontFamily, setLiveFontFamily] = useState<string>('sans-serif');
  const [compiling, setCompiling] = useState(true);
  const [glyphCount, setGlyphCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setCompiling(true);

    const timer = setTimeout(async () => {
      if (layers.length === 0) return;
      try {
        const compiled = await compileFontOnServer({
          familyName: familyName || 'AxisBlend Specimen',
          styleName: 'Regular',
          scope: 'basic',
          layers,
          categoryWeights,
          globalSettings,
          overrides,
          format: 'otf',
          samplePoints: 48,
          registrationMode,
          blendMethod,
          fillCutoff,
        });

        if (cancelled) return;
        const uniqueName = `AxisBlendLive_${Date.now()}`;
        const face = new FontFace(uniqueName, compiled.buffer);
        await face.load();
        if (cancelled) return;
        document.fonts.add(face);
        setLiveFontFamily(`"${uniqueName}", sans-serif`);
        setGlyphCount(compiled.glyphCount);
      } catch {
        // Keep previous live face if transient error
      } finally {
        if (!cancelled) setCompiling(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    familyName,
    layers,
    categoryWeights,
    globalSettings,
    overrides,
    readyFontCount,
    registrationMode,
    blendMethod,
    fillCutoff,
  ]);

  return (
    <main className="flex-1 min-h-0 overflow-y-auto studio-scroll bg-[#F8F8F6] p-6 sm:p-8">
      <div className="max-w-5xl mx-auto space-y-8">
        <div className="bg-white border border-[#E4E3DD] rounded-lg p-5 flex flex-wrap items-center justify-between gap-6">
          <div>
            <h1 className="font-display text-[18px] font-semibold text-[#141413]">
              Live Compiled Specimen
            </h1>
            <p className="mt-0.5 text-[12px] text-[#6E6D68] tabular-nums">
              {compiling
                ? `Compiling hybrid OpenType font across ${readyFontCount} Google Fonts…`
                : `${familyName || 'AxisBlend Hybrid'} · ${readyFontCount} Google Fonts blended · ${glyphCount} live glyphs`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <div className="w-40">
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-[#5B5A55]">Tracking</span>
                <span className="font-mono tabular-nums text-[#141413]">
                  {tracking.toFixed(2)} em
                </span>
              </div>
              <input
                type="range"
                aria-label="Specimen letter spacing"
                min={-0.08}
                max={0.2}
                step={0.01}
                value={tracking}
                onChange={(e) => setTracking(Number(e.target.value))}
                className="w-full studio-slider"
              />
            </div>

            <div className="w-40">
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-[#5B5A55]">Leading</span>
                <span className="font-mono tabular-nums text-[#141413]">
                  {lineHeight.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                aria-label="Specimen line height"
                min={0.9}
                max={1.8}
                step={0.02}
                value={lineHeight}
                onChange={(e) => setLineHeight(Number(e.target.value))}
                className="w-full studio-slider"
              />
            </div>
          </div>
        </div>

        {compiling && (
          <div
            role="status"
            aria-live="polite"
            className="bg-white border border-[#D5D4CD] rounded-lg px-5 py-4 flex items-center gap-3.5"
          >
            <Loader2 className="w-4 h-4 text-blue-700 animate-spin shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#141413]">
                {liveFontFamily === 'sans-serif'
                  ? 'Loading blended typeface specimen…'
                  : 'Updating blended typeface specimen…'}
              </p>
              <p className="text-[11.5px] text-[#6E6D68] tabular-nums">
                {readyFontCount > 0
                  ? `Compiling OpenType glyphs across ${readyFontCount} Google Fonts. Preview updates automatically when ready.`
                  : 'Waiting for Google Font catalog to finish loading…'}
              </p>
            </div>
          </div>
        )}

        <section
          className={`bg-white border border-[#E4E3DD] rounded-lg p-8 transition-opacity ${
            compiling && liveFontFamily === 'sans-serif' ? 'opacity-45' : 'opacity-100'
          }`}
        >
          <div className="text-[11px] font-medium text-[#6E6D68] mb-3">
            Display Headline Proof (editable)
          </div>
          <input
            type="text"
            aria-label="Editable display headline"
            value={headlineText}
            onChange={(e) => setHeadlineText(e.target.value)}
            style={{
              fontFamily: liveFontFamily,
              letterSpacing: `${tracking}em`,
              lineHeight,
            }}
            className="w-full text-[56px] text-[#141413] bg-transparent border-b border-transparent focus:border-[#DFDED7] focus:outline-none pb-2"
          />

          <div className="mt-6">
            <div className="text-[11px] font-medium text-[#6E6D68] mb-2">
              Editorial Paragraph Proof (editable)
            </div>
            <textarea
              aria-label="Editable editorial paragraph"
              rows={3}
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
              style={{
                fontFamily: liveFontFamily,
                letterSpacing: `${tracking}em`,
                lineHeight: Math.max(1.35, lineHeight),
              }}
              className="w-full text-[22px] text-[#141413] bg-transparent border border-[#ECEBE6] rounded-md p-3 focus:border-blue-700 focus:outline-none resize-none"
            />
          </div>
        </section>

        <section
          className={`bg-white border border-[#E4E3DD] rounded-lg divide-y divide-[#ECEBE6] transition-opacity ${
            compiling && liveFontFamily === 'sans-serif' ? 'opacity-45' : 'opacity-100'
          }`}
        >
          <div className="px-6 py-3.5 text-[12px] font-semibold text-[#141413]">
            Optical Size Waterfall
          </div>
          {WATERFALL_SIZES.map((sz) => (
            <div key={sz} className="px-6 py-4 flex items-baseline gap-6 overflow-hidden">
              <span className="w-12 shrink-0 font-mono text-[11px] tabular-nums text-[#6E6D68]">
                {sz}px
              </span>
              <p
                style={{
                  fontFamily: liveFontFamily,
                  fontSize: `${sz}px`,
                  letterSpacing: `${tracking}em`,
                  lineHeight: 1.15,
                }}
                className="text-[#141413] truncate"
              >
                {headlineText}
              </p>
            </div>
          ))}
        </section>
      </div>
    </main>
  );
}
