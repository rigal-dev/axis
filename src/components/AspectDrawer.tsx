import { X } from 'lucide-react';
import { AspectInspectorPanel } from './AspectInspectorPanel';
import type { GlyphAspectSettings } from '../engine/types';

interface AspectDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  selectedChar: string;
  editScope: 'global' | 'char';
  onChangeEditScope: (scope: 'global' | 'char') => void;
  hasCharOverride: boolean;
  effectiveSettings: GlyphAspectSettings;
  onUpdateSettings: (patch: Partial<GlyphAspectSettings>) => void;
  onResetCharOverride: () => void;
  onApplyCharToGlobal: () => void;
}

export function AspectDrawer({
  isOpen,
  onClose,
  selectedChar,
  editScope,
  onChangeEditScope,
  hasCharOverride,
  effectiveSettings,
  onUpdateSettings,
  onResetCharOverride,
  onApplyCharToGlobal,
}: AspectDrawerProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div
        className="fixed inset-0 bg-black/25"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Typographic Aspects Drawer"
        className="relative z-50 w-full max-w-[348px] h-full bg-white border-l border-[#DFDED7] shadow-2xl flex flex-col"
      >
        <div className="px-4 py-3 border-b border-[#E4E3DD] flex items-center justify-between bg-[#FAFAF8]">
          <span className="font-display text-[13px] font-semibold text-[#141413]">
            Character &amp; Aspect Controls
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close aspects drawer"
            className="p-1.5 text-[#6E6D68] hover:text-[#141413] hover:bg-[#ECEBE6] rounded transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 flex [&>aside]:w-full [&>aside]:border-none">
          <AspectInspectorPanel
            selectedChar={selectedChar}
            editScope={editScope}
            onChangeEditScope={onChangeEditScope}
            hasCharOverride={hasCharOverride}
            effectiveSettings={effectiveSettings}
            onUpdateSettings={onUpdateSettings}
            onResetCharOverride={onResetCharOverride}
            onApplyCharToGlobal={onApplyCharToGlobal}
          />
        </div>
      </div>
    </div>
  );
}
