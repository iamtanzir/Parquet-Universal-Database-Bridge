import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  DownloadCloud,
  Plus,
  RefreshCw,
  Trash2,
  UploadCloud,
  Webhook,
} from 'lucide-react';
import {
  DatasetEntry,
  DbConnectionProfile,
  DbEngineType,
  LanguageCode,
  RemoteTableInfo,
  SyncJob,
} from '../types/parquet';
import { TRANSLATIONS } from '../i18n/translations';
import { ApiGatewayPanel } from './ApiGatewayPanel';

interface DbBridgeViewProps {
  connections: DbConnectionProfile[];
  onSaveConnection: (profile: DbConnectionProfile) => void;
  onDeleteConnection: (id: string) => void;
  datasets: DatasetEntry[];
  activeDataset: DatasetEntry | null;
  onRefreshTableFromVault: (tableName: string) => Promise<void>;
  stagedExport: { tableName: string; columns: string[]; rows: Record<string, unknown>[] } | null;
  onImportRowsToLocal: (
    tableName: string,
    rows: Record<string, unknown>[],
    sourceLabel: string,
    syncMeta?: { connectionId: string; remoteTable: string }
  ) => Promise<void>;
  onGetLocalTableRows: (tableName: string) => Promise<{ columns: string[]; rows: Record<string, unknown>[] }>;
  syncJobs: SyncJob[];
  onToggleSyncJob: (
    connection: DbConnectionProfile,
    remoteTable: string,
    localTable: string,
    intervalSeconds: number
  ) => void;
  onStopSyncJob: (jobId: string) => void;
  prefillProvider: {
    name: string;
    engine: DbEngineType;
    template: string;
  } | null;
  onClearPrefill: () => void;
  lang: LanguageCode;
}

const ENGINE_LABELS: Record<DbEngineType, string> = {
  postgres: 'PostgreSQL (Neon / Supabase / CockroachDB / Aiven / Redshift / YSQL)',
  mysql: 'MySQL / MariaDB (TiDB Serverless / Aiven)',
  libsql: 'LibSQL / Edge SQLite (Turso / SQLite Cloud)',
  mongodb: 'MongoDB Atlas (M0 Free Cluster)',
  mssql: 'Microsoft SQL Server / Azure SQL (Tedious)',
  clickhouse: 'ClickHouse / Altinity Cloud / Yandex Cloud (HTTP)',
  'supabase-rest': 'Supabase PostgREST (HTTPS)',
  'firestore-rest': 'Google Firebase Firestore (REST)',
  'rest-json': 'Public REST / JSON API Feed',
};

export const DbBridgeView: React.FC<DbBridgeViewProps> = ({
  connections,
  onSaveConnection,
  onDeleteConnection,
  datasets,
  activeDataset,
  onRefreshTableFromVault,
  stagedExport,
  onImportRowsToLocal,
  onGetLocalTableRows,
  syncJobs,
  onToggleSyncJob,
  onStopSyncJob,
  prefillProvider,
  onClearPrefill,
  lang,
}) => {
  const t = TRANSLATIONS[lang];
  const [bridgeTab, setBridgeTab] = useState<'db-sync' | 'api-gateway'>('db-sync');

  const [selectedConnId, setSelectedConnId] = useState<string | null>(
    connections[0]?.id || null
  );
  const [editing, setEditing] = useState<DbConnectionProfile>({
    id: `conn_${Date.now()}`,
    name: 'My Cloud Database',
    provider: 'Custom',
    engine: 'postgres',
    connectionString: '',
    ssl: true,
  });

  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [testSuccess, setTestSuccess] = useState<string | null>(null);
  const [remoteTables, setRemoteTables] = useState<RemoteTableInfo[]>([]);

  const [selectedRemoteTable, setSelectedRemoteTable] = useState('');
  const [customImportQuery, setCustomImportQuery] = useState('');
  const [importLimit, setImportLimit] = useState(5000);
  const [localTargetTable, setLocalTargetTable] = useState('');
  const [importing, setImporting] = useState(false);
  const [syncInterval, setSyncInterval] = useState(15);

  const [exportSourceTable, setExportSourceTable] = useState(
    stagedExport?.tableName || datasets[0]?.tableName || ''
  );
  const [exportRemoteTable, setExportRemoteTable] = useState(
    stagedExport?.tableName || 'parquet_export'
  );
  const [exportMode, setExportMode] = useState<'append' | 'replace'>('append');
  const [exporting, setExporting] = useState(false);
  const [transferMsg, setTransferMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (prefillProvider) {
      const next: DbConnectionProfile = {
        id: `conn_${Date.now()}`,
        name: prefillProvider.name,
        provider: prefillProvider.name,
        engine: prefillProvider.engine,
        connectionString:
          prefillProvider.engine === 'postgres' ||
          prefillProvider.engine === 'mysql' ||
          prefillProvider.engine === 'libsql' ||
          prefillProvider.engine === 'mongodb'
            ? prefillProvider.template
            : '',
        apiUrl:
          prefillProvider.engine === 'supabase-rest' ||
          prefillProvider.engine === 'rest-json' ||
          prefillProvider.engine === 'clickhouse'
            ? prefillProvider.template
            : '',
        projectId: prefillProvider.engine === 'firestore-rest' ? prefillProvider.template : '',
        ssl: true,
      };
      setEditing(next);
      setSelectedConnId(null);
      setRemoteTables([]);
      setTestError(null);
      setTestSuccess(null);
      onClearPrefill();
    }
  }, [prefillProvider]);

  useEffect(() => {
    if (stagedExport) {
      setExportSourceTable('__staged__');
      setExportRemoteTable(stagedExport.tableName || 'sql_export');
    } else if (
      datasets.length > 0 &&
      (!exportSourceTable ||
        (exportSourceTable !== '__staged__' &&
          !datasets.some((d) => d.tableName === exportSourceTable)))
    ) {
      setExportSourceTable(datasets[0].tableName);
      setExportRemoteTable(datasets[0].tableName);
    }
  }, [stagedExport, datasets, exportSourceTable]);

  const selectSavedProfile = (profile: DbConnectionProfile) => {
    setSelectedConnId(profile.id);
    setEditing({ ...profile });
    setTestError(null);
    setTestSuccess(null);
    setRemoteTables([]);
  };

  const handleNewConnection = () => {
    setSelectedConnId(null);
    setEditing({
      id: `conn_${Date.now()}`,
      name: 'New Free DB Connection',
      provider: 'Custom',
      engine: 'postgres',
      connectionString: '',
      ssl: true,
    });
    setRemoteTables([]);
    setTestError(null);
    setTestSuccess(null);
  };

  const handleTestAndSave = async () => {
    setTesting(true);
    setTestError(null);
    setTestSuccess(null);
    try {
      const res = await fetch('/api/db/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editing),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to connect to database');
      }
      const updatedProfile: DbConnectionProfile = {
        ...editing,
        lastTestedAt: new Date().toISOString(),
        lastVersion: data.version,
      };
      onSaveConnection(updatedProfile);
      setSelectedConnId(updatedProfile.id);
      setEditing(updatedProfile);
      setRemoteTables(data.tables || []);
      if (data.tables?.length > 0) {
        setSelectedRemoteTable(data.tables[0].fullName);
        setLocalTargetTable(data.tables[0].name);
      }
      setTestSuccess(`Connected (${data.latencyMs}ms) · ${data.version}`);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'Connection error');
    } finally {
      setTesting(false);
    }
  };

  const handleImportRealTime = async () => {
    setImporting(true);
    setTransferMsg(null);
    try {
      const res = await fetch('/api/db/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connection: editing,
          tableName: selectedRemoteTable,
          customQuery: customImportQuery,
          limit: importLimit,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Real-time import failed');
      }
      const targetName =
        localTargetTable.trim() || selectedRemoteTable || editing.name || 'remote_table';
      await onImportRowsToLocal(
        targetName,
        data.rows || [],
        `${editing.name} (${data.elapsedMs}ms)`,
        selectedRemoteTable
          ? { connectionId: editing.id, remoteTable: selectedRemoteTable }
          : undefined
      );
      setTransferMsg({
        ok: true,
        text: `Imported ${data.rowCount.toLocaleString()} rows into "${targetName}" in ${data.elapsedMs}ms and converted to Parquet.`,
      });
    } catch (err) {
      setTransferMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Import failed',
      });
    } finally {
      setImporting(false);
    }
  };

  const handleExportRealTime = async () => {
    setExporting(true);
    setTransferMsg(null);
    try {
      let columns: string[] = [];
      let rows: Record<string, unknown>[] = [];
      if (exportSourceTable === '__staged__' && stagedExport) {
        columns = stagedExport.columns;
        rows = stagedExport.rows;
      } else {
        const local = await onGetLocalTableRows(exportSourceTable);
        columns = local.columns;
        rows = local.rows;
      }

      if (rows.length === 0) {
        throw new Error('Selected source has 0 rows to export.');
      }

      const res = await fetch('/api/db/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connection: editing,
          targetTable: exportRemoteTable.trim() || 'parquet_export',
          columns,
          rows,
          mode: exportMode,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Export failed');
      }
      setTransferMsg({
        ok: true,
        text: `Exported ${data.insertedRows.toLocaleString()} rows to remote table "${data.targetTable}" in ${data.elapsedMs}ms.`,
      });
    } catch (err) {
      setTransferMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Export failed',
      });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-slate-50 dark:bg-slate-950">
      {/* Sub-navigation between External DB Sync & Universal REST API Gateway */}
      <div className="px-6 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setBridgeTab('db-sync')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              bridgeTab === 'db-sync'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>External DB Sync (Import / Export)</span>
          </button>
          <button
            type="button"
            onClick={() => setBridgeTab('api-gateway')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              bridgeTab === 'api-gateway'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Webhook className="w-3.5 h-3.5" />
            <span>Universal REST API &amp; Webhooks</span>
          </button>
        </div>
      </div>

      {bridgeTab === 'api-gateway' ? (
        <ApiGatewayPanel
          datasets={datasets}
          activeDataset={activeDataset}
          onRefreshTableFromVault={onRefreshTableFromVault}
        />
      ) : (
        <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
          {/* Left Saved Connections List */}
          <div className="w-full lg:w-72 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 overflow-y-auto shrink-0">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Saved Connections
          </h2>
          <button
            type="button"
            onClick={handleNewConnection}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New</span>
          </button>
        </div>

        {connections.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
            No saved database connections yet. Configure one on the right or pick a provider from Free Databases.
          </p>
        ) : (
          <div className="space-y-1.5">
            {connections.map((c) => (
              <div
                key={c.id}
                className={`group flex items-center justify-between gap-2 px-3 py-2 rounded-lg border transition-colors ${
                  selectedConnId === c.id
                    ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => selectSavedProfile(c)}
                  className="flex-1 min-w-0 text-left"
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {c.name}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    {c.engine}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteConnection(c.id)}
                  className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-red-600 transition-opacity"
                  aria-label={`Delete ${c.name}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Active Live Sync Jobs */}
        {syncJobs.length > 0 && (
          <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800">
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
              Active Real-Time Syncs
            </h3>
            <div className="space-y-2">
              {syncJobs.map((job) => (
                <div
                  key={job.id}
                  className="p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {job.remoteTable} → {job.localTable}
                    </span>
                    <button
                      type="button"
                      onClick={() => onStopSyncJob(job.id)}
                      className="text-[11px] text-red-600 dark:text-red-400 hover:underline shrink-0"
                    >
                      Stop
                    </button>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-1">
                    Every {job.intervalSeconds}s · {job.lastRowCount.toLocaleString()} rows
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Main Connector & Transfer Workspace */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        <div className="max-w-5xl space-y-6">
          {/* Connection Form */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Database className="w-4 h-4 text-blue-600" />
                  <span>Universal Real-Time Database Connector</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Connect any PostgreSQL (incl. CockroachDB / Redshift / YugabyteDB), MySQL / MariaDB / TiDB, LibSQL/Turso, MongoDB Atlas, Microsoft SQL Server, ClickHouse, Supabase, Firebase Firestore, or JSON API endpoint — read any database into Apache Parquet.
                </p>
              </div>
              <button
                type="button"
                disabled={testing}
                onClick={handleTestAndSave}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
                <span>{testing ? 'Connecting...' : t.testConnection}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Connection Label
                </label>
                <input
                  type="text"
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Database Engine
                </label>
                <select
                  value={editing.engine}
                  onChange={(e) =>
                    setEditing({ ...editing, engine: e.target.value as DbEngineType })
                  }
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  {Object.entries(ENGINE_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {(editing.engine === 'postgres' ||
              editing.engine === 'mysql' ||
              editing.engine === 'mongodb') && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Connection String URI
                </label>
                <input
                  type="password"
                  value={editing.connectionString || ''}
                  onChange={(e) => setEditing({ ...editing, connectionString: e.target.value })}
                  placeholder={
                    editing.engine === 'postgres'
                      ? 'postgresql://user:password@host:5432/database?sslmode=require'
                      : editing.engine === 'mysql'
                        ? 'mysql://user:password@host:3306/database'
                        : 'mongodb+srv://user:password@cluster0.mongodb.net/mydb'
                  }
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            )}

            {editing.engine === 'libsql' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    LibSQL / Turso URL
                  </label>
                  <input
                    type="text"
                    value={editing.connectionString || ''}
                    onChange={(e) => setEditing({ ...editing, connectionString: e.target.value })}
                    placeholder="libsql://your-db-org.turso.io"
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Auth Token
                  </label>
                  <input
                    type="password"
                    value={editing.authToken || ''}
                    onChange={(e) => setEditing({ ...editing, authToken: e.target.value })}
                    placeholder="eyJhbGciOi..."
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>
            )}

            {editing.engine === 'mssql' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Server Host
                    </label>
                    <input
                      type="text"
                      value={editing.host || ''}
                      onChange={(e) => setEditing({ ...editing, host: e.target.value })}
                      placeholder="db.example.com or 192.168.1.10"
                      className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Port
                    </label>
                    <input
                      type="number"
                      value={editing.port || 1433}
                      onChange={(e) => setEditing({ ...editing, port: Number(e.target.value) || 1433 })}
                      placeholder="1433"
                      className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Database
                    </label>
                    <input
                      type="text"
                      value={editing.database || ''}
                      onChange={(e) => setEditing({ ...editing, database: e.target.value })}
                      placeholder="master"
                      className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Username
                    </label>
                    <input
                      type="text"
                      value={editing.username || ''}
                      onChange={(e) => setEditing({ ...editing, username: e.target.value })}
                      placeholder="sa"
                      className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    value={editing.password || ''}
                    onChange={(e) => setEditing({ ...editing, password: e.target.value })}
                    placeholder="••••••••"
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>
            )}

            {editing.engine === 'clickhouse' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="md:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      ClickHouse HTTP URL
                    </label>
                    <input
                      type="text"
                      value={editing.apiUrl || ''}
                      onChange={(e) => setEditing({ ...editing, apiUrl: e.target.value })}
                      placeholder="http://localhost:8123 or https://abc.clickhouse.cloud:8443"
                      className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Database
                    </label>
                    <input
                      type="text"
                      value={editing.database || ''}
                      onChange={(e) => setEditing({ ...editing, database: e.target.value })}
                      placeholder="default"
                      className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Username
                    </label>
                    <input
                      type="text"
                      value={editing.username || ''}
                      onChange={(e) => setEditing({ ...editing, username: e.target.value })}
                      placeholder="default"
                      className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    value={editing.password || ''}
                    onChange={(e) => setEditing({ ...editing, password: e.target.value })}
                    placeholder="••••••••"
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Uses the ClickHouse HTTP interface (port 8123 / HTTPS 8443). Works with local Docker, Altinity Cloud, ClickHouse Cloud, and Yandex Cloud.
                </p>
              </div>
            )}

            {editing.engine === 'supabase-rest' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Supabase Project URL
                  </label>
                  <input
                    type="text"
                    value={editing.apiUrl || ''}
                    onChange={(e) => setEditing({ ...editing, apiUrl: e.target.value })}
                    placeholder="https://xxxxx.supabase.co"
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Anon or Service Role Key
                  </label>
                  <input
                    type="password"
                    value={editing.apiKey || ''}
                    onChange={(e) => setEditing({ ...editing, apiKey: e.target.value })}
                    placeholder="eyJhbGciOi..."
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>
            )}

            {editing.engine === 'firestore-rest' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Firebase Project ID
                  </label>
                  <input
                    type="text"
                    value={editing.projectId || ''}
                    onChange={(e) => setEditing({ ...editing, projectId: e.target.value })}
                    placeholder="my-firebase-project"
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Web API Key or OAuth Bearer Token
                  </label>
                  <input
                    type="password"
                    value={editing.apiKey || ''}
                    onChange={(e) => setEditing({ ...editing, apiKey: e.target.value })}
                    placeholder="AIzaSy..."
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>
            )}

            {editing.engine === 'rest-json' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    REST / Open Data JSON URL
                  </label>
                  <input
                    type="text"
                    value={editing.apiUrl || ''}
                    onChange={(e) => setEditing({ ...editing, apiUrl: e.target.value })}
                    placeholder="https://api.github.com/repos/duckdb/duckdb/releases?per_page=30"
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Optional Bearer Token
                  </label>
                  <input
                    type="password"
                    value={editing.apiKey || ''}
                    onChange={(e) => setEditing({ ...editing, apiKey: e.target.value })}
                    placeholder="Optional API token"
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>
            )}

            {testError && (
              <div className="flex items-start gap-2 p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{testError}</span>
              </div>
            )}

            {testSuccess && (
              <div className="flex items-start gap-2 p-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{testSuccess}</span>
              </div>
            )}
          </section>

          {transferMsg && (
            <div
              className={`flex items-start gap-2 p-3.5 rounded-lg border text-xs ${
                transferMsg.ok
                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                  : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
              }`}
            >
              {transferMsg.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{transferMsg.text}</span>
            </div>
          )}

          {/* Bidirectional Import & Export Panels */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Real-Time Import */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div className="flex items-center gap-2">
                <DownloadCloud className="w-4 h-4 text-blue-600" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Real-Time Import (External DB → Parquet)
                </h3>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Remote Table / Collection
                </label>
                {remoteTables.length > 0 ? (
                  <select
                    value={selectedRemoteTable}
                    onChange={(e) => {
                      setSelectedRemoteTable(e.target.value);
                      setLocalTargetTable(e.target.value.replace(/\./g, '_'));
                    }}
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  >
                    {remoteTables.map((rt) => (
                      <option key={rt.fullName} value={rt.fullName}>
                        {rt.fullName} ({rt.type})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={selectedRemoteTable}
                    onChange={(e) => setSelectedRemoteTable(e.target.value)}
                    placeholder="table_name or collection_name"
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Optional Custom Remote Query (SQL or MongoDB JSON filter)
                </label>
                <textarea
                  rows={2}
                  value={customImportQuery}
                  onChange={(e) => setCustomImportQuery(e.target.value)}
                  placeholder="Optional: SELECT * FROM orders WHERE created_at >= '2026-01-01'"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Local Parquet Table Name
                  </label>
                  <input
                    type="text"
                    value={localTargetTable}
                    onChange={(e) => setLocalTargetTable(e.target.value)}
                    placeholder="imported_table"
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Row Batch Limit
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={50000}
                    value={importLimit}
                    onChange={(e) => setImportLimit(Number(e.target.value) || 5000)}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  disabled={importing}
                  onClick={handleImportRealTime}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50"
                >
                  <DownloadCloud className="w-3.5 h-3.5" />
                  <span>{importing ? 'Importing...' : t.importNow}</span>
                </button>

                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Live sync interval"
                    value={syncInterval}
                    onChange={(e) => setSyncInterval(Number(e.target.value))}
                    className="px-2 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  >
                    <option value={5}>5s</option>
                    <option value={15}>15s</option>
                    <option value={30}>30s</option>
                    <option value={60}>60s</option>
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      onToggleSyncJob(
                        editing,
                        selectedRemoteTable || 'feed_data',
                        localTargetTable.trim() || selectedRemoteTable || 'synced_table',
                        syncInterval
                      )
                    }
                    className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
                  >
                    {t.liveSync}
                  </button>
                </div>
              </div>
            </section>

            {/* Real-Time Export */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div className="flex items-center gap-2">
                <UploadCloud className="w-4 h-4 text-emerald-600" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Real-Time Export (Parquet / SQL → External DB)
                </h3>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Source Local Dataset or SQL Result
                </label>
                <select
                  value={exportSourceTable}
                  onChange={(e) => {
                    setExportSourceTable(e.target.value);
                    if (e.target.value !== '__staged__') {
                      setExportRemoteTable(e.target.value);
                    }
                  }}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  {stagedExport && (
                    <option value="__staged__">
                      Staged Result ({stagedExport.rows.length.toLocaleString()} rows)
                    </option>
                  )}
                  {datasets.map((d) => (
                    <option key={d.id} value={d.tableName}>
                      {d.tableName} ({d.rowCount.toLocaleString()} rows)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Destination Remote Table
                  </label>
                  <input
                    type="text"
                    value={exportRemoteTable}
                    onChange={(e) => setExportRemoteTable(e.target.value)}
                    placeholder="parquet_export"
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Write Mode
                  </label>
                  <select
                    value={exportMode}
                    onChange={(e) => setExportMode(e.target.value as 'append' | 'replace')}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                  >
                    <option value="append">Create / Append Rows</option>
                    <option value="replace">Drop &amp; Replace Table</option>
                  </select>
                </div>
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400">
                Automatically infers SQL column types (TEXT, BIGINT, DOUBLE PRECISION, BOOLEAN) and streams rows in safe batches.
              </p>

              <button
                type="button"
                disabled={exporting || (!stagedExport && datasets.length === 0)}
                onClick={handleExportRealTime}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors disabled:opacity-50"
              >
                <UploadCloud className="w-3.5 h-3.5" />
                <span>{exporting ? 'Exporting...' : t.exportNow}</span>
              </button>
            </section>
          </div>
        </div>
      </div>
    </div>
      )}
    </div>
  );
};
