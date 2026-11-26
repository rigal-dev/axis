import { RotateCcw } from 'lucide-react';
import type { DesignPhilosophy, GlyphAspectSettings } from '../engine/types';

interface AspectInspectorPanelProps {
  selectedChar: string;
  editScope: 'global' | 'char';
  onChangeEditScope: (scope: 'global' | 'char') => void;
  hasCharOverride: boolean;
  effectiveSettings: GlyphAspectSettings;
  onUpdateSettings: (patch: Partial<GlyphAspectSettings>) => void;
  onResetCharOverride: () => void;
  onApplyCharToGlobal: () => void;
}

const PHILOSOPHIES: { id: DesignPhilosophy; label: string }[] = [
  { id: 'balanced', label: 'Balanced' },
  { id: 'humanist', label: 'Humanist' },
  { id: 'swiss', label: 'Swiss' },
  { id: 'inktrap', label: 'Ink-Trap' },
  { id: 'didone', label: 'Didone' },
];

function ToggleSwitch({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
        checked ? 'bg-blue-700 border-blue-700' : 'bg-[#E2E1DC] border-[#D3D2CC]'
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
          checked ? 'translate-x-4' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

export function AspectInspectorPanel({
  selectedChar,
  editScope,
  onChangeEditScope,
  hasCharOverride,
  effectiveSettings,
  onUpdateSettings,
  onResetCharOverride,
  onApplyCharToGlobal,
}: AspectInspectorPanelProps) {
  const { serif, height, philosophy, geometricPrecision, strokeWeight } = effectiveSettings;

  return (
    <aside
      aria-label="Character Aspect Inspector"
      className="w-full lg:w-[324px] shrink-0 bg-white border-t lg:border-t-0 lg:border-l border-[#E4E3DD] flex flex-col min-h-0"
    >
      {/* Header & Scope Selector */}
      <div className="px-4 py-3.5 border-b border-[#E4E3DD]">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div>
            <h2 className="font-display text-[13px] font-semibold text-[#141413]">
              Typographic Aspects
            </h2>
            <p className="text-[11px] text-[#6E6D68]">
              {editScope === 'char'
                ? `Editing glyph '${selectedChar}' independently`
                : 'Editing global base parameters'}
            </p>
          </div>
          {hasCharOverride && (
            <button
              type="button"
              onClick={onResetCharOverride}
              title={`Reset '${selectedChar}' back to global settings`}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#5B5A55] hover:text-[#141413] hover:bg-[#F2F1EC] rounded transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              Reset &lsquo;{selectedChar}&rsquo;
            </button>
          )}
        </div>

        <div
          role="group"
          aria-label="Aspect edit scope"
          className="grid grid-cols-2 p-0.5 bg-[#F4F3EF] border border-[#E4E3DD] rounded-md"
        >
          <button
            type="button"
            onClick={() => onChangeEditScope('char')}
            aria-pressed={editScope === 'char'}
            className={`py-1.5 text-[12px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              editScope === 'char'
                ? 'bg-white text-[#141413] shadow-xs'
                : 'text-[#6E6D68] hover:text-[#141413]'
            }`}
          >
            Glyph &lsquo;{selectedChar}&rsquo;
          </button>
          <button
            type="button"
            onClick={() => onChangeEditScope('global')}
            aria-pressed={editScope === 'global'}
            className={`py-1.5 text-[12px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              editScope === 'global'
                ? 'bg-white text-[#141413] shadow-xs'
                : 'text-[#6E6D68] hover:text-[#141413]'
            }`}
          >
            Global All
          </button>
        </div>

        {editScope === 'char' && hasCharOverride && (
          <button
            type="button"
            onClick={onApplyCharToGlobal}
            className="mt-2 w-full py-1.5 text-[11px] font-medium text-blue-700 hover:bg-blue-50 border border-blue-200 rounded transition-colors cursor-pointer"
          >
            Apply &lsquo;{selectedChar}&rsquo; Settings to Global Base
          </button>
        )}
      </div>

      {/* Scrollable Aspect Sections */}
      <div className="flex-1 overflow-y-auto studio-scroll divide-y divide-[#ECEBE6]">
        {/* 1. Serif Control */}
        <div className="px-4 py-3.5">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <label htmlFor="toggle-serif" className="text-[12px] font-semibold text-[#141413]">
              Serif Terminals
            </label>
            <ToggleSwitch
              id="toggle-serif"
              label={`Toggle Serif Terminals for ${editScope === 'char' ? selectedChar : 'all glyphs'}`}
              checked={serif.enabled}
              onChange={(enabled) =>
                onUpdateSettings({ serif: { ...serif, enabled } })
              }
            />
          </div>
          <div className={serif.enabled ? '' : 'opacity-45 pointer-events-none'}>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-[#5B5A55]">Bracket Flare</span>
              <span className="font-mono tabular-nums text-[#141413]">
                {Math.round(serif.intensity * 100)}%
              </span>
            </div>
            <input
              type="range"
              aria-label="Serif bracket flare intensity"
              min={0}
              max={150}
              value={Math.round(serif.intensity * 100)}
              disabled={!serif.enabled}
              onChange={(e) =>
                onUpdateSettings({
                  serif: { ...serif, intensity: Number(e.target.value) / 100 },
                })
              }
              className="w-full studio-slider"
            />
          </div>
        </div>

        {/* 2. Height Control */}
        <div className="px-4 py-3.5">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <label htmlFor="toggle-height" className="text-[12px] font-semibold text-[#141413]">
              Height &amp; Optical Scale
            </label>
            <ToggleSwitch
              id="toggle-height"
              label={`Toggle Height for ${editScope === 'char' ? selectedChar : 'all glyphs'}`}
              checked={height.enabled}
              onChange={(enabled) =>
                onUpdateSettings({ height: { ...height, enabled } })
              }
            />
          </div>
          <div className={`space-y-2.5 ${height.enabled ? '' : 'opacity-45 pointer-events-none'}`}>
            <div>
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="text-[#5B5A55]">Vertical Scale</span>
                <span className="font-mono tabular-nums text-[#141413]">
                  {Math.round(height.scale * 100)}%
                </span>
              </div>
              <input
                type="range"
                aria-label="Vertical height scale"
                min={75}
                max={130}
                value={Math.round(height.scale * 100)}
                disabled={!height.enabled}
                onChange={(e) =>
                  onUpdateSettings({
                    height: { ...height, scale: Number(e.target.value) / 100 },
                  })
                }
                className="w-full studio-slider"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="text-[#5B5A55]">Waist / x-Height Shift</span>
                <span className="font-mono tabular-nums text-[#141413]">
                  {height.xHeightShift > 0 ? `+${height.xHeightShift}` : height.xHeightShift} u
                </span>
              </div>
              <input
                type="range"
                aria-label="x-Height optical shift"
                min={-80}
                max={80}
                value={height.xHeightShift}
                disabled={!height.enabled}
                onChange={(e) =>
                  onUpdateSettings({
                    height: { ...height, xHeightShift: Number(e.target.value) },
                  })
                }
                className="w-full studio-slider"
              />
            </div>
          </div>
        </div>

        {/* 3. Design Philosophy Control */}
        <div className="px-4 py-3.5">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <label htmlFor="toggle-philosophy" className="text-[12px] font-semibold text-[#141413]">
              Design Philosophy
            </label>
            <ToggleSwitch
              id="toggle-philosophy"
              label={`Toggle Design Philosophy for ${editScope === 'char' ? selectedChar : 'all glyphs'}`}
              checked={philosophy.enabled}
              onChange={(enabled) =>
                onUpdateSettings({ philosophy: { ...philosophy, enabled } })
              }
            />
          </div>
          <div className={`space-y-2.5 ${philosophy.enabled ? '' : 'opacity-45 pointer-events-none'}`}>
            <div className="grid grid-cols-3 gap-1">
              {PHILOSOPHIES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={!philosophy.enabled}
                  onClick={() =>
                    onUpdateSettings({
                      philosophy: { ...philosophy, mode: p.id },
                    })
                  }
                  aria-pressed={philosophy.mode === p.id}
                  className={`py-1.5 px-2 text-[11px] font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                    philosophy.mode === p.id
                      ? 'bg-[#141413] text-white border-[#141413]'
                      : 'bg-white text-[#5B5A55] border-[#DFDED7] hover:text-[#141413]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div>
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="text-[#5B5A55]">Stylistic Intensity</span>
                <span className="font-mono tabular-nums text-[#141413]">
                  {Math.round(philosophy.intensity * 100)}%
                </span>
              </div>
              <input
                type="range"
                aria-label="Design philosophy intensity"
                min={0}
                max={100}
                value={Math.round(philosophy.intensity * 100)}
                disabled={!philosophy.enabled}
                onChange={(e) =>
                  onUpdateSettings({
                    philosophy: {
                      ...philosophy,
                      intensity: Number(e.target.value) / 100,
                    },
                  })
                }
                className="w-full studio-slider"
              />
            </div>
          </div>
        </div>

        {/* 4. Geometric Precision Control */}
        <div className="px-4 py-3.5">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <label htmlFor="toggle-precision" className="text-[12px] font-semibold text-[#141413]">
              Geometric Precision
            </label>
            <ToggleSwitch
              id="toggle-precision"
              label={`Toggle Geometric Precision for ${editScope === 'char' ? selectedChar : 'all glyphs'}`}
              checked={geometricPrecision.enabled}
              onChange={(enabled) =>
                onUpdateSettings({
                  geometricPrecision: { ...geometricPrecision, enabled },
                })
              }
            />
          </div>
          <div
            className={`space-y-2.5 ${
              geometricPrecision.enabled ? '' : 'opacity-45 pointer-events-none'
            }`}
          >
            <div>
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="text-[#5B5A55]">Ortho &amp; Grid Snap</span>
                <span className="font-mono tabular-nums text-[#141413]">
                  {Math.round(geometricPrecision.level * 100)}%
                </span>
              </div>
              <input
                type="range"
                aria-label="Geometric precision level"
                min={0}
                max={100}
                value={Math.round(geometricPrecision.level * 100)}
                disabled={!geometricPrecision.enabled}
                onChange={(e) =>
                  onUpdateSettings({
                    geometricPrecision: {
                      ...geometricPrecision,
                      level: Number(e.target.value) / 100,
                    },
                  })
                }
                className="w-full studio-slider"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#5B5A55]">UPM Grid Step</span>
              <div className="flex items-center gap-1">
                {[5, 10, 25].map((step) => (
                  <button
                    key={step}
                    type="button"
                    disabled={!geometricPrecision.enabled}
                    onClick={() =>
                      onUpdateSettings({
                        geometricPrecision: {
                          ...geometricPrecision,
                          gridStep: step,
                        },
                      })
                    }
                    aria-pressed={geometricPrecision.gridStep === step}
                    className={`px-2 py-0.5 text-[11px] font-mono tabular-nums rounded border transition-colors cursor-pointer ${
                      geometricPrecision.gridStep === step
                        ? 'bg-[#141413] text-white border-[#141413]'
                        : 'bg-white text-[#5B5A55] border-[#DFDED7] hover:text-[#141413]'
                    }`}
                  >
                    {step}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* 5. Optical Stem Weight Offset */}
        <div className="px-4 py-3.5">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <label htmlFor="toggle-weight" className="text-[12px] font-semibold text-[#141413]">
              Optical Stem Weight
            </label>
            <ToggleSwitch
              id="toggle-weight"
              label={`Toggle Optical Stem Weight for ${editScope === 'char' ? selectedChar : 'all glyphs'}`}
              checked={strokeWeight.enabled}
              onChange={(enabled) =>
                onUpdateSettings({ strokeWeight: { ...strokeWeight, enabled } })
              }
            />
          </div>
          <div className={strokeWeight.enabled ? '' : 'opacity-45 pointer-events-none'}>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-[#5B5A55]">Normal Offset</span>
              <span className="font-mono tabular-nums text-[#141413]">
                {strokeWeight.offset > 0 ? `+${strokeWeight.offset}` : strokeWeight.offset} u
              </span>
            </div>
            <input
              type="range"
              aria-label="Optical stem weight offset"
              min={-40}
              max={40}
              value={strokeWeight.offset}
              disabled={!strokeWeight.enabled}
              onChange={(e) =>
                onUpdateSettings({
                  strokeWeight: { ...strokeWeight, offset: Number(e.target.value) },
                })
              }
              className="w-full studio-slider"
            />
          </div>
        </div>
      </div>
    </aside>
  );
}
