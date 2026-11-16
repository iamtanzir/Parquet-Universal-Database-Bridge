import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  FileCode2,
  Layers,
  Search,
  Table2,
  UploadCloud,
} from 'lucide-react';
import {
  ColumnSummaryStat,
  DatasetEntry,
  LanguageCode,
} from '../types/parquet';
import {
  exportQueryToParquetBytes,
  fetchTablePage,
  runSqlQuery,
  summarizeTable,
} from '../services/duckdbService';
import {
  downloadCsvRows,
  downloadJsonRows,
  downloadParquetBytes,
  formatBytes,
} from '../utils/exportHelpers';
import { TRANSLATIONS } from '../i18n/translations';

interface DataGridViewProps {
  dataset: DatasetEntry | null;
  lang: LanguageCode;
  onVisualizeDataset: (tableName: string) => void;
  onPushToDb: (tableName: string, columns: string[], rows: Record<string, unknown>[]) => void;
  onOpenImportModal: () => void;
}

type ExplorerSubTab = 'grid' | 'stats' | 'metadata';

export const DataGridView: React.FC<DataGridViewProps> = ({
  dataset,
  lang,
  onVisualizeDataset,
  onPushToDb,
  onOpenImportModal,
}) => {
  const t = TRANSLATIONS[lang];
  const [subTab, setSubTab] = useState<ExplorerSubTab>('grid');
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [totalFiltered, setTotalFiltered] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [sortCol, setSortCol] = useState<string | undefined>(undefined);
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('ASC');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<ColumnSummaryStat[]>([]);
  const [statsLoading, setStatsLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput);
      setPage(1);
    }, 220);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
    setSortCol(undefined);
    setSearchInput('');
    setDebouncedSearch('');
    setStats([]);
    setError(null);
    setSubTab('grid');
  }, [dataset?.id]);

  useEffect(() => {
    if (!dataset) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchTablePage(
      dataset.tableName,
      page,
      pageSize,
      sortCol,
      sortDir,
      debouncedSearch,
      dataset.columns.map((c) => c.name)
    )
      .then((res) => {
        if (!cancelled) {
          setRows(res.rows);
          setTotalFiltered(res.totalFiltered);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load table rows');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dataset?.id, dataset?.tableName, page, pageSize, sortCol, sortDir, debouncedSearch]);

  useEffect(() => {
    if (subTab === 'stats' && dataset && stats.length === 0) {
      setStatsLoading(true);
      summarizeTable(dataset.tableName)
        .then(setStats)
        .catch(() => setStats([]))
        .finally(() => setStatsLoading(false));
    }
  }, [subTab, dataset?.id]);

  if (!dataset) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-10 text-center">
        <Table2 className="w-10 h-10 text-slate-300 dark:text-slate-700 mb-3" />
        <h3 className="text-base font-semibold text-slate-800 dark:text-slate-200 mb-1">
          No Active Parquet Dataset
        </h3>
        <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mb-5">
          {t.noDatasets}
        </p>
        <button
          type="button"
          onClick={onOpenImportModal}
          className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
        >
          {t.openFile}
        </button>
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const isNumericType = (type: string) => /INT|DOUBLE|FLOAT|DECIMAL|NUMERIC|BIGINT/i.test(type);

  const handleSort = (colName: string) => {
    if (sortCol === colName) {
      setSortDir((prev) => (prev === 'ASC' ? 'DESC' : 'ASC'));
    } else {
      setSortCol(colName);
      setSortDir('ASC');
    }
    setPage(1);
  };

  const handleExportParquet = async () => {
    setExporting(true);
    setError(null);
    try {
      const bytes = await exportQueryToParquetBytes(`SELECT * FROM "${dataset.tableName.replace(/"/g, '""')}"`);
      downloadParquetBytes(bytes, `${dataset.tableName}.parquet`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Parquet export failed');
    } finally {
      setExporting(false);
    }
  };

  const handleExportCsvOrJson = async (format: 'csv' | 'json') => {
    setExporting(true);
    setError(null);
    try {
      const res = await runSqlQuery(`SELECT * FROM "${dataset.tableName.replace(/"/g, '""')}" LIMIT 50000`);
      if (format === 'csv') {
        downloadCsvRows(res.columns, res.rows, `${dataset.tableName}.csv`);
      } else {
        downloadJsonRows(res.rows, `${dataset.tableName}.json`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to export ${format.toUpperCase()}`);
    } finally {
      setExporting(false);
    }
  };

  const handlePushTableToDb = async () => {
    setExporting(true);
    setError(null);
    try {
      const res = await runSqlQuery(`SELECT * FROM "${dataset.tableName.replace(/"/g, '""')}" LIMIT 10000`);
      onPushToDb(dataset.tableName, res.columns, res.rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to prepare rows for DB export');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Dataset Summary & Actions Header */}
      <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="min-w-0">
          <h1 className="text-lg font-bold text-slate-900 dark:text-white truncate">
            {dataset.displayName}
          </h1>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums flex flex-wrap items-center gap-2 mt-0.5">
            <span>{dataset.rowCount.toLocaleString()} {t.rows}</span>
            <span aria-hidden="true">·</span>
            <span>{dataset.columns.length} {t.columns}</span>
            <span aria-hidden="true">·</span>
            <span>{formatBytes(dataset.fileSizeBytes)}</span>
            {dataset.parquetMeta && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  {dataset.parquetMeta.rowGroupCount} row group
                  {dataset.parquetMeta.rowGroupCount !== 1 ? 's' : ''}
                </span>
                <span aria-hidden="true">·</span>
                <span>{dataset.parquetMeta.compressionRatio}x compression</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{dataset.sourceLabel}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onVisualizeDataset(dataset.tableName)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>{t.visualize}</span>
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={handlePushTableToDb}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <UploadCloud className="w-3.5 h-3.5" />
            <span>{t.pushToDb}</span>
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={handleExportParquet}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t.exportParquet}</span>
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => handleExportCsvOrJson('csv')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
          >
            CSV
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => handleExportCsvOrJson('json')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
          >
            JSON
          </button>
        </div>
      </div>

      {/* Sub-navigation & Search Toolbar */}
      <div className="px-6 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('grid')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === 'grid'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Table2 className="w-3.5 h-3.5" />
            <span>{t.dataPreview}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('stats')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === 'stats'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{t.columnStats}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('metadata')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === 'metadata'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5" />
            <span>{t.parquetInternals}</span>
          </button>
        </div>

        {subTab === 'grid' && (
          <div className="flex items-center gap-3 flex-1 max-w-md justify-end">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={t.searchPlaceholder}
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <select
              aria-label="Rows per page"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 font-mono tabular-nums"
            >
              <option value={50}>50 / page</option>
              <option value={100}>100 / page</option>
              <option value={250}>250 / page</option>
            </select>
          </div>
        )}
      </div>

      {/* Main Content Body */}
      {subTab === 'grid' && (
        <>
          <div className="flex-1 overflow-auto bg-white dark:bg-slate-950 relative">
            {error && (
              <div className="m-6 p-4 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <table className="w-full border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="w-14 px-3 py-2.5 text-[11px] font-mono text-slate-400 dark:text-slate-500 text-right border-r border-slate-200 dark:border-slate-800 select-none">
                    #
                  </th>
                  {dataset.columns.map((col) => {
                    const numeric = isNumericType(col.type);
                    const sorted = sortCol === col.name;
                    return (
                      <th
                        key={col.name}
                        className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 last:border-r-0 min-w-[130px] max-w-[280px]"
                      >
                        <button
                          type="button"
                          onClick={() => handleSort(col.name)}
                          className={`w-full flex items-center justify-between gap-2 text-left group ${
                            numeric ? 'flex-row-reverse' : ''
                          }`}
                        >
                          <div className={`min-w-0 ${numeric ? 'text-right' : 'text-left'}`}>
                            <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {col.name}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 dark:text-slate-500 truncate">
                              {col.type}
                            </div>
                          </div>
                          <span className="text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200 shrink-0">
                            {sorted ? (
                              sortDir === 'ASC' ? (
                                <ArrowUp className="w-3.5 h-3.5 text-blue-600" />
                              ) : (
                                <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                              )
                            ) : (
                              <ArrowUpDown className="w-3 h-3 opacity-50" />
                            )}
                          </span>
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {loading
                  ? Array.from({ length: 12 }).map((_, idx) => (
                      <tr key={idx} className="h-9">
                        <td className="px-3 py-2 border-r border-slate-100 dark:border-slate-800/60">
                          <div className="h-3 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
                        </td>
                        {dataset.columns.map((col) => (
                          <td key={col.name} className="px-3 py-2">
                            <div className="h-3 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
                          </td>
                        ))}
                      </tr>
                    ))
                  : rows.length === 0
                    ? (
                      <tr>
                        <td
                          colSpan={dataset.columns.length + 1}
                          className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400"
                        >
                          No matching rows found.
                        </td>
                      </tr>
                    )
                    : rows.map((row, rIdx) => {
                        const absoluteIndex = (page - 1) * pageSize + rIdx + 1;
                        return (
                          <tr
                            key={rIdx}
                            className="h-9 hover:bg-slate-50 dark:hover:bg-slate-900/70 transition-colors"
                          >
                            <td className="px-3 py-1.5 text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 text-right border-r border-slate-100 dark:border-slate-800/70 select-none">
                              {absoluteIndex}
                            </td>
                            {dataset.columns.map((col) => {
                              const val = row[col.name];
                              const numeric = isNumericType(col.type);
                              const isNull = val === null || val === undefined;
                              return (
                                <td
                                  key={col.name}
                                  className={`px-3 py-1.5 border-r border-slate-100 dark:border-slate-800/60 last:border-r-0 truncate max-w-[280px] ${
                                    numeric
                                      ? 'text-right font-mono tabular-nums text-slate-800 dark:text-slate-200'
                                      : 'text-left text-slate-700 dark:text-slate-300'
                                  }`}
                                  title={isNull ? 'NULL' : String(val)}
                                >
                                  {isNull ? (
                                    <span className="text-slate-400 dark:text-slate-600 italic font-mono text-[11px]">
                                      null
                                    </span>
                                  ) : (
                                    String(val)
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="px-6 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4 text-xs text-slate-600 dark:text-slate-400 shrink-0">
            <div className="font-mono tabular-nums">
              Showing{' '}
              {totalFiltered === 0
                ? 0
                : `${((page - 1) * pageSize + 1).toLocaleString()}–${Math.min(page * pageSize, totalFiltered).toLocaleString()}`}{' '}
              of {totalFiltered.toLocaleString()} rows
              {debouncedSearch ? ` (filtered from ${dataset.rowCount.toLocaleString()})` : ''}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>
              <span className="font-mono tabular-nums px-2">
                Page {page} / {totalPages.toLocaleString()}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </>
      )}

      {subTab === 'stats' && (
        <div className="flex-1 overflow-auto p-6 bg-white dark:bg-slate-950">
          <div className="max-w-6xl">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-1">
              Column Distribution Summary
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              Computed across all {dataset.rowCount.toLocaleString()} rows via DuckDB SUMMARIZE.
            </p>
            {statsLoading ? (
              <div className="text-xs text-slate-500 py-8">Computing column statistics...</div>
            ) : (
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold">Column</th>
                      <th className="px-3 py-2.5 font-semibold">Type</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Unique</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Min</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Max</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Avg</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Median (Q50)</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Null %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                    {stats.map((s) => (
                      <tr key={s.column_name} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                        <td className="px-3 py-2 font-semibold text-slate-900 dark:text-slate-100">
                          {s.column_name}
                        </td>
                        <td className="px-3 py-2 text-slate-500 dark:text-slate-400">
                          {s.column_type}
                        </td>
                        <td className="px-3 py-2 text-right">{s.approx_unique}</td>
                        <td className="px-3 py-2 text-right max-w-[160px] truncate">{s.min}</td>
                        <td className="px-3 py-2 text-right max-w-[160px] truncate">{s.max}</td>
                        <td className="px-3 py-2 text-right">{s.avg}</td>
                        <td className="px-3 py-2 text-right">{s.q50}</td>
                        <td className="px-3 py-2 text-right">{s.null_percentage}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'metadata' && (
        <div className="flex-1 overflow-auto p-6 bg-white dark:bg-slate-950">
          {!dataset.parquetMeta ? (
            <div className="max-w-xl py-8 text-sm text-slate-500 dark:text-slate-400">
              <Database className="w-8 h-8 mb-2 text-slate-400" />
              This table was loaded from CSV/JSON or an external database. Export it via{' '}
              <strong className="text-slate-700 dark:text-slate-200">Export .parquet</strong> to
              generate a ZSTD-compressed Apache Parquet binary file.
            </div>
          ) : (
            <div className="max-w-6xl space-y-6">
              {/* Top File Footer Metadata Summary */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-slate-50/70 dark:bg-slate-900/40">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Format Version</div>
                  <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                    Parquet v{dataset.parquetMeta.version}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Row Groups</div>
                  <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                    {dataset.parquetMeta.rowGroupCount}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Compressed Size</div>
                  <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                    {formatBytes(dataset.parquetMeta.totalCompressedBytes)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Compression Ratio</div>
                  <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                    {dataset.parquetMeta.compressionRatio}x
                  </div>
                </div>
              </div>

              <div className="text-xs text-slate-600 dark:text-slate-400 font-mono">
                Created By: <span className="text-slate-900 dark:text-slate-200">{dataset.parquetMeta.createdBy}</span>
              </div>

              {/* Row Groups */}
              {dataset.parquetMeta.rowGroups.map((rg) => (
                <div
                  key={rg.index}
                  className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden"
                >
                  <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      Row Group #{rg.index}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {rg.numRows.toLocaleString()} rows · {formatBytes(rg.compressedSize)} compressed · Codecs: {rg.codecs.join(', ')}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-950">
                        <tr>
                          <th className="px-3 py-2 font-medium">Column Chunk</th>
                          <th className="px-3 py-2 font-medium">Physical Type</th>
                          <th className="px-3 py-2 font-medium">Codec</th>
                          <th className="px-3 py-2 font-medium text-right">Compressed</th>
                          <th className="px-3 py-2 font-medium text-right">Uncompressed</th>
                          <th className="px-3 py-2 font-medium text-right">Min Statistic</th>
                          <th className="px-3 py-2 font-medium text-right">Max Statistic</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                        {rg.columns.map((c) => (
                          <tr key={c.name} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                            <td className="px-3 py-1.5 font-medium text-slate-900 dark:text-slate-100">
                              {c.name}
                            </td>
                            <td className="px-3 py-1.5 text-slate-500 dark:text-slate-400">{c.type}</td>
                            <td className="px-3 py-1.5 text-slate-700 dark:text-slate-300">{c.codec}</td>
                            <td className="px-3 py-1.5 text-right">{formatBytes(c.compressedSize)}</td>
                            <td className="px-3 py-1.5 text-right">{formatBytes(c.uncompressedSize)}</td>
                            <td className="px-3 py-1.5 text-right text-slate-600 dark:text-slate-400 max-w-[160px] truncate">
                              {c.min ?? '—'}
                            </td>
                            <td className="px-3 py-1.5 text-right text-slate-600 dark:text-slate-400 max-w-[160px] truncate">
                              {c.max ?? '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
