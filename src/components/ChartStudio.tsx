import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, Image as ImageIcon } from 'lucide-react';
import {
  AggregationFn,
  ChartConfig,
  ChartKind,
  DatasetEntry,
  LanguageCode,
  QueryResult,
} from '../types/parquet';
import { runSqlQuery } from '../services/duckdbService';
import { TRANSLATIONS } from '../i18n/translations';

interface ChartStudioProps {
  datasets: DatasetEntry[];
  activeDataset: DatasetEntry | null;
  lastSqlResult: QueryResult | null;
  initialSourceMode?: 'dataset' | 'sql';
  lang: LanguageCode;
}

const PALETTES: Record<ChartConfig['palette'], string[]> = {
  cobalt: ['#2563EB', '#0EA5E9', '#6366F1', '#14B8A6', '#F59E0B', '#EC4899'],
  emerald: ['#059669', '#10B981', '#0D9488', '#3B82F6', '#84CC16', '#F97316'],
  slate: ['#0F172A', '#334155', '#475569', '#64748B', '#2563EB', '#0284C7'],
  vivid: ['#E11D48', '#2563EB', '#D97706', '#16A34A', '#9333EA', '#0891B2'],
};

export const ChartStudio: React.FC<ChartStudioProps> = ({
  datasets,
  activeDataset,
  lastSqlResult,
  initialSourceMode = 'dataset',
  lang,
}) => {
  const t = TRANSLATIONS[lang];
  const chartContainerRef = useRef<HTMLDivElement>(null);

  const [sourceMode, setSourceMode] = useState<'dataset' | 'sql'>(initialSourceMode);
  const [selectedTable, setSelectedTable] = useState<string>(activeDataset?.tableName || '');
  const [sourceRows, setSourceRows] = useState<Record<string, unknown>[]>([]);
  const [sourceCols, setSourceCols] = useState<string[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [title, setTitle] = useState('Custom Dataset Visualization');
  const [chartKind, setChartKind] = useState<ChartKind>('bar');
  const [xField, setXField] = useState('');
  const [yFields, setYFields] = useState<string[]>([]);
  const [aggregation, setAggregation] = useState<AggregationFn>('sum');
  const [sortBy, setSortBy] = useState<ChartConfig['sortBy']>('y-desc');
  const [limit, setLimit] = useState<number>(20);
  const [palette, setPalette] = useState<ChartConfig['palette']>('cobalt');
  const [showGrid, setShowGrid] = useState(true);
  const [showLegend, setShowLegend] = useState(true);
  const [histogramBins, setHistogramBins] = useState(12);

  useEffect(() => {
    setSourceMode(initialSourceMode);
  }, [initialSourceMode]);

  useEffect(() => {
    if (activeDataset) {
      setSelectedTable(activeDataset.tableName);
    } else if (datasets.length > 0 && !datasets.some((d) => d.tableName === selectedTable)) {
      setSelectedTable(datasets[0].tableName);
    } else if (datasets.length === 0) {
      setSelectedTable('');
    }
  }, [activeDataset?.id, activeDataset?.tableName, datasets]);

  useEffect(() => {
    if (sourceMode === 'sql' && lastSqlResult) {
      setLoadError(null);
      setSourceCols(lastSqlResult.columns);
      setSourceRows(lastSqlResult.rows);
      return;
    }

    const tableToLoad = selectedTable || activeDataset?.tableName;
    if (!tableToLoad) {
      setSourceCols([]);
      setSourceRows([]);
      return;
    }

    let cancelled = false;
    setLoadingData(true);
    setLoadError(null);
    runSqlQuery(`SELECT * FROM "${tableToLoad.replace(/"/g, '""')}" LIMIT 10000`)
      .then((res) => {
        if (!cancelled) {
          setSourceCols(res.columns);
          setSourceRows(res.rows);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSourceCols([]);
          setSourceRows([]);
          setLoadError(err instanceof Error ? err.message : 'Failed to load table data for chart');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingData(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sourceMode, selectedTable, activeDataset?.tableName, lastSqlResult]);

  // Auto-select sensible X and Y columns when sourceCols change
  useEffect(() => {
    if (sourceCols.length === 0 || sourceRows.length === 0) return;
    const sample = sourceRows[0] || {};
    const numericCols = sourceCols.filter((c) => typeof sample[c] === 'number');
    const categoryCols = sourceCols.filter((c) => typeof sample[c] !== 'number');

    if (!xField || !sourceCols.includes(xField)) {
      setXField(categoryCols[0] || sourceCols[0]);
    }
    if (yFields.length === 0 || !yFields.every((y) => sourceCols.includes(y))) {
      setYFields(numericCols.length > 0 ? [numericCols[0]] : [sourceCols[Math.min(1, sourceCols.length - 1)]]);
    }
  }, [sourceCols, sourceRows]);

  const colors = PALETTES[palette];

  const chartData = useMemo(() => {
    if (!xField || sourceRows.length === 0) return [];

    if (chartKind === 'histogram') {
      const targetNumCol = yFields[0] || xField;
      const nums = sourceRows
        .map((r) => Number(r[targetNumCol]))
        .filter((n) => Number.isFinite(n));
      if (nums.length === 0) return [];
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      const step = max === min ? 1 : (max - min) / histogramBins;
      const buckets = Array.from({ length: histogramBins }, (_, i) => ({
        bin: `${(min + i * step).toFixed(1)}–${(min + (i + 1) * step).toFixed(1)}`,
        count: 0,
      }));
      nums.forEach((v) => {
        const idx =
          max === min
            ? 0
            : Math.min(histogramBins - 1, Math.floor((v - min) / step));
        buckets[idx].count += 1;
      });
      return buckets;
    }

    if (chartKind === 'scatter') {
      const yCol = yFields[0];
      return sourceRows
        .slice(0, Math.min(limit * 25, 1000))
        .map((r) => ({
          x: Number(r[xField]) || 0,
          y: Number(r[yCol]) || 0,
          label: String(r[xField] ?? ''),
        }));
    }

    if (aggregation === 'none') {
      return sourceRows.slice(0, limit).map((r) => {
        const item: Record<string, unknown> = { [xField]: String(r[xField] ?? 'null') };
        yFields.forEach((yf) => {
          item[yf] = Number(r[yf]) || 0;
        });
        return item;
      });
    }

    const grouped = new Map<string, { nums: Record<string, number[]>; counts: Record<string, number> }>();
    for (const row of sourceRows) {
      const key = String(row[xField] ?? 'null');
      if (!grouped.has(key)) {
        const nums: Record<string, number[]> = {};
        const counts: Record<string, number> = {};
        yFields.forEach((y) => {
          nums[y] = [];
          counts[y] = 0;
        });
        grouped.set(key, { nums, counts });
      }
      const bucket = grouped.get(key)!;
      yFields.forEach((y) => {
        const rawVal = row[y];
        if (rawVal !== null && rawVal !== undefined && rawVal !== '') {
          bucket.counts[y] += 1;
          const numVal = Number(rawVal);
          if (Number.isFinite(numVal)) {
            bucket.nums[y].push(numVal);
          }
        }
      });
    }

    const aggregated = Array.from(grouped.entries()).map(([xVal, bucket]) => {
      const entry: Record<string, unknown> = { [xField]: xVal };
      yFields.forEach((y) => {
        const arr = bucket.nums[y];
        if (aggregation === 'count') entry[y] = bucket.counts[y];
        else if (arr.length === 0) entry[y] = 0;
        else if (aggregation === 'sum') entry[y] = Number(arr.reduce((a, b) => a + b, 0).toFixed(2));
        else if (aggregation === 'avg')
          entry[y] = Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2));
        else if (aggregation === 'min') entry[y] = Math.min(...arr);
        else if (aggregation === 'max') entry[y] = Math.max(...arr);
      });
      return entry;
    });

    const primaryY = yFields[0];
    aggregated.sort((a, b) => {
      if (sortBy === 'x-asc') return String(a[xField]).localeCompare(String(b[xField]));
      if (sortBy === 'x-desc') return String(b[xField]).localeCompare(String(a[xField]));
      if (sortBy === 'y-asc') return Number(a[primaryY] || 0) - Number(b[primaryY] || 0);
      return Number(b[primaryY] || 0) - Number(a[primaryY] || 0);
    });

    return aggregated.slice(0, limit);
  }, [sourceRows, chartKind, xField, yFields, aggregation, sortBy, limit, histogramBins]);

  const toggleYField = (col: string) => {
    setYFields((prev) => {
      if (prev.includes(col)) {
        return prev.length > 1 ? prev.filter((c) => c !== col) : prev;
      }
      return [...prev, col].slice(0, 4);
    });
  };

  const downloadSvgChart = () => {
    const svg = chartContainerRef.current?.querySelector('svg');
    if (!svg) return;
    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svg);
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'chart').toLowerCase().replace(/[^a-z0-9]+/g, '_')}.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const downloadPngChart = () => {
    const svg = chartContainerRef.current?.querySelector('svg');
    if (!svg) return;
    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svg);
    const rect = svg.getBoundingClientRect();
    const canvas = document.createElement('canvas');
    const scale = 2;
    canvas.width = Math.max(800, (rect.width || 800) * scale);
    canvas.height = Math.max(480, (rect.height || 480) * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = new window.Image();
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    img.onload = () => {
      ctx.fillStyle = document.documentElement.classList.contains('dark') ? '#0f172a' : '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob((pngBlob) => {
        if (!pngBlob) return;
        const pngUrl = URL.createObjectURL(pngBlob);
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = `${(title || 'chart').toLowerCase().replace(/[^a-z0-9]+/g, '_')}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(pngUrl), 1000);
      }, 'image/png');
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden bg-slate-50 dark:bg-slate-950">
      {/* Left Configuration Panel */}
      <div className="w-full lg:w-80 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 overflow-y-auto shrink-0 space-y-5">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
            {t.generateChart}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Configure dimensions, aggregations, and export publication-grade SVG/PNG charts.
          </p>
        </div>

        {/* Data Source */}
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Data Source
          </label>
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setSourceMode('dataset')}
              className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                sourceMode === 'dataset'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Parquet Table
            </button>
            <button
              type="button"
              disabled={!lastSqlResult}
              onClick={() => setSourceMode('sql')}
              className={`py-1.5 text-xs font-medium rounded-md transition-colors disabled:opacity-40 ${
                sourceMode === 'sql'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              SQL Result
            </button>
          </div>

          {sourceMode === 'dataset' && (
            <select
              value={selectedTable}
              onChange={(e) => setSelectedTable(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              {datasets.map((d) => (
                <option key={d.id} value={d.tableName}>
                  {d.tableName} ({d.rowCount.toLocaleString()} rows)
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Chart Title */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
            Chart Title
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
          />
        </div>

        {/* Chart Type */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
            Chart Type
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                ['bar', 'Bar Chart'],
                ['stacked-bar', 'Stacked Bar'],
                ['line', 'Line Chart'],
                ['area', 'Area Chart'],
                ['pie', 'Pie / Donut'],
                ['scatter', 'Scatter Plot'],
                ['histogram', 'Histogram'],
              ] as [ChartKind, string][]
            ).map(([kind, label]) => (
              <button
                key={kind}
                type="button"
                onClick={() => setChartKind(kind)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border text-left transition-colors ${
                  chartKind === kind
                    ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* X Axis */}
        {chartKind !== 'histogram' && (
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              X-Axis / Category Field
            </label>
            <select
              value={xField}
              onChange={(e) => setXField(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              {sourceCols.map((col) => (
                <option key={col} value={col}>
                  {col}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Y Axis Multi-Select */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
            {chartKind === 'histogram' ? 'Distribution Field' : 'Y-Axis / Metric Series (up to 4)'}
          </label>
          <div className="max-h-36 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg p-2 space-y-1 bg-slate-50 dark:bg-slate-950">
            {sourceCols.map((col) => {
              const checked = yFields.includes(col);
              return (
                <label
                  key={col}
                  className="flex items-center gap-2 px-1.5 py-1 text-xs font-mono text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                >
                  <input
                    type={chartKind === 'histogram' || chartKind === 'pie' || chartKind === 'scatter' ? 'radio' : 'checkbox'}
                    name="y-metric"
                    checked={checked}
                    onChange={() => {
                      if (chartKind === 'histogram' || chartKind === 'pie' || chartKind === 'scatter') {
                        setYFields([col]);
                      } else {
                        toggleYField(col);
                      }
                    }}
                    className="accent-blue-600"
                  />
                  <span className="truncate">{col}</span>
                </label>
              );
            })}
          </div>
        </div>

        {/* Aggregation, Sort, Limit */}
        {chartKind !== 'histogram' && chartKind !== 'scatter' && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Aggregation
              </label>
              <select
                value={aggregation}
                onChange={(e) => setAggregation(e.target.value as AggregationFn)}
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="sum">SUM</option>
                <option value="avg">AVG</option>
                <option value="count">COUNT</option>
                <option value="min">MIN</option>
                <option value="max">MAX</option>
                <option value="none">None (Raw)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Sort Order
              </label>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as ChartConfig['sortBy'])}
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="y-desc">Value Desc</option>
                <option value="y-asc">Value Asc</option>
                <option value="x-asc">Label A-Z</option>
                <option value="x-desc">Label Z-A</option>
              </select>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {chartKind === 'histogram' ? 'Bins' : 'Max Categories'}
            </label>
            <input
              type="number"
              min={3}
              max={100}
              value={chartKind === 'histogram' ? histogramBins : limit}
              onChange={(e) =>
                chartKind === 'histogram'
                  ? setHistogramBins(Math.max(3, Math.min(40, Number(e.target.value) || 10)))
                  : setLimit(Math.max(3, Math.min(200, Number(e.target.value) || 20)))
              }
              className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Palette
            </label>
            <select
              value={palette}
              onChange={(e) => setPalette(e.target.value as ChartConfig['palette'])}
              className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              <option value="cobalt">Cobalt</option>
              <option value="emerald">Emerald</option>
              <option value="slate">Editorial Slate</option>
              <option value="vivid">Vivid Multi</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-4 pt-1">
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={showGrid}
              onChange={(e) => setShowGrid(e.target.checked)}
              className="accent-blue-600"
            />
            <span>Gridlines</span>
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={showLegend}
              onChange={(e) => setShowLegend(e.target.checked)}
              className="accent-blue-600"
            />
            <span>Legend</span>
          </label>
        </div>
      </div>

      {/* Main Chart Viewport */}
      <div className="flex-1 flex flex-col p-6 overflow-auto">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex-1 flex flex-col min-h-[460px]">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">{title}</h3>
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                {chartData.length} plotted points · {aggregation.toUpperCase()} ({yFields.join(', ')})
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={downloadSvgChart}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t.downloadSvg}</span>
              </button>
              <button
                type="button"
                onClick={downloadPngChart}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>{t.downloadPng}</span>
              </button>
            </div>
          </div>

          <div ref={chartContainerRef} className="flex-1 min-h-[380px] w-full">
            {loadingData ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Preparing chart series...
              </div>
            ) : loadError ? (
              <div className="h-full flex items-center justify-center text-xs text-red-600 dark:text-red-400">
                {loadError}
              </div>
            ) : chartData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Select a dataset and numeric column to generate a chart.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                {chartKind === 'bar' || chartKind === 'stacked-bar' ? (
                  <BarChart data={chartData} margin={{ top: 10, right: 20, left: 10, bottom: 28 }}>
                    {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} />}
                    <XAxis dataKey={xField} tick={{ fontSize: 11 }} angle={-18} textAnchor="end" height={50} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '8px',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                    />
                    {showLegend && <Legend />}
                    {yFields.map((yf, idx) => (
                      <Bar
                        key={yf}
                        dataKey={yf}
                        stackId={chartKind === 'stacked-bar' ? 'stack' : undefined}
                        fill={colors[idx % colors.length]}
                        radius={chartKind === 'stacked-bar' ? [0, 0, 0, 0] : [4, 4, 0, 0]}
                      />
                    ))}
                  </BarChart>
                ) : chartKind === 'line' ? (
                  <LineChart data={chartData} margin={{ top: 10, right: 20, left: 10, bottom: 28 }}>
                    {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} />}
                    <XAxis dataKey={xField} tick={{ fontSize: 11 }} angle={-18} textAnchor="end" height={50} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '8px',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                    />
                    {showLegend && <Legend />}
                    {yFields.map((yf, idx) => (
                      <Line
                        key={yf}
                        type="monotone"
                        dataKey={yf}
                        stroke={colors[idx % colors.length]}
                        strokeWidth={2}
                        dot={{ r: 3 }}
                      />
                    ))}
                  </LineChart>
                ) : chartKind === 'area' ? (
                  <AreaChart data={chartData} margin={{ top: 10, right: 20, left: 10, bottom: 28 }}>
                    {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} />}
                    <XAxis dataKey={xField} tick={{ fontSize: 11 }} angle={-18} textAnchor="end" height={50} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '8px',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                    />
                    {showLegend && <Legend />}
                    {yFields.map((yf, idx) => (
                      <Area
                        key={yf}
                        type="monotone"
                        dataKey={yf}
                        stroke={colors[idx % colors.length]}
                        fill={colors[idx % colors.length]}
                        fillOpacity={0.22}
                        strokeWidth={2}
                      />
                    ))}
                  </AreaChart>
                ) : chartKind === 'histogram' ? (
                  <BarChart data={chartData} margin={{ top: 10, right: 20, left: 10, bottom: 28 }}>
                    {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} />}
                    <XAxis dataKey="bin" tick={{ fontSize: 11 }} angle={-18} textAnchor="end" height={50} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '8px',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="count" fill={colors[0]} radius={[4, 4, 0, 0]} />
                  </BarChart>
                ) : chartKind === 'scatter' ? (
                  <ScatterChart margin={{ top: 10, right: 20, left: 10, bottom: 20 }}>
                    {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} />}
                    <XAxis type="number" dataKey="x" name={xField} tick={{ fontSize: 11 }} />
                    <YAxis type="number" dataKey="y" name={yFields[0]} tick={{ fontSize: 11 }} />
                    <Tooltip cursor={{ strokeDasharray: '3 3' }} />
                    <Scatter name={`${xField} vs ${yFields[0]}`} data={chartData} fill={colors[0]} />
                  </ScatterChart>
                ) : (
                  <PieChart>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '8px',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                    />
                    {showLegend && <Legend />}
                    <Pie
                      data={chartData}
                      dataKey={yFields[0]}
                      nameKey={xField}
                      cx="50%"
                      cy="50%"
                      innerRadius="42%"
                      outerRadius="78%"
                      paddingAngle={2}
                    >
                      {chartData.map((_entry, idx) => (
                        <Cell key={idx} fill={colors[idx % colors.length]} />
                      ))}
                    </Pie>
                  </PieChart>
                )}
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
