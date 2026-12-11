import React from 'react';
import { FolderOpen, Languages, Menu, Moon, RefreshCw, Sun } from 'lucide-react';
import { DatasetEntry, LanguageCode, WorkspaceTab } from '../types/parquet';
import { TRANSLATIONS } from '../i18n/translations';

interface TopBarProps {
  activeTab: WorkspaceTab;
  activeDataset: DatasetEntry | null;
  booting: boolean;
  syncCount: number;
  onSelectHome: () => void;
  onOpenImportModal: () => void;
  onOpenMobileNav: () => void;
  lang: LanguageCode;
  onToggleLang: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  activeDataset,
  booting,
  syncCount,
  onSelectHome,
  onOpenImportModal,
  onOpenMobileNav,
  lang,
  onToggleLang,
  darkMode,
  onToggleDarkMode,
}) => {
  const t = TRANSLATIONS[lang];

  const sectionLabelMap: Record<WorkspaceTab, string> = {
    explorer: t.explorer,
    sql: t.sqlQuery,
    charts: t.chartStudio,
    bridge: t.dbBridge,
    directory: t.freeDatabases,
  };

  return (
    <header className="h-14 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 md:px-6 flex items-center justify-between gap-4 shrink-0">
      {/* Left: Mobile Menu Trigger + Brand + Active Section */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileNav}
          aria-label="Open side navigation"
          className="md:hidden p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
        >
          <Menu className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={onSelectHome}
          className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
        >
          <span className="hidden min-[480px]:inline">Parquet Universal Database Bridge</span>
          <span className="hidden max-[479px]:inline">Parquet Bridge</span>
        </button>

        <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">
          /
        </span>
        <span className="hidden sm:inline text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
          {sectionLabelMap[activeTab]}
        </span>
      </div>

      {/* Center: Active Parquet Vault Context (unboxed metadata) */}
      <div className="hidden lg:flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
        <span className="truncate">
          {activeDataset
            ? `Vault: ${activeDataset.displayName} (${activeDataset.rowCount.toLocaleString()} rows)`
            : booting
              ? 'Mounting Apache Parquet Vault...'
              : 'Apache Parquet Vault ready'}
        </span>
        {syncCount > 0 && (
          <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-sans font-medium shrink-0">
            <RefreshCw className="w-3 h-3 animate-spin" />
            <span>{syncCount} sync active</span>
          </span>
        )}
      </div>

      {/* Right: Language, Theme, and Primary Action */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onToggleLang}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          title="Switch Language (English / বাংলা)"
        >
          <Languages className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{lang === 'en' ? 'বাংলা' : 'English'}</span>
        </button>

        <button
          type="button"
          onClick={onToggleDarkMode}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          aria-label="Toggle color theme"
        >
          {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          <span className="hidden sm:inline">{darkMode ? 'Light' : 'Dark'}</span>
        </button>

        <button
          type="button"
          onClick={onOpenImportModal}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 active:bg-blue-800 rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
        >
          <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{t.openFile}</span>
        </button>
      </div>
    </header>
  );
};
