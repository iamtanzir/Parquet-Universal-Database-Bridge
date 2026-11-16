import React, { useRef, useState } from 'react';
import { Globe, Upload, X } from 'lucide-react';

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
  onUploadFile: (file: File) => Promise<void>;
  onLoadUrl: (url: string) => Promise<void>;
}

const SAMPLE_REMOTE_URLS = [
  {
    label: 'NYC Yellow Taxi Jan 2024 (.parquet)',
    url: 'https://d37ci6vzurychx.cloudfront.net/trip-data/yellow_tripdata_2024-01.parquet',
  },
  {
    label: 'DuckDB Releases Feed (.json)',
    url: 'https://api.github.com/repos/duckdb/duckdb/releases?per_page=30',
  },
];

export const ImportModal: React.FC<ImportModalProps> = ({
  open,
  onClose,
  onUploadFile,
  onLoadUrl,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [urlInput, setUrlInput] = useState('');
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        await onUploadFile(file);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse file');
    } finally {
      setBusy(false);
    }
  };

  const handleFetchUrl = async (targetUrl?: string) => {
    const finalUrl = (targetUrl ?? urlInput).trim();
    if (!finalUrl) return;
    setBusy(true);
    setError(null);
    try {
      await onLoadUrl(finalUrl);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load remote URL');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Open Parquet or Dataset File"
    >
      <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Load Parquet, CSV, JSON, or Remote Dataset URL
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Drag and drop zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              handleFiles(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors ${
              dragging
                ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/30'
                : 'border-slate-300 dark:border-slate-700 hover:border-blue-500 bg-slate-50/70 dark:bg-slate-950/60'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".parquet,.pq,.csv,.tsv,.json,.ndjson,.xlsx,.xls,.ods,.sqlite,.sqlite3,.db"
              onChange={(e) => handleFiles(e.target.files)}
              className="hidden"
            />
            <Upload className="w-8 h-8 text-blue-600 mx-auto mb-2.5" />
            <div className="text-sm font-semibold text-slate-900 dark:text-white">
              {busy
                ? 'Converting & saving into Apache Parquet Vault...'
                : 'Drop .parquet, Excel (.xlsx), SQLite (.db), .csv, or .json files'}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              All formats are converted automatically into ZSTD Apache Parquet (.parquet) and persisted in your Vault.
            </p>
          </div>

          {/* Remote URL Fetcher */}
          <div className="space-y-3">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-blue-600" />
              <span>Or stream directly from any public URL (HuggingFace, GitHub, S3, Open Data)</span>
            </label>
            <div className="flex gap-2">
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://example.com/dataset.parquet"
                className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
              <button
                type="button"
                disabled={busy || !urlInput.trim()}
                onClick={() => handleFetchUrl()}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50"
              >
                Fetch
              </button>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              {SAMPLE_REMOTE_URLS.map((s) => (
                <button
                  key={s.url}
                  type="button"
                  disabled={busy}
                  onClick={() => handleFetchUrl(s.url)}
                  className="px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded transition-colors"
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
