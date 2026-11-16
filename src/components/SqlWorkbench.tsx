import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Clock,
  Download,
  HardDriveDownload,
  Play,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { DatasetEntry, LanguageCode, QueryResult } from '../types/parquet';
import { exportQueryToParquetBytes, runSqlQuery } from '../services/duckdbService';
import {
  downloadCsvRows,
  downloadJsonRows,
  downloadParquetBytes,
} from '../utils/exportHelpers';
import { TRANSLATIONS } from '../i18n/translations';

interface SqlWorkbenchProps {
  datasets: DatasetEntry[];
  activeDataset: DatasetEntry | null;
  sqlText: string;
  onChangeSqlText: (sql: string) => void;
  lastResult: QueryResult | null;
  onQueryResult: (result: QueryResult) => void;
  onVisualizeResult: () => void;
  onPushResultToDb: (tableName: string, columns: string[], rows: Record<string, unknown>[]) => void;
  onSaveResultToVault: (tableName: string, sql: string) => Promise<void>;
  lang: LanguageCode;
}

export const SqlWorkbench: React.FC<SqlWorkbenchProps> = ({
  datasets,
  activeDataset,
  sqlText,
  onChangeSqlText,
  lastResult,
  onQueryResult,
  onVisualizeResult,
  onPushResultToDb,
  onSaveResultToVault,
  lang,
}) => {
  const t = TRANSLATIONS[lang];
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [namingVaultTable, setNamingVaultTable] = useState(false);
  const [vaultTableName, setVaultTableName] = useState('');
  const [savingVault, setSavingVault] = useState(false);

  useEffect(() => {
    if (!sqlText.trim() && activeDataset) {
      onChangeSqlText(
        `SELECT *\nFROM "${activeDataset.tableName}"\nLIMIT 100;`
      );
    }
  }, [activeDataset?.id]);

  const executeQuery = async (overrideSql?: string) => {
    const query = (overrideSql ?? sqlText).trim();
    if (!query) return;
    setRunning(true);
    setError(null);
    try {
      const res = await runSqlQuery(query);
      onQueryResult(res);
      setHistory((prev) => [query, ...prev.filter((h) => h !== query)].slice(0, 12));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SQL execution failed');
    } finally {
      setRunning(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      executeQuery();
    }
  };

  const handleExportParquet = async () => {
    if (!lastResult) return;
    try {
      const bytes = await exportQueryToParquetBytes(lastResult.sql);
      downloadParquetBytes(bytes, `query_result_${Date.now()}.parquet`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Parquet export failed');
    }
  };

  const applyTemplate = (kind: 'aggregate' | 'window' | 'summarize') => {
    if (!activeDataset) return;
    const textCol =
      activeDataset.columns.find((c) => /VARCHAR|TEXT|STRING/i.test(c.type))?.name ||
      activeDataset.columns[0]?.name;
    const numCol =
      activeDataset.columns.find((c) => /INT|DOUBLE|FLOAT|DECIMAL|BIGINT/i.test(c.type))?.name;

    let q = `SELECT * FROM "${activeDataset.tableName}" LIMIT 50;`;
    if (kind === 'summarize') {
      q = `SUMMARIZE "${activeDataset.tableName}";`;
    } else if (kind === 'aggregate' && textCol && numCol) {
      q = `SELECT\n  "${textCol}",\n  COUNT(*) AS total_records,\n  ROUND(SUM("${numCol}"), 2) AS sum_${numCol},\n  ROUND(AVG("${numCol}"), 2) AS avg_${numCol}\nFROM "${activeDataset.tableName}"\nGROUP BY "${textCol}"\nORDER BY sum_${numCol} DESC\nLIMIT 25;`;
    } else if (kind === 'window' && textCol && numCol) {
      q = `SELECT\n  "${textCol}",\n  "${numCol}",\n  RANK() OVER (PARTITION BY "${textCol}" ORDER BY "${numCol}" DESC) AS rank_in_group\nFROM "${activeDataset.tableName}"\nQUALIFY rank_in_group <= 3\nLIMIT 60;`;
    }
    onChangeSqlText(q);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-slate-50 dark:bg-slate-950">
      {/* SQL Editor Header & Toolbar */}
      <div className="px-6 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={running}
            onClick={() => executeQuery()}
            className="inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{running ? 'Running...' : `${t.runSql} (Ctrl+Enter)`}</span>
          </button>

          {activeDataset && (
            <div className="flex items-center gap-1.5 pl-2 border-l border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => applyTemplate('aggregate')}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
              >
                Group &amp; Aggregate
              </button>
              <button
                type="button"
                onClick={() => applyTemplate('window')}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
              >
                Top-N Window
              </button>
              <button
                type="button"
                onClick={() => applyTemplate('summarize')}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
              >
                {t.summarize}
              </button>
            </div>
          )}
        </div>

        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
          DuckDB SQL Dialect · {datasets.length} table{datasets.length !== 1 ? 's' : ''} mounted
        </div>
      </div>

      {/* Editor Area */}
      <div className="p-4 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
          <div className="lg:col-span-3">
            <textarea
              value={sqlText}
              onChange={(e) => onChangeSqlText(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={7}
              spellCheck={false}
              aria-label="SQL Query Editor"
              placeholder="SELECT * FROM your_parquet_table LIMIT 100;"
              className="w-full p-3.5 text-xs leading-relaxed font-mono bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 resize-y"
            />
            {activeDataset && (
              <div className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-1">
                <span className="text-[11px] text-slate-400 shrink-0">Insert column:</span>
                {activeDataset.columns.slice(0, 14).map((col) => (
                  <button
                    key={col.name}
                    type="button"
                    onClick={() => onChangeSqlText(`${sqlText}${sqlText.endsWith(' ') ? '' : ' '}"${col.name}"`)}
                    className="px-2 py-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded transition-colors whitespace-nowrap shrink-0"
                  >
                    {col.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Query History */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 bg-slate-50/70 dark:bg-slate-950/60 flex flex-col max-h-48">
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-1.5 mb-2">
              <Clock className="w-3.5 h-3.5" />
              <span>Recent Queries</span>
            </div>
            {history.length === 0 ? (
              <div className="text-xs text-slate-400 dark:text-slate-500 my-auto text-center">
                Executed SQL queries appear here.
              </div>
            ) : (
              <div className="space-y-1 overflow-y-auto pr-1">
                {history.map((h, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => onChangeSqlText(h)}
                    className="w-full text-left px-2 py-1.5 text-[11px] font-mono text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded truncate transition-colors"
                    title={h}
                  >
                    {h.replace(/\s+/g, ' ')}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {error && (
          <div className="mt-3 px-3.5 py-2.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs font-mono text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
      </div>

      {/* Results Header + Table */}
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-white dark:bg-slate-950">
        {lastResult ? (
          <>
            <div className="px-6 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 flex items-center gap-2">
                <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                  {lastResult.rowCount.toLocaleString()} rows returned
                </span>
                <span aria-hidden="true">·</span>
                <span>{lastResult.columns.length} columns</span>
                <span aria-hidden="true">·</span>
                <span>{lastResult.elapsedMs} ms</span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onVisualizeResult}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md transition-colors"
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  <span>{t.visualize}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onPushResultToDb('sql_export', lastResult.columns, lastResult.rows)
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md transition-colors"
                >
                  <UploadCloud className="w-3.5 h-3.5" />
                  <span>{t.pushToDb}</span>
                </button>
                {namingVaultTable ? (
                  <div className="inline-flex items-center gap-1.5">
                    <input
                      type="text"
                      value={vaultTableName}
                      onChange={(e) => setVaultTableName(e.target.value)}
                      placeholder="table_name"
                      className="w-36 px-2 py-1 text-xs font-mono bg-white dark:bg-slate-950 border border-emerald-400 dark:border-emerald-700 rounded-md focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={savingVault || !vaultTableName.trim()}
                      onClick={async () => {
                        setSavingVault(true);
                        setError(null);
                        try {
                          await onSaveResultToVault(vaultTableName.trim(), lastResult.sql);
                          setNamingVaultTable(false);
                        } catch (err) {
                          setError(
                            err instanceof Error ? err.message : 'Failed to save result to Parquet Vault'
                          );
                        } finally {
                          setSavingVault(false);
                        }
                      }}
                      className="px-2.5 py-1 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md disabled:opacity-50"
                    >
                      {savingVault ? 'Saving...' : 'Save'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setNamingVaultTable(false)}
                      className="px-2 py-1 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setVaultTableName(`sql_view_${Date.now().toString().slice(-4)}`);
                      setNamingVaultTable(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border border-emerald-200 dark:border-emerald-800 rounded-md transition-colors"
                  >
                    <HardDriveDownload className="w-3.5 h-3.5" />
                    <span>Save to .parquet Vault</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleExportParquet}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download .parquet</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadCsvRows(lastResult.columns, lastResult.rows, 'query_result.csv')
                  }
                  className="px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  CSV
                </button>
                <button
                  type="button"
                  onClick={() => downloadJsonRows(lastResult.rows, 'query_result.json')}
                  className="px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  JSON
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="w-12 px-3 py-2 text-[11px] font-mono text-slate-400 text-right border-r border-slate-200 dark:border-slate-800">
                      #
                    </th>
                    {lastResult.columns.map((col) => (
                      <th
                        key={col}
                        className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 last:border-r-0 font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap"
                      >
                        <div>{col}</div>
                        <div className="text-[10px] font-mono font-normal text-slate-400">
                          {lastResult.columnTypes[col]}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {lastResult.rows.slice(0, 1000).map((row, idx) => (
                    <tr key={idx} className="h-9 hover:bg-slate-50 dark:hover:bg-slate-900/60">
                      <td className="px-3 py-1.5 text-[11px] font-mono tabular-nums text-slate-400 text-right border-r border-slate-100 dark:border-slate-800/70">
                        {idx + 1}
                      </td>
                      {lastResult.columns.map((col) => {
                        const val = row[col];
                        const isNum = typeof val === 'number';
                        return (
                          <td
                            key={col}
                            className={`px-3 py-1.5 border-r border-slate-100 dark:border-slate-800/60 last:border-r-0 max-w-[260px] truncate ${
                              isNum
                                ? 'text-right font-mono tabular-nums text-slate-800 dark:text-slate-200'
                                : 'text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {val === null || val === undefined ? (
                              <span className="italic text-slate-400 font-mono text-[11px]">null</span>
                            ) : (
                              String(val)
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500 dark:text-slate-400">
            <Sparkles className="w-8 h-8 text-slate-300 dark:text-slate-700 mb-2" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Ready to run analytical SQL over Parquet
            </p>
            <p className="text-xs mt-1 max-w-md">
              Supports CTEs, window functions, JOINs across tables, SUMMARIZE, and direct Parquet binary export.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
