import React, { useCallback, useEffect, useRef, useState } from 'react';
import { TopBar } from './components/TopBar';
import { SideNav } from './components/SideNav';
import { Sidebar } from './components/Sidebar';
import { DataGridView } from './components/DataGridView';
import { SqlWorkbench } from './components/SqlWorkbench';
import { ChartStudio } from './components/ChartStudio';
import { DbBridgeView } from './components/DbBridgeView';
import { FreeCloudHubView } from './components/FreeCloudHubView';
import { ImportModal } from './components/ImportModal';
import {
  DatasetEntry,
  DbConnectionProfile,
  DbEngineType,
  LanguageCode,
  QueryResult,
  SyncJob,
  WorkspaceTab,
} from './types/parquet';
import {
  dropTable,
  exportQueryToParquetBytes,
  registerCsvBytes,
  registerJsonRowsAsTable,
  registerParquetBytes,
  runSqlQuery,
} from './services/duckdbService';
import { inspectParquetBuffer } from './services/parquetInspector';
import { loadInitialSampleParquetDataset } from './data/sampleDatasets';
import {
  deleteVaultParquetFile,
  fetchVaultParquetBytes,
  listVaultParquetFiles,
  saveParquetToVault,
} from './services/vaultService';
import {
  parseExcelWorkbookTables,
  parseSqliteDatabaseTables,
} from './services/universalFileParser';

const STORAGE_CONNECTIONS_KEY = 'parquetflow_saved_connections_v1';

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem('parquetflow_theme');
    return saved === 'dark';
  });
  const [lang, setLang] = useState<LanguageCode>('en');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('explorer');
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [datasets, setDatasets] = useState<DatasetEntry[]>([]);
  const [activeDatasetId, setActiveDatasetId] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);
  const [importModalOpen, setImportModalOpen] = useState(false);

  const [sqlText, setSqlText] = useState('');
  const [lastSqlResult, setLastSqlResult] = useState<QueryResult | null>(null);
  const [chartSourceMode, setChartSourceMode] = useState<'dataset' | 'sql'>('dataset');

  const [connections, setConnections] = useState<DbConnectionProfile[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_CONNECTIONS_KEY);
      return raw ? (JSON.parse(raw) as DbConnectionProfile[]) : [];
    } catch {
      return [];
    }
  });
  const [prefillProvider, setPrefillProvider] = useState<{
    name: string;
    engine: DbEngineType;
    template: string;
  } | null>(null);
  const [stagedExport, setStagedExport] = useState<{
    tableName: string;
    columns: string[];
    rows: Record<string, unknown>[];
  } | null>(null);

  const [syncJobs, setSyncJobs] = useState<SyncJob[]>([]);
  const syncTimersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('parquetflow_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('parquetflow_theme', 'light');
    }
  }, [darkMode]);

  useEffect(() => {
    localStorage.setItem(STORAGE_CONNECTIONS_KEY, JSON.stringify(connections));
  }, [connections]);

  useEffect(() => {
    return () => {
      Object.values(syncTimersRef.current).forEach((t) => window.clearInterval(t));
    };
  }, []);

  // Load persisted .parquet files from server Apache Parquet Vault on boot
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const vaultFiles = await listVaultParquetFiles();
        if (vaultFiles.length > 0) {
          const loaded: DatasetEntry[] = [];
          for (const vf of vaultFiles) {
            try {
              const bytes = await fetchVaultParquetBytes(vf.fileName);
              const ab = bytes.buffer.slice(
                bytes.byteOffset,
                bytes.byteOffset + bytes.byteLength
              ) as ArrayBuffer;
              const [reg, parquetMeta] = await Promise.all([
                registerParquetBytes(vf.fileName, bytes, vf.tableName),
                inspectParquetBuffer(ab).catch(() => null),
              ]);
              loaded.push({
                id: `${reg.tableName}_${vf.updatedAt}`,
                tableName: reg.tableName,
                displayName: vf.fileName,
                sourceType: 'parquet',
                sourceLabel: 'Parquet Vault (.parquet)',
                fileSizeBytes: bytes.byteLength,
                rowCount: reg.rowCount,
                columns: reg.columns,
                parquetMeta,
                loadedAt: vf.updatedAt,
              });
            } catch {
              // Skip unreadable file
            }
          }
          if (mounted && loaded.length > 0) {
            setDatasets(loaded);
            setActiveDatasetId(loaded[0].id);
            setSqlText(`SELECT *\nFROM "${loaded[0].tableName}"\nLIMIT 100;`);
            return;
          }
        }

        // First run: populate vault with sample ZSTD Parquet dataset
        const entry = await loadInitialSampleParquetDataset('ecommerce');
        if (!mounted) return;
        setDatasets([entry]);
        setActiveDatasetId(entry.id);
        setSqlText(
          `SELECT\n  region,\n  category,\n  COUNT(*) AS orders,\n  ROUND(SUM(revenue), 2) AS total_revenue,\n  ROUND(SUM(profit), 2) AS total_profit\nFROM "${entry.tableName}"\nGROUP BY region, category\nORDER BY total_revenue DESC;`
        );
      } finally {
        if (mounted) setBooting(false);
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  const activeDataset = datasets.find((d) => d.id === activeDatasetId) || null;

  const upsertDataset = useCallback((entry: DatasetEntry) => {
    setDatasets((prev) => {
      const existingIdx = prev.findIndex((d) => d.tableName === entry.tableName);
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = entry;
        return copy;
      }
      return [entry, ...prev];
    });
    setActiveDatasetId(entry.id);
  }, []);

  const handleLoadSample = async (kind: 'ecommerce' | 'climate') => {
    const entry = await loadInitialSampleParquetDataset(kind);
    upsertDataset(entry);
    setActiveTab('explorer');
  };

  const handleUploadFile = async (file: File) => {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    await ingestBinaryDataset(file.name, bytes, 'Local Upload');
  };

  const handleLoadRemoteUrl = async (url: string) => {
    const resp = await fetch(`/api/proxy-fetch?url=${encodeURIComponent(url)}`);
    if (!resp.ok) {
      const errData = await resp.json().catch(() => ({}));
      throw new Error(errData.error || `Failed to fetch URL (${resp.status})`);
    }
    const contentType = resp.headers.get('content-type') || '';
    const contentDisp = resp.headers.get('content-disposition') || '';
    const buffer = await resp.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const dispMatch = contentDisp.match(/filename\*?=(?:UTF-8'')?["']?([^"';\n]+)["']?/i);
    let urlName =
      (dispMatch ? decodeURIComponent(dispMatch[1]) : '') ||
      url.split('/').pop()?.split('?')[0] ||
      'remote_dataset';
    if (contentType.includes('json') && !urlName.toLowerCase().endsWith('.json')) {
      urlName = `${urlName}.json`;
    }
    await ingestBinaryDataset(urlName, bytes, 'Remote URL');
  };

  const ingestBinaryDataset = async (
    fileName: string,
    bytes: Uint8Array,
    sourceLabel: string
  ) => {
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    const lower = fileName.toLowerCase();
    const isParquetMagic =
      bytes.byteLength >= 4 &&
      bytes[0] === 0x50 &&
      bytes[1] === 0x41 &&
      bytes[2] === 0x52 &&
      bytes[3] === 0x31;
    const isSqliteMagic =
      bytes.byteLength >= 15 &&
      new TextDecoder().decode(bytes.slice(0, 15)) === 'SQLite format 3';

    if (isParquetMagic || lower.endsWith('.parquet') || lower.endsWith('.pq')) {
      const [reg, parquetMeta] = await Promise.all([
        registerParquetBytes(fileName, bytes),
        inspectParquetBuffer(buffer).catch(() => null),
      ]);
      await saveParquetToVault(`${reg.tableName}.parquet`, bytes).catch(() => null);
      upsertDataset({
        id: `${reg.tableName}_${Date.now()}`,
        tableName: reg.tableName,
        displayName: `${reg.tableName}.parquet`,
        sourceType: 'parquet',
        sourceLabel: `Parquet Vault (${sourceLabel})`,
        fileSizeBytes: bytes.byteLength,
        rowCount: reg.rowCount,
        columns: reg.columns,
        parquetMeta,
        loadedAt: new Date().toISOString(),
      });
      setActiveTab('explorer');
      return;
    }

    if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.ods')) {
      const batches = await parseExcelWorkbookTables(fileName, buffer);
      for (const batch of batches) {
        const reg = await registerJsonRowsAsTable(batch.tableName, batch.rows);
        await saveParquetToVault(`${reg.tableName}.parquet`, reg.parquetBytes).catch(() => null);
        const parquetMeta = await inspectParquetBuffer(
          reg.parquetBytes.buffer.slice(
            reg.parquetBytes.byteOffset,
            reg.parquetBytes.byteOffset + reg.parquetBytes.byteLength
          ) as ArrayBuffer
        ).catch(() => null);
        upsertDataset({
          id: `${reg.tableName}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          tableName: reg.tableName,
          displayName: `${reg.tableName}.parquet`,
          sourceType: 'csv',
          sourceLabel: `Parquet Vault (Excel ← ${sourceLabel})`,
          fileSizeBytes: reg.parquetBytes.byteLength,
          rowCount: reg.rowCount,
          columns: reg.columns,
          parquetMeta,
          loadedAt: new Date().toISOString(),
        });
      }
      setActiveTab('explorer');
      return;
    }

    if (
      isSqliteMagic ||
      lower.endsWith('.sqlite') ||
      lower.endsWith('.sqlite3') ||
      lower.endsWith('.db')
    ) {
      const batches = await parseSqliteDatabaseTables(fileName, buffer);
      for (const batch of batches) {
        const reg = await registerJsonRowsAsTable(batch.tableName, batch.rows);
        await saveParquetToVault(`${reg.tableName}.parquet`, reg.parquetBytes).catch(() => null);
        const parquetMeta = await inspectParquetBuffer(
          reg.parquetBytes.buffer.slice(
            reg.parquetBytes.byteOffset,
            reg.parquetBytes.byteOffset + reg.parquetBytes.byteLength
          ) as ArrayBuffer
        ).catch(() => null);
        upsertDataset({
          id: `${reg.tableName}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          tableName: reg.tableName,
          displayName: `${reg.tableName}.parquet`,
          sourceType: 'remote-db',
          sourceLabel: `Parquet Vault (SQLite ← ${sourceLabel})`,
          fileSizeBytes: reg.parquetBytes.byteLength,
          rowCount: reg.rowCount,
          columns: reg.columns,
          parquetMeta,
          loadedAt: new Date().toISOString(),
        });
      }
      setActiveTab('explorer');
      return;
    }

    if (lower.endsWith('.json') || lower.endsWith('.ndjson')) {
      const text = new TextDecoder().decode(bytes);
      let parsed: Record<string, unknown>[] = [];
      if (lower.endsWith('.ndjson')) {
        parsed = text
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l) => JSON.parse(l) as Record<string, unknown>);
      } else {
        const j = JSON.parse(text);
        parsed = Array.isArray(j)
          ? j
          : Array.isArray(j.rows)
            ? j.rows
            : Array.isArray(j.data)
              ? j.data
              : [j];
      }
      const reg = await registerJsonRowsAsTable(fileName, parsed);
      await saveParquetToVault(`${reg.tableName}.parquet`, reg.parquetBytes).catch(() => null);
      const parquetMeta = await inspectParquetBuffer(
        reg.parquetBytes.buffer.slice(
          reg.parquetBytes.byteOffset,
          reg.parquetBytes.byteOffset + reg.parquetBytes.byteLength
        ) as ArrayBuffer
      ).catch(() => null);
      upsertDataset({
        id: `${reg.tableName}_${Date.now()}`,
        tableName: reg.tableName,
        displayName: `${reg.tableName}.parquet`,
        sourceType: 'json',
        sourceLabel: `Parquet Vault (${sourceLabel})`,
        fileSizeBytes: reg.parquetBytes.byteLength,
        rowCount: reg.rowCount,
        columns: reg.columns,
        parquetMeta,
        loadedAt: new Date().toISOString(),
      });
      setActiveTab('explorer');
      return;
    }

    // Default CSV / TSV / Sheet export
    const reg = await registerCsvBytes(fileName, bytes);
    const pqBytes = await exportQueryToParquetBytes(`SELECT * FROM "${reg.tableName}"`);
    await saveParquetToVault(`${reg.tableName}.parquet`, pqBytes).catch(() => null);
    const parquetMeta = await inspectParquetBuffer(
      pqBytes.buffer.slice(
        pqBytes.byteOffset,
        pqBytes.byteOffset + pqBytes.byteLength
      ) as ArrayBuffer
    ).catch(() => null);
    upsertDataset({
      id: `${reg.tableName}_${Date.now()}`,
      tableName: reg.tableName,
      displayName: `${reg.tableName}.parquet`,
      sourceType: 'csv',
      sourceLabel: `Parquet Vault (${sourceLabel})`,
      fileSizeBytes: pqBytes.byteLength,
      rowCount: reg.rowCount,
      columns: reg.columns,
      parquetMeta,
      loadedAt: new Date().toISOString(),
    });
    setActiveTab('explorer');
  };

  const handleLoadAuthenticatedDriveUrl = async (
    url: string,
    authHeader?: string,
    suggestedName?: string
  ) => {
    const resp = await fetch('/api/drive-fetch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, authHeader }),
    });
    if (!resp.ok) {
      const errData = await resp.json().catch(() => ({}));
      throw new Error(errData.error || `Drive fetch failed (${resp.status})`);
    }
    const contentDisp = resp.headers.get('content-disposition') || '';
    const dispMatch = contentDisp.match(/filename\*?=(?:UTF-8'')?["']?([^"';\n]+)["']?/i);
    const buf = await resp.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const urlName =
      (dispMatch ? decodeURIComponent(dispMatch[1]) : '') ||
      url.split('/').pop()?.split('?')[0] ||
      suggestedName ||
      'cloud_drive_file';
    await ingestBinaryDataset(urlName, bytes, 'Cloud Drive');
  };

  const handleImportRowsToLocal = useCallback(
    async (
      tableName: string,
      rows: Record<string, unknown>[],
      sourceLabel: string,
      syncMeta?: { connectionId: string; remoteTable: string }
    ) => {
      const reg = await registerJsonRowsAsTable(tableName, rows);
      await saveParquetToVault(`${reg.tableName}.parquet`, reg.parquetBytes).catch(() => null);
      const parquetMeta = await inspectParquetBuffer(
        reg.parquetBytes.buffer.slice(
          reg.parquetBytes.byteOffset,
          reg.parquetBytes.byteOffset + reg.parquetBytes.byteLength
        ) as ArrayBuffer
      ).catch(() => null);
      upsertDataset({
        id: `${reg.tableName}_${Date.now()}`,
        tableName: reg.tableName,
        displayName: `${reg.tableName}.parquet`,
        sourceType: 'remote-db',
        sourceLabel: `Parquet Vault ← ${sourceLabel}`,
        fileSizeBytes: reg.parquetBytes.byteLength,
        rowCount: reg.rowCount,
        columns: reg.columns,
        parquetMeta,
        loadedAt: new Date().toISOString(),
        syncConnectionId: syncMeta?.connectionId,
        syncTableName: syncMeta?.remoteTable,
      });
    },
    [upsertDataset]
  );

  const handleSaveSqlResultToVault = async (tableName: string, sql: string) => {
    const pqBytes = await exportQueryToParquetBytes(sql);
    const saved = await saveParquetToVault(`${tableName}.parquet`, pqBytes);
    const finalTable = saved?.tableName || tableName;
    const finalFile = saved?.fileName || `${tableName}.parquet`;
    const ab = pqBytes.buffer.slice(
      pqBytes.byteOffset,
      pqBytes.byteOffset + pqBytes.byteLength
    ) as ArrayBuffer;
    const [reg, parquetMeta] = await Promise.all([
      registerParquetBytes(finalFile, pqBytes, finalTable),
      inspectParquetBuffer(ab).catch(() => null),
    ]);
    upsertDataset({
      id: `${reg.tableName}_${Date.now()}`,
      tableName: reg.tableName,
      displayName: finalFile,
      sourceType: 'sql-result',
      sourceLabel: 'Parquet Vault (Saved SQL)',
      fileSizeBytes: pqBytes.byteLength,
      rowCount: reg.rowCount,
      columns: reg.columns,
      parquetMeta,
      loadedAt: new Date().toISOString(),
    });
    setActiveTab('explorer');
  };

  const handleRefreshTableFromVault = async (tableName: string) => {
    const fileName = tableName.toLowerCase().endsWith('.parquet')
      ? tableName
      : `${tableName}.parquet`;
    const cleanTable = fileName.replace(/\.parquet$/i, '');
    const bytes = await fetchVaultParquetBytes(fileName);
    const ab = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    const [reg, parquetMeta] = await Promise.all([
      registerParquetBytes(fileName, bytes, cleanTable),
      inspectParquetBuffer(ab).catch(() => null),
    ]);
    upsertDataset({
      id: `${reg.tableName}_${Date.now()}`,
      tableName: reg.tableName,
      displayName: fileName,
      sourceType: 'parquet',
      sourceLabel: 'Parquet Vault (Webhook / API Ingest)',
      fileSizeBytes: bytes.byteLength,
      rowCount: reg.rowCount,
      columns: reg.columns,
      parquetMeta,
      loadedAt: new Date().toISOString(),
    });
    setActiveTab('explorer');
  };

  const handleStopSyncJob = (jobId: string) => {
    if (syncTimersRef.current[jobId]) {
      window.clearInterval(syncTimersRef.current[jobId]);
      delete syncTimersRef.current[jobId];
    }
    setSyncJobs((prev) => prev.filter((j) => j.id !== jobId));
  };

  const handleDeleteDataset = async (id: string) => {
    const target = datasets.find((d) => d.id === id);
    if (target) {
      const matchingJobs = syncJobs.filter((j) => j.localTable === target.tableName);
      matchingJobs.forEach((j) => handleStopSyncJob(j.id));
      await dropTable(target.tableName).catch(() => {});
      await deleteVaultParquetFile(`${target.tableName}.parquet`).catch(() => {});
      if (stagedExport?.tableName === target.tableName) {
        setStagedExport(null);
      }
    }
    setDatasets((prev) => {
      const next = prev.filter((d) => d.id !== id);
      if (activeDatasetId === id) {
        setActiveDatasetId(next[0]?.id || null);
      }
      return next;
    });
  };

  const handleToggleSyncJob = (
    connection: DbConnectionProfile,
    remoteTable: string,
    localTable: string,
    intervalSeconds: number
  ) => {
    const jobId = `sync_${connection.id}_${remoteTable}`;
    if (syncTimersRef.current[jobId]) {
      handleStopSyncJob(jobId);
      return;
    }

    const runSyncTick = async () => {
      try {
        const res = await fetch('/api/db/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            connection,
            tableName: remoteTable,
            limit: 5000,
          }),
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          await handleImportRowsToLocal(
            localTable,
            data.rows || [],
            `Live Sync: ${connection.name}`,
            { connectionId: connection.id, remoteTable }
          );
          setSyncJobs((prev) =>
            prev.map((j) =>
              j.id === jobId
                ? {
                    ...j,
                    lastSyncedAt: new Date().toISOString(),
                    lastRowCount: data.rowCount || 0,
                  }
                : j
            )
          );
        }
      } catch {
        // Keep interval alive for transient network errors
      }
    };

    const newJob: SyncJob = {
      id: jobId,
      connectionId: connection.id,
      connectionName: connection.name,
      remoteTable,
      localTable,
      intervalSeconds,
      lastSyncedAt: new Date().toISOString(),
      lastRowCount: 0,
      active: true,
    };

    setSyncJobs((prev) => [...prev.filter((j) => j.id !== jobId), newJob]);
    runSyncTick();
    syncTimersRef.current[jobId] = window.setInterval(runSyncTick, intervalSeconds * 1000);
  };

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <TopBar
        activeTab={activeTab}
        activeDataset={activeDataset}
        booting={booting}
        syncCount={syncJobs.length}
        onSelectHome={() => setActiveTab('explorer')}
        onOpenImportModal={() => setImportModalOpen(true)}
        onOpenMobileNav={() => setMobileNavOpen(true)}
        lang={lang}
        onToggleLang={() => setLang((prev) => (prev === 'en' ? 'bn' : 'en'))}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((prev) => !prev)}
      />

      {/* Main Split Workspace with Left Side Navigation */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <SideNav
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          collapsed={navCollapsed}
          onToggleCollapse={() => setNavCollapsed((prev) => !prev)}
          mobileOpen={mobileNavOpen}
          onCloseMobile={() => setMobileNavOpen(false)}
          datasetCount={datasets.length}
          syncCount={syncJobs.length}
          lang={lang}
        />

        {activeTab !== 'directory' && (
          <Sidebar
            datasets={datasets}
            activeDatasetId={activeDatasetId}
            onSelectDataset={(id) => {
              setActiveDatasetId(id);
              if (activeTab === 'bridge') setActiveTab('explorer');
            }}
            onDeleteDataset={handleDeleteDataset}
            onOpenImportModal={() => setImportModalOpen(true)}
            onInsertSqlSnippet={(snippet) => {
              setSqlText(snippet);
              setActiveTab('sql');
            }}
            onLoadSample={handleLoadSample}
            lang={lang}
          />
        )}

        {activeTab === 'explorer' && (
          <DataGridView
            dataset={activeDataset}
            lang={lang}
            onVisualizeDataset={() => {
              setChartSourceMode('dataset');
              setActiveTab('charts');
            }}
            onPushToDb={(tableName, columns, rows) => {
              setStagedExport({ tableName, columns, rows });
              setActiveTab('bridge');
            }}
            onOpenImportModal={() => setImportModalOpen(true)}
          />
        )}

        {activeTab === 'sql' && (
          <SqlWorkbench
            datasets={datasets}
            activeDataset={activeDataset}
            sqlText={sqlText}
            onChangeSqlText={setSqlText}
            lastResult={lastSqlResult}
            onQueryResult={setLastSqlResult}
            onVisualizeResult={() => {
              setChartSourceMode('sql');
              setActiveTab('charts');
            }}
            onPushResultToDb={(tableName, columns, rows) => {
              setStagedExport({ tableName, columns, rows });
              setActiveTab('bridge');
            }}
            onSaveResultToVault={handleSaveSqlResultToVault}
            lang={lang}
          />
        )}

        {activeTab === 'charts' && (
          <ChartStudio
            datasets={datasets}
            activeDataset={activeDataset}
            lastSqlResult={lastSqlResult}
            initialSourceMode={chartSourceMode}
            lang={lang}
          />
        )}

        {activeTab === 'bridge' && (
          <DbBridgeView
            connections={connections}
            onSaveConnection={(profile) =>
              setConnections((prev) => {
                const idx = prev.findIndex((p) => p.id === profile.id);
                if (idx >= 0) {
                  const copy = [...prev];
                  copy[idx] = profile;
                  return copy;
                }
                return [profile, ...prev];
              })
            }
            onDeleteConnection={(id) =>
              setConnections((prev) => prev.filter((p) => p.id !== id))
            }
            datasets={datasets}
            activeDataset={activeDataset}
            onRefreshTableFromVault={handleRefreshTableFromVault}
            stagedExport={stagedExport}
            onImportRowsToLocal={handleImportRowsToLocal}
            onGetLocalTableRows={async (tableName) => {
              const res = await runSqlQuery(`SELECT * FROM "${tableName}" LIMIT 25000`);
              return { columns: res.columns, rows: res.rows };
            }}
            syncJobs={syncJobs}
            onToggleSyncJob={handleToggleSyncJob}
            onStopSyncJob={handleStopSyncJob}
            prefillProvider={prefillProvider}
            onClearPrefill={() => setPrefillProvider(null)}
            lang={lang}
          />
        )}

        {activeTab === 'directory' && (
          <FreeCloudHubView
            datasets={datasets}
            activeDataset={activeDataset}
            onConnectDbProvider={(provider) => {
              setPrefillProvider(provider);
              setActiveTab('bridge');
            }}
            onLoadRemoteUrl={async (url) => {
              await handleLoadRemoteUrl(url);
            }}
            onLoadAuthenticatedDriveUrl={handleLoadAuthenticatedDriveUrl}
            onIngestDriveFileBytes={ingestBinaryDataset}
            onExportLocalTableParquetBytes={async (tableName) =>
              exportQueryToParquetBytes(`SELECT * FROM "${tableName}"`)
            }
            lang={lang}
          />
        )}
      </div>

      <ImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        onUploadFile={handleUploadFile}
        onLoadUrl={handleLoadRemoteUrl}
      />
    </div>
  );
}
