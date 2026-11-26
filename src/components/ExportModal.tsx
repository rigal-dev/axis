import { useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';
import { compileFontOnServer } from '../engine/fontCompiler';
import type {
  BlendLayer,
  BlendMethod,
  CategoryWeightMap,
  CharacterOverrideMap,
  GlyphAspectSettings,
  RegistrationMode,
} from '../engine/types';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  familyName: string;
  onChangeFamilyName: (name: string) => void;
  layers: BlendLayer[];
  categoryWeights: CategoryWeightMap;
  globalSettings: GlyphAspectSettings;
  overrides: CharacterOverrideMap;
  readyFontCount: number;
  registrationMode: RegistrationMode;
  blendMethod: BlendMethod;
  fillCutoff: number;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ExportModal({
  isOpen,
  onClose,
  familyName,
  onChangeFamilyName,
  layers,
  categoryWeights,
  globalSettings,
  overrides,
  readyFontCount,
  registrationMode,
  blendMethod,
  fillCutoff,
}: ExportModalProps) {
  const [styleName, setStyleName] = useState('Hybrid Regular');
  const [scope, setScope] = useState<'basic' | 'alphanumeric'>('basic');
  const [busyFormat, setBusyFormat] = useState<'otf' | 'woff2' | null>(null);
  const [lastExportInfo, setLastExportInfo] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedCss, setCopiedCss] = useState(false);

  if (!isOpen) return null;

  const slug =
    (familyName.trim() || 'AxisBlendHybrid')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'axisblend-hybrid';

  const cssSnippet = `@font-face {
  font-family: "${familyName.trim() || 'AxisBlend Hybrid'}";
  src: url("./${slug}.woff2") format("woff2"),
       url("./${slug}.otf") format("opentype");
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}`;

  const handleExport = async (format: 'otf' | 'woff2') => {
    setBusyFormat(format);
    setErrorMsg(null);
    setLastExportInfo(null);

    try {
      const compiled = await compileFontOnServer({
        familyName,
        styleName,
        scope,
        layers,
        categoryWeights,
        globalSettings,
        overrides,
        format,
        samplePoints: 56,
        registrationMode,
        blendMethod,
        fillCutoff,
      });

      const ext = format;
      triggerDownload(compiled.blob, `${slug}.${ext}`);
      setLastExportInfo(
        `Exported ${slug}.${ext} · ${compiled.glyphCount} glyphs · ${(compiled.blob.size / 1024).toFixed(1)} KB`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Font export failed');
    } finally {
      setBusyFormat(null);
    }
  };

  const handleCopyCss = async () => {
    try {
      await navigator.clipboard.writeText(cssSnippet);
      setCopiedCss(true);
      setTimeout(() => setCopiedCss(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-6"
    >
      <div className="w-full max-w-lg bg-white border border-[#DFDED7] rounded-lg shadow-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E4E3DD] flex items-center justify-between gap-4">
          <div>
            <h2 id="export-modal-title" className="font-display text-[16px] font-semibold text-[#141413]">
              Export Hybrid Typeface
            </h2>
            <p className="text-[12px] text-[#6E6D68] tabular-nums">
              Compile {readyFontCount} blended Google Fonts into .OTF and .WOFF2
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export dialog"
            className="p-1.5 text-[#6E6D68] hover:text-[#141413] hover:bg-[#F2F1EC] rounded transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="export-family-name"
                className="block text-[12px] font-medium text-[#343430] mb-1.5"
              >
                Font Family Name
              </label>
              <input
                id="export-family-name"
                type="text"
                value={familyName}
                onChange={(e) => onChangeFamilyName(e.target.value)}
                className="w-full px-3 py-2 text-[13px] bg-white border border-[#DFDED7] rounded-md text-[#141413] focus:border-blue-700 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="export-style-name"
                className="block text-[12px] font-medium text-[#343430] mb-1.5"
              >
                Style Subfamily
              </label>
              <input
                id="export-style-name"
                type="text"
                value={styleName}
                onChange={(e) => setStyleName(e.target.value)}
                className="w-full px-3 py-2 text-[13px] bg-white border border-[#DFDED7] rounded-md text-[#141413] focus:border-blue-700 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <span className="block text-[12px] font-medium text-[#343430] mb-1.5">
              Character Set Scope
            </span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setScope('basic')}
                aria-pressed={scope === 'basic'}
                className={`py-2 px-3 text-[12px] font-medium rounded-md border text-left transition-colors cursor-pointer ${
                  scope === 'basic'
                    ? 'bg-[#141413] text-white border-[#141413]'
                    : 'bg-white text-[#343430] border-[#DFDED7] hover:bg-[#FAFAF8]'
                }`}
              >
                Basic Latin (88 glyphs)
              </button>
              <button
                type="button"
                onClick={() => setScope('alphanumeric')}
                aria-pressed={scope === 'alphanumeric'}
                className={`py-2 px-3 text-[12px] font-medium rounded-md border text-left transition-colors cursor-pointer ${
                  scope === 'alphanumeric'
                    ? 'bg-[#141413] text-white border-[#141413]'
                    : 'bg-white text-[#343430] border-[#DFDED7] hover:bg-[#FAFAF8]'
                }`}
              >
                Alphanumeric (62 glyphs)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              disabled={busyFormat !== null || layers.length === 0}
              onClick={() => handleExport('otf')}
              className="inline-flex items-center justify-center gap-2 py-2.5 px-4 text-[13px] font-medium text-white bg-[#141413] hover:bg-blue-700 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              {busyFormat === 'otf' ? 'Compiling OTF…' : 'Download .OTF'}
            </button>

            <button
              type="button"
              disabled={busyFormat !== null || layers.length === 0}
              onClick={() => handleExport('woff2')}
              className="inline-flex items-center justify-center gap-2 py-2.5 px-4 text-[13px] font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              {busyFormat === 'woff2' ? 'Encoding WOFF2…' : 'Download .WOFF2'}
            </button>
          </div>

          {lastExportInfo && (
            <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-md text-[12px] text-emerald-900 font-mono tabular-nums">
              {lastExportInfo}
            </div>
          )}

          {errorMsg && (
            <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-md text-[12px] text-red-800">
              {errorMsg}
            </div>
          )}

          <div className="pt-2 border-t border-[#ECEBE6]">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-medium text-[#5B5A55]">
                Production @font-face CSS
              </span>
              <button
                type="button"
                onClick={handleCopyCss}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:text-blue-900 cursor-pointer"
              >
                {copiedCss ? (
                  <>
                    <Check className="w-3 h-3" aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" aria-hidden="true" />
                    Copy CSS
                  </>
                )}
              </button>
            </div>
            <pre className="p-3 bg-[#F6F6F3] border border-[#E4E3DD] rounded text-[11px] font-mono text-[#343430] overflow-x-auto leading-relaxed">
              {cssSnippet}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
