import React from 'react';
import {
  Database,
  FileSpreadsheet,
  Plus,
  Trash2,
  Columns3,
  Terminal,
} from 'lucide-react';
import { DatasetEntry, LanguageCode } from '../types/parquet';
import { TRANSLATIONS } from '../i18n/translations';
import { formatBytes } from '../utils/exportHelpers';

interface SidebarProps {
  datasets: DatasetEntry[];
  activeDatasetId: string | null;
  onSelectDataset: (id: string) => void;
  onDeleteDataset: (id: string) => void;
  onOpenImportModal: () => void;
  onInsertSqlSnippet: (sql: string) => void;
  onLoadSample: (kind: 'ecommerce' | 'climate') => void;
  lang: LanguageCode;
}

export const Sidebar: React.FC<SidebarProps> = ({
  datasets,
  activeDatasetId,
  onSelectDataset,
  onDeleteDataset,
  onOpenImportModal,
  onInsertSqlSnippet,
  onLoadSample,
  lang,
}) => {
  const t = TRANSLATIONS[lang];
  const activeDataset = datasets.find((d) => d.id === activeDatasetId) || null;

  return (
    <aside className="hidden lg:flex w-60 xl:w-64 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex-col shrink-0 overflow-hidden">
      {/* Datasets Section */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 tracking-tight">
            {t.datasets}
          </h2>
          <button
            type="button"
            onClick={onOpenImportModal}
            title="Add Parquet, CSV, JSON or Remote URL"
            className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
        <p className="text-[11px] text-slate-400 dark:text-slate-500 mb-3">
          {lang === 'bn'
            ? 'Apache Parquet (.parquet) হিসেবে সংরক্ষিত'
            : 'Persisted as Apache Parquet (.parquet)'}
        </p>

        {datasets.length === 0 ? (
          <div className="text-xs text-slate-500 dark:text-slate-400 py-3">
            No tables loaded yet.
          </div>
        ) : (
          <div className="space-y-1 max-h-56 overflow-y-auto pr-1">
            {datasets.map((ds) => {
              const active = ds.id === activeDatasetId;
              return (
                <div
                  key={ds.id}
                  className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left transition-colors ${
                    active
                      ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectDataset(ds.id)}
                    className="flex-1 min-w-0 text-left focus-visible:outline-none"
                  >
                    <div className="flex items-center gap-2">
                      {ds.sourceType === 'remote-db' ? (
                        <Database className="w-3.5 h-3.5 shrink-0 opacity-75" />
                      ) : (
                        <FileSpreadsheet className="w-3.5 h-3.5 shrink-0 opacity-75" />
                      )}
                      <span className="text-xs font-semibold truncate">{ds.tableName}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5 truncate pl-5">
                      {ds.rowCount.toLocaleString()} {t.rows} · {ds.columns.length} cols ·{' '}
                      {formatBytes(ds.fileSizeBytes)}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteDataset(ds.id);
                    }}
                    aria-label={`Remove ${ds.tableName}`}
                    className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded transition-opacity"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2">
          <button
            type="button"
            onClick={() => onLoadSample('ecommerce')}
            className="flex-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded transition-colors whitespace-nowrap"
          >
            + E-Commerce
          </button>
          <button
            type="button"
            onClick={() => onLoadSample('climate')}
            className="flex-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded transition-colors whitespace-nowrap"
          >
            + Climate
          </button>
        </div>
      </div>

      {/* Schema Inspector */}
      <div className="flex-1 overflow-y-auto p-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Columns3 className="w-3.5 h-3.5" />
            <span>{t.schema}</span>
          </h2>
          {activeDataset && (
            <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
              {activeDataset.columns.length} cols
            </span>
          )}
        </div>

        {activeDataset ? (
          <div className="space-y-1">
            {activeDataset.columns.map((col) => (
              <button
                key={col.name}
                type="button"
                onClick={() =>
                  onInsertSqlSnippet(
                    `SELECT "${col.name}", COUNT(*) AS total\nFROM "${activeDataset.tableName}"\nGROUP BY "${col.name}"\nORDER BY total DESC\nLIMIT 25;`
                  )
                }
                title="Click to query this column in SQL Studio"
                className="w-full flex items-center justify-between gap-2 px-2 py-1.5 text-left rounded hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors group"
              >
                <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate font-mono">
                  {col.name}
                </span>
                <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 shrink-0 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                  {col.type}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-400 dark:text-slate-500">Select a dataset to view columns.</p>
        )}
      </div>

      {/* Quick SQL Snippets */}
      {activeDataset && (
        <div className="p-4 bg-slate-50/70 dark:bg-slate-900/60">
          <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mb-2.5">
            <Terminal className="w-3.5 h-3.5" />
            <span>{t.savedQueries}</span>
          </h2>
          <div className="space-y-1">
            <button
              type="button"
              onClick={() =>
                onInsertSqlSnippet(`SELECT * FROM "${activeDataset.tableName}" LIMIT 100;`)
              }
              className="w-full text-left px-2 py-1.5 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded transition-colors truncate"
            >
              Preview top 100 rows
            </button>
            <button
              type="button"
              onClick={() =>
                onInsertSqlSnippet(`SUMMARIZE "${activeDataset.tableName}";`)
              }
              className="w-full text-left px-2 py-1.5 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded transition-colors truncate"
            >
              Summarize column distributions
            </button>
            <button
              type="button"
              onClick={() => {
                const textCol = activeDataset.columns.find((c) =>
                  /VARCHAR|TEXT|STRING/i.test(c.type)
                );
                const numCol = activeDataset.columns.find((c) =>
                  /INT|DOUBLE|FLOAT|DECIMAL|BIGINT/i.test(c.type)
                );
                if (textCol && numCol) {
                  onInsertSqlSnippet(
                    `SELECT "${textCol.name}",\n  COUNT(*) AS record_count,\n  ROUND(SUM("${numCol.name}"), 2) AS total_${numCol.name},\n  ROUND(AVG("${numCol.name}"), 2) AS avg_${numCol.name}\nFROM "${activeDataset.tableName}"\nGROUP BY "${textCol.name}"\nORDER BY total_${numCol.name} DESC\nLIMIT 20;`
                  );
                } else {
                  onInsertSqlSnippet(
                    `SELECT COUNT(*) AS total_rows FROM "${activeDataset.tableName}";`
                  );
                }
              }}
              className="w-full text-left px-2 py-1.5 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded transition-colors truncate"
            >
              Aggregate &amp; rank by category
            </button>
          </div>
        </div>
      )}
    </aside>
  );
};
