import React from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  HardDrive,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Table2,
  Terminal,
  X,
} from 'lucide-react';
import { LanguageCode, WorkspaceTab } from '../types/parquet';
import { TRANSLATIONS } from '../i18n/translations';

interface SideNavProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  datasetCount: number;
  syncCount: number;
  lang: LanguageCode;
}

export const SideNav: React.FC<SideNavProps> = ({
  activeTab,
  onSelectTab,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  datasetCount,
  syncCount,
  lang,
}) => {
  const t = TRANSLATIONS[lang];

  const navItems: {
    id: WorkspaceTab;
    label: string;
    hint: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    {
      id: 'explorer',
      label: t.explorer,
      hint: lang === 'bn' ? 'ডাটা ও মেটাডাটা' : 'Grid & Metadata',
      icon: Table2,
    },
    {
      id: 'sql',
      label: t.sqlQuery,
      hint: lang === 'bn' ? 'ডাকডিবি এসকিউএল' : 'DuckDB Engine',
      icon: Terminal,
    },
    {
      id: 'charts',
      label: t.chartStudio,
      hint: lang === 'bn' ? 'কাস্টম ভিজ্যুয়ালাইজেশন' : 'Visual Builder',
      icon: BarChart3,
    },
    {
      id: 'bridge',
      label: t.dbBridge,
      hint: lang === 'bn' ? 'সিঙ্ক ও এপিআই গেটওয়ে' : 'Sync & REST API',
      icon: ArrowLeftRight,
    },
    {
      id: 'directory',
      label: t.freeDatabases,
      hint: lang === 'bn' ? 'ক্লাউড, S3 ও সেল্ফ-হোস্টেড' : 'Cloud, S3 & Self-Hosted',
      icon: HardDrive,
    },
  ];

  const handleSelect = (tab: WorkspaceTab) => {
    onSelectTab(tab);
    onCloseMobile();
  };

  const navBody = (isMobileDrawer: boolean) => {
    const compact = !isMobileDrawer && collapsed;
    return (
      <div className="flex flex-col h-full justify-between py-3 px-2.5">
        <div className="space-y-1">
          {!compact && (
            <div className="px-2.5 pb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                {lang === 'bn' ? 'নেভিগেশন' : 'Workspace'}
              </span>
              {isMobileDrawer && (
                <button
                  type="button"
                  onClick={onCloseMobile}
                  aria-label="Close navigation menu"
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          )}

          <nav aria-label="Primary Sidebar Navigation" className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelect(item.id)}
                  title={compact ? item.label : undefined}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center gap-3 rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    compact ? 'justify-center px-2 py-2.5' : 'px-3 py-2.5 text-left'
                  } ${
                    isActive
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100 font-medium'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? 'text-blue-600 dark:text-blue-400' : 'opacity-80'
                    }`}
                  />
                  {!compact && (
                    <div className="min-w-0 flex-1">
                      <div className="text-xs leading-tight truncate">{item.label}</div>
                      <div className="text-[10px] text-slate-400 dark:text-slate-500 font-normal truncate mt-0.5">
                        {item.hint}
                      </div>
                    </div>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Vault Summary & Collapse Button */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
          {!compact && (
            <div className="px-2.5 py-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 space-y-1">
              <div className="truncate">
                {datasetCount} {lang === 'bn' ? 'টি .parquet টেবিল' : '.parquet tables'}
              </div>
              {syncCount > 0 && (
                <div className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-sans font-medium">
                  <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                  <span className="truncate">{syncCount} live sync active</span>
                </div>
              )}
            </div>
          )}

          {!isMobileDrawer && (
            <button
              type="button"
              onClick={onToggleCollapse}
              title={compact ? 'Expand side navigation' : 'Collapse side navigation'}
              className={`w-full flex items-center gap-2 rounded-lg text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors ${
                compact ? 'justify-center px-2 py-2' : 'px-3 py-2'
              }`}
            >
              {compact ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <>
                  <PanelLeftClose className="w-4 h-4 shrink-0" />
                  <span>{lang === 'bn' ? 'মেনু ছোট করুন' : 'Collapse menu'}</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop Persistent Left Side Navigation */}
      <aside
        className={`hidden md:flex flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0 transition-[width] duration-150 ${
          collapsed ? 'w-16' : 'w-56'
        }`}
      >
        {navBody(false)}
      </aside>

      {/* Mobile Slide-Over Side Navigation */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[80vw] bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 h-full shadow-xl">
            {navBody(true)}
          </aside>
        </div>
      )}
    </>
  );
};
