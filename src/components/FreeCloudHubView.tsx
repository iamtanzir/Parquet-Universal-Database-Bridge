import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Cloud,
  Database,
  DownloadCloud,
  FileSpreadsheet,
  HardDrive,
  LogOut,
  RefreshCw,
  Search,
  UploadCloud,
} from 'lucide-react';
import { FREE_CLOUD_DRIVES, FreeCloudDriveProvider } from '../data/freeCloudDrives';
import { FreeDatabasesDirectory } from './FreeDatabasesDirectory';
import { S3BucketBrowser } from './S3BucketBrowser';
import { DatasetEntry, DbEngineType, LanguageCode } from '../types/parquet';
import {
  downloadGoogleDriveFile,
  GoogleDriveFileItem,
  initGoogleDriveAuth,
  listGoogleDriveDatasetFiles,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  uploadParquetToGoogleDrive,
} from '../services/googleDriveService';
import { formatBytes } from '../utils/exportHelpers';

interface FreeCloudHubViewProps {
  datasets: DatasetEntry[];
  activeDataset: DatasetEntry | null;
  onConnectDbProvider: (provider: {
    name: string;
    engine: DbEngineType;
    template: string;
  }) => void;
  onLoadRemoteUrl: (url: string) => Promise<void>;
  onLoadAuthenticatedDriveUrl: (url: string, authHeader?: string, suggestedName?: string) => Promise<void>;
  onIngestDriveFileBytes: (fileName: string, bytes: Uint8Array, sourceLabel: string) => Promise<void>;
  onExportLocalTableParquetBytes: (tableName: string) => Promise<Uint8Array>;
  lang: LanguageCode;
}

const DRIVE_CATEGORIES: Array<'All' | FreeCloudDriveProvider['category']> = [
  'All',
  'Self-Hosted Drives & S3',
  'Personal Cloud Drives',
  'Encrypted & Privacy Drives',
  'WebDAV & Open Cloud',
  'S3 & Developer Object Drives',
];

export const FreeCloudHubView: React.FC<FreeCloudHubViewProps> = ({
  datasets,
  activeDataset,
  onConnectDbProvider,
  onLoadRemoteUrl,
  onLoadAuthenticatedDriveUrl,
  onIngestDriveFileBytes,
  onExportLocalTableParquetBytes,
  lang,
}) => {
  const [hubSection, setHubSection] = useState<'drives' | 'databases'>('drives');
  const [driveCategory, setDriveCategory] =
    useState<(typeof DRIVE_CATEGORIES)[number]>('All');
  const [driveSearch, setDriveSearch] = useState('');

  // Google Drive Auth & Files State
  const [gdUser, setGdUser] = useState<User | null>(null);
  const [gdNeedsAuth, setGdNeedsAuth] = useState(true);
  const [gdLoggingIn, setGdLoggingIn] = useState(false);
  const [gdFiles, setGdFiles] = useState<GoogleDriveFileItem[]>([]);
  const [gdLoadingFiles, setGdLoadingFiles] = useState(false);
  const [gdSearch, setGdSearch] = useState('');
  const [gdIncludeAll, setGdIncludeAll] = useState(false);
  const [gdStatus, setGdStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [gdBusyId, setGdBusyId] = useState<string | null>(null);

  // Google Drive Upload Confirmation Modal State (MANDATORY before mutating Drive data)
  const [uploadConfirmOpen, setUploadConfirmOpen] = useState(false);
  const [uploadTargetTable, setUploadTargetTable] = useState(
    activeDataset?.tableName || datasets[0]?.tableName || ''
  );
  const [uploadingDrive, setUploadingDrive] = useState(false);

  // Universal Drive Link / OneDrive / WebDAV Importer State
  const [selectedDrivePreset, setSelectedDrivePreset] = useState<FreeCloudDriveProvider>(
    FREE_CLOUD_DRIVES[1] // Default to OneDrive for link connector
  );
  const [driveUrl, setDriveUrl] = useState('');
  const [driveAuthHeader, setDriveAuthHeader] = useState('');
  const [webdavUser, setWebdavUser] = useState('');
  const [webdavPass, setWebdavPass] = useState('');
  const [pullingDriveUrl, setPullingDriveUrl] = useState(false);
  const [drivePullMsg, setDrivePullMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (activeDataset && (!uploadTargetTable || !datasets.some((d) => d.tableName === uploadTargetTable))) {
      setUploadTargetTable(activeDataset.tableName);
    } else if (datasets.length > 0 && !datasets.some((d) => d.tableName === uploadTargetTable)) {
      setUploadTargetTable(datasets[0].tableName);
    } else if (datasets.length === 0) {
      setUploadTargetTable('');
    }
  }, [activeDataset?.tableName, datasets, uploadTargetTable]);

  useEffect(() => {
    const unsub = initGoogleDriveAuth(
      (user) => {
        setGdUser(user);
        setGdNeedsAuth(false);
        refreshDriveFiles();
      },
      () => {
        setGdUser(null);
        setGdNeedsAuth(true);
        setGdFiles([]);
      }
    );
    return () => unsub();
  }, []);

  const refreshDriveFiles = async (q = gdSearch, includeAll = gdIncludeAll) => {
    setGdLoadingFiles(true);
    setGdStatus(null);
    try {
      const files = await listGoogleDriveDatasetFiles(q, includeAll);
      setGdFiles(files);
    } catch (err) {
      setGdStatus({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to list Google Drive files.',
      });
    } finally {
      setGdLoadingFiles(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setGdLoggingIn(true);
    setGdStatus(null);
    try {
      const { user } = await signInWithGoogleDrive();
      setGdUser(user);
      setGdNeedsAuth(false);
      await refreshDriveFiles('');
    } catch (err) {
      setGdStatus({
        ok: false,
        text: err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.',
      });
    } finally {
      setGdLoggingIn(false);
    }
  };

  const handlePullDriveFile = async (file: GoogleDriveFileItem) => {
    setGdBusyId(file.id);
    setGdStatus(null);
    try {
      const downloaded = await downloadGoogleDriveFile(file);
      await onIngestDriveFileBytes(downloaded.fileName, downloaded.bytes, 'Google Drive');
      setGdStatus({
        ok: true,
        text: `Imported "${file.name}" into the Apache Parquet Vault.`,
      });
    } catch (err) {
      setGdStatus({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to import Google Drive file.',
      });
    } finally {
      setGdBusyId(null);
    }
  };

  const handleConfirmUploadToDrive = async () => {
    if (!uploadTargetTable) return;
    setUploadingDrive(true);
    setGdStatus(null);
    try {
      const bytes = await onExportLocalTableParquetBytes(uploadTargetTable);
      const uploaded = await uploadParquetToGoogleDrive(`${uploadTargetTable}.parquet`, bytes);
      setUploadConfirmOpen(false);
      setGdStatus({
        ok: true,
        text: `Saved "${uploaded.name}" (${formatBytes(bytes.byteLength)}) to your Google Drive.`,
      });
      await refreshDriveFiles();
    } catch (err) {
      setGdStatus({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to upload .parquet to Google Drive.',
      });
    } finally {
      setUploadingDrive(false);
    }
  };

  const handlePullUniversalDriveUrl = async () => {
    if (!driveUrl.trim()) return;
    setPullingDriveUrl(true);
    setDrivePullMsg(null);
    try {
      let computedAuth = driveAuthHeader.trim();
      if (!computedAuth && webdavUser.trim()) {
        computedAuth = `Basic ${btoa(`${webdavUser.trim()}:${webdavPass}`)}`;
      }
      await onLoadAuthenticatedDriveUrl(
        driveUrl.trim(),
        computedAuth || undefined,
        selectedDrivePreset.id
      );
      setDrivePullMsg({
        ok: true,
        text: `Successfully pulled dataset from ${selectedDrivePreset.name} into Apache Parquet Vault.`,
      });
    } catch (err) {
      setDrivePullMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to pull from cloud drive URL.',
      });
    } finally {
      setPullingDriveUrl(false);
    }
  };

  const filteredDrives = FREE_CLOUD_DRIVES.filter((d) => {
    if (driveCategory !== 'All' && d.category !== driveCategory) return false;
    const q = driveSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      d.name.toLowerCase().includes(q) ||
      d.company.toLowerCase().includes(q) ||
      d.freeStorage.toLowerCase().includes(q) ||
      d.highlights.toLowerCase().includes(q) ||
      d.bestUseCase.toLowerCase().includes(q)
    );
  });

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-slate-50 dark:bg-slate-950">
      {/* Top Hub Switcher: Free Cloud Drives vs Free Cloud Databases */}
      <div className="px-6 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setHubSection('drives')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              hubSection === 'drives'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>
              {lang === 'bn'
                ? 'ফ্রী ক্লাউড ড্রাইভ (Google Drive, OneDrive, ১৮+)'
                : 'Free Cloud Drives (Google Drive, OneDrive, 18+)'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setHubSection('databases')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              hubSection === 'databases'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>
              {lang === 'bn'
                ? 'ফ্রী ক্লাউড ডাটাবেইজ (Neon, Supabase, Turso, ১৮+)'
                : 'Free Cloud Databases (Neon, Supabase, Turso, 18+)'}
            </span>
          </button>
        </div>

        <div className="text-xs text-slate-500 dark:text-slate-400">
          {lang === 'bn'
            ? 'এক জায়গায় সব ড্রাইভ ও ডাটাবেইজ → Apache Parquet (.parquet) সিস্টেম'
            : 'All Drives & Databases in One Place → Apache Parquet (.parquet) Core'}
        </div>
      </div>

      {hubSection === 'databases' ? (
        <FreeDatabasesDirectory
          onConnectProvider={onConnectDbProvider}
          onLoadRemoteParquetUrl={onLoadRemoteUrl}
          lang={lang}
        />
      ) : (
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="max-w-6xl mx-auto space-y-6">
            {/* Live Connectors Row: Google Drive + OneDrive / Universal Drive Connector */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
              {/* Google Drive Live OAuth Connector */}
              <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-4">
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                        <Cloud className="w-4 h-4 text-blue-600" />
                        <span>Google Drive Live Connector (15 GB Free)</span>
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Browse your .parquet, .csv, .json, and Google Sheets directly or save .parquet tables back to Drive.
                      </p>
                    </div>

                    {!gdNeedsAuth && gdUser && (
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-slate-600 dark:text-slate-300 font-medium truncate max-w-[140px]">
                          {gdUser.email || gdUser.displayName}
                        </span>
                        <button
                          type="button"
                          onClick={() => signOutGoogleDrive()}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
                        >
                          <LogOut className="w-3 h-3" />
                          <span>Sign out</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {gdNeedsAuth ? (
                    <div className="py-6 px-4 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/50 flex flex-col items-center justify-center text-center gap-3">
                      <p className="text-xs text-slate-600 dark:text-slate-400 max-w-sm">
                        Sign in with your Google account to access your Google Drive files and sync them with your Apache Parquet Vault.
                      </p>
                      <button
                        type="button"
                        disabled={gdLoggingIn}
                        onClick={handleGoogleSignIn}
                        className="gsi-material-button"
                      >
                        <div className="gsi-material-button-content-wrapper">
                          <div className="gsi-material-button-icon">
                            <svg
                              version="1.1"
                              xmlns="http://www.w3.org/2000/svg"
                              viewBox="0 0 48 48"
                              style={{ display: 'block' }}
                            >
                              <path
                                fill="#EA4335"
                                d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                              />
                              <path
                                fill="#4285F4"
                                d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                              />
                              <path
                                fill="#FBBC05"
                                d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                              />
                              <path
                                fill="#34A853"
                                d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                              />
                              <path fill="none" d="M0 0h48v48H0z" />
                            </svg>
                          </div>
                          <span className="gsi-material-button-contents">
                            {gdLoggingIn ? 'Signing in...' : 'Sign in with Google'}
                          </span>
                        </div>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={gdSearch}
                          onChange={(e) => setGdSearch(e.target.value)}
                          placeholder="Search My Drive & Shared Drives..."
                          className="flex-1 min-w-[160px] px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                        />
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer select-none px-1">
                          <input
                            type="checkbox"
                            checked={gdIncludeAll}
                            onChange={(e) => {
                              const next = e.target.checked;
                              setGdIncludeAll(next);
                              refreshDriveFiles(gdSearch, next);
                            }}
                            className="rounded border-slate-300 dark:border-slate-600"
                          />
                          <span>All files</span>
                        </label>
                        <button
                          type="button"
                          disabled={gdLoadingFiles}
                          onClick={() => refreshDriveFiles(gdSearch, gdIncludeAll)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${gdLoadingFiles ? 'animate-spin' : ''}`} />
                          <span>Refresh</span>
                        </button>
                      </div>

                      <div className="max-h-48 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                        {gdFiles.length === 0 ? (
                          <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                            {gdLoadingFiles
                              ? 'Loading Google Drive files...'
                              : 'No .parquet, .csv, .json, or Google Sheets files found.'}
                          </div>
                        ) : (
                          gdFiles.map((file) => (
                            <div
                              key={file.id}
                              className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate flex items-center gap-1.5">
                                  <FileSpreadsheet className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  <span className="truncate">{file.name}</span>
                                </div>
                                <div className="text-[11px] font-mono text-slate-400 tabular-nums pl-5">
                                  {file.size ? formatBytes(Number(file.size)) : 'Google Sheet'}
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={gdBusyId === file.id}
                                onClick={() => handlePullDriveFile(file)}
                                className="px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md whitespace-nowrap disabled:opacity-50"
                              >
                                {gdBusyId === file.id ? 'Importing...' : 'Pull to .parquet'}
                              </button>
                            </div>
                          ))
                        )}
                      </div>

                      {/* Save local .parquet to Google Drive */}
                      {datasets.length > 0 && (
                        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
                          <select
                            aria-label="Select local Parquet table to back up to Google Drive"
                            value={uploadTargetTable}
                            onChange={(e) => setUploadTargetTable(e.target.value)}
                            className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                          >
                            {datasets.map((d) => (
                              <option key={d.id} value={d.tableName}>
                                {d.displayName} ({formatBytes(d.fileSizeBytes)})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => setUploadConfirmOpen(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 rounded-lg whitespace-nowrap"
                          >
                            <UploadCloud className="w-3.5 h-3.5" />
                            <span>Save .parquet to Drive</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {gdStatus && (
                  <div
                    className={`p-2.5 rounded-lg border text-xs flex items-center gap-2 ${
                      gdStatus.ok
                        ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                        : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{gdStatus.text}</span>
                  </div>
                )}
              </section>

              {/* OneDrive, Dropbox, WebDAV & Any Cloud Drive Pull Connector */}
              <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-4">
                <div className="space-y-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <DownloadCloud className="w-4 h-4 text-blue-600" />
                      <span>OneDrive, Dropbox, WebDAV &amp; Universal Drive Connector</span>
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Connect Microsoft OneDrive, Dropbox, Nextcloud/WebDAV, Cloudflare R2, Backblaze B2, or any direct cloud link into the Apache Parquet Vault.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Selected Cloud Drive Provider
                    </label>
                    <select
                      value={selectedDrivePreset.id}
                      onChange={(e) => {
                        const found = FREE_CLOUD_DRIVES.find((d) => d.id === e.target.value);
                        if (found) setSelectedDrivePreset(found);
                      }}
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                    >
                      {FREE_CLOUD_DRIVES.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.freeStorage})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Drive File / Shared Link / Graph / WebDAV URL
                    </label>
                    <input
                      type="url"
                      value={driveUrl}
                      onChange={(e) => setDriveUrl(e.target.value)}
                      placeholder={selectedDrivePreset.urlPlaceholder}
                      className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>

                  {selectedDrivePreset.connectorType === 'webdav' ? (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          WebDAV Username (Optional)
                        </label>
                        <input
                          type="text"
                          value={webdavUser}
                          onChange={(e) => setWebdavUser(e.target.value)}
                          placeholder="username"
                          className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          App Password (Optional)
                        </label>
                        <input
                          type="password"
                          value={webdavPass}
                          onChange={(e) => setWebdavPass(e.target.value)}
                          placeholder="••••••••"
                          className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                        />
                      </div>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Optional Authorization Header (e.g. Bearer token for Microsoft Graph OneDrive)
                      </label>
                      <input
                        type="password"
                        value={driveAuthHeader}
                        onChange={(e) => setDriveAuthHeader(e.target.value)}
                        placeholder="Bearer eyJ0eXAiOiJKV1QiLCJhb..."
                        className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                    </div>
                  )}
                </div>

                <div className="space-y-3">
                  {drivePullMsg && (
                    <div
                      className={`p-2.5 rounded-lg border text-xs ${
                        drivePullMsg.ok
                          ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                          : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                      }`}
                    >
                      {drivePullMsg.text}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={pullingDriveUrl || !driveUrl.trim()}
                    onClick={handlePullUniversalDriveUrl}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50"
                  >
                    <DownloadCloud className="w-3.5 h-3.5" />
                    <span>
                      {pullingDriveUrl
                        ? 'Pulling & Converting to .parquet...'
                        : 'Pull from Drive into Apache Parquet Vault'}
                    </span>
                  </button>
                </div>
              </section>
            </div>

            {/* Native S3-Compatible Object Storage Browser (R2 / B2 / Storj / AWS / MinIO) */}
            <S3BucketBrowser
              datasets={datasets}
              onIngestBytes={onIngestDriveFileBytes}
            />

            {/* Complete Directory of Free Cloud Drives Worldwide */}
            <div className="space-y-4 pt-2">
              <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    {lang === 'bn'
                      ? 'পৃথিবীর সকল ফ্রী ক্লাউড ড্রাইভের তালিকা'
                      : 'Global Free Cloud Drives & Storage Providers Directory'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Every major free personal, encrypted, WebDAV, and S3-compatible drive in one place. Select any drive to connect or open its free portal.
                  </p>
                </div>

                <div className="relative w-full sm:w-72">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={driveSearch}
                    onChange={(e) => setDriveSearch(e.target.value)}
                    placeholder="Search Google Drive, OneDrive, MEGA, 10 GB..."
                    className="w-full pl-8 pr-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>

              {/* Category Filter */}
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-900 rounded-lg w-fit">
                {DRIVE_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setDriveCategory(cat)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      driveCategory === cat
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {/* Drive Cards Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredDrives.map((drive) => (
                  <article
                    key={drive.id}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2">
                      <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                        <span className="font-semibold text-blue-600 dark:text-blue-400">
                          {drive.company}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{drive.category}</span>
                      </div>

                      <h3 className="text-base font-bold text-slate-900 dark:text-white">
                        {drive.name}
                      </h3>

                      <div className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
                        {drive.freeStorage}
                      </div>

                      <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        {drive.bestUseCase}
                      </div>

                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {drive.highlights}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDrivePreset(drive);
                          if (drive.id === 'google-drive' && gdNeedsAuth) {
                            handleGoogleSignIn();
                          } else {
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }
                        }}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
                      >
                        {drive.id === 'google-drive'
                          ? gdNeedsAuth
                            ? 'Connect Google Drive'
                            : 'Browse Google Drive'
                          : 'Use This Drive'}
                      </button>

                      <a
                        href={drive.portalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                      >
                        <span>Open Portal</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mandatory User Confirmation Modal before uploading/mutating Google Drive */}
      {uploadConfirmOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Google Drive Upload"
        >
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Confirm Save to Google Drive
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  This will create and upload a new Apache Parquet file{' '}
                  <strong className="font-mono text-slate-900 dark:text-white">
                    {uploadTargetTable}.parquet
                  </strong>{' '}
                  into your Google Drive account ({gdUser?.email}).
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={uploadingDrive}
                onClick={() => setUploadConfirmOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={uploadingDrive}
                onClick={handleConfirmUploadToDrive}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
              >
                {uploadingDrive ? 'Uploading...' : 'Confirm Upload'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
