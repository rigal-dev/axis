import { Download } from 'lucide-react';

export type WorkspaceTab = 'inspector' | 'specimen' | 'matrix';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenExport: () => void;
  seamlessStage?: boolean;
  darkSurface?: boolean;
  subtitle?: string;
}

export function TopBar({
  activeTab,
  onSelectTab,
  onOpenExport,
  seamlessStage = false,
  darkSurface = false,
  subtitle,
}: TopBarProps) {
  const isDark = seamlessStage && darkSurface;

  return (
    <header
      className={
        seamlessStage
          ? `px-4 sm:px-7 pt-3.5 pb-1.5 flex items-start justify-between gap-3 sm:gap-6 shrink-0 transition-colors ${
              isDark ? 'bg-[#111318] text-slate-100' : 'bg-[#F4F4F0] text-[#141413]'
            }`
          : 'px-4 sm:px-7 py-3.5 bg-[#F8F8F6] border-b border-[#E4E3DD] flex items-center justify-between gap-3 sm:gap-6 shrink-0'
      }
    >
      {/* Zone 1: Clean Title + Quiet Count */}
      <div className="min-w-0">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab('inspector');
          }}
          className={`font-display text-[15px] sm:text-[21px] font-bold tracking-[0.06em] uppercase whitespace-nowrap inline-block focus-visible:outline-2 focus-visible:outline-blue-600 ${
            isDark ? 'text-slate-100' : 'text-[#141413]'
          }`}
        >
          AXIS
        </a>
        {subtitle && (
          <p
            className={`mt-0.5 text-[11px] sm:text-[12px] font-mono tabular-nums truncate ${
              isDark ? 'text-slate-400' : 'text-[#6E6D68]'
            }`}
          >
            {subtitle}
          </p>
        )}
      </div>

      {/* Zone 2 & 3: Quiet Text Nav + Export Action */}
      <div className="flex items-center gap-3 sm:gap-7 shrink-0">
        <nav aria-label="Workspace views" className="flex items-center gap-2.5 sm:gap-6">
          {(
            [
              { id: 'inspector', short: 'Stage', full: 'Type Stage' },
              { id: 'specimen', short: 'Specimen', full: 'Specimen' },
              { id: 'matrix', short: 'Matrix', full: 'Matrix' },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={`relative py-1 text-[12px] sm:text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? isDark
                      ? 'text-slate-100'
                      : 'text-[#141413]'
                    : isDark
                      ? 'text-slate-400 hover:text-slate-100'
                      : 'text-[#6E6D68] hover:text-[#141413]'
                }`}
              >
                <span className="sm:hidden">{tab.short}</span>
                <span className="hidden sm:inline">{tab.full}</span>
                {active && (
                  <span
                    className={`absolute inset-x-0 -bottom-0.5 h-[1.5px] ${
                      isDark ? 'bg-sky-400' : 'bg-[#141413]'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={onOpenExport}
          aria-label="Export"
          title="Export"
          className={`inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-[12px] font-medium rounded-full border transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
            isDark
              ? 'text-slate-100 border-white/25 hover:bg-white/10'
              : 'text-[#141413] border-[#141413]/20 hover:bg-[#141413] hover:text-white'
          }`}
        >
          <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Export</span>
        </button>
      </div>
    </header>
  );
}
