import React, { useState } from 'react';
import { FolderGit2, RefreshCw, UploadCloud } from 'lucide-react';
import { DatasetEntry } from '../types/parquet';
import { formatBytes } from '../utils/exportHelpers';

interface S3ObjectItem {
  key: string;
  sizeBytes: number;
  lastModified: string;
}

interface S3BucketBrowserProps {
  datasets: DatasetEntry[];
  onIngestBytes: (fileName: string, bytes: Uint8Array, sourceLabel: string) => Promise<void>;
}

const S3_PRESETS = [
  {
    id: 'r2',
    label: 'Cloudflare R2 (10 GB Free · Zero Egress)',
    endpointPlaceholder: 'https://<account-id>.r2.cloudflarestorage.com',
    regionDefault: 'auto',
  },
  {
    id: 'b2',
    label: 'Backblaze B2 (10 GB Free)',
    endpointPlaceholder: 'https://s3.us-west-004.backblazeb2.com',
    regionDefault: 'us-west-004',
  },
  {
    id: 'storj',
    label: 'Storj DCS (25 GB Free)',
    endpointPlaceholder: 'https://gateway.storjshare.io',
    regionDefault: 'us1',
  },
  {
    id: 'filebase',
    label: 'Filebase (5 GB Free · Sia / IPFS S3)',
    endpointPlaceholder: 'https://s3.filebase.com',
    regionDefault: 'us-east-1',
  },
  {
    id: 'sia',
    label: 'Sia Decentralized Drive (renterd S3)',
    endpointPlaceholder: 'https://your-renterd-s3-gateway.example.com',
    regionDefault: 'us-east-1',
  },
  {
    id: 'aws',
    label: 'Amazon AWS S3',
    endpointPlaceholder: '',
    regionDefault: 'us-east-1',
  },
  {
    id: 'minio',
    label: 'Self-Hosted S3 (MinIO / Garage / SeaweedFS / RustFS)',
    endpointPlaceholder: 'https://s3.yourdomain.com',
    regionDefault: 'us-east-1',
  },
];

export const S3BucketBrowser: React.FC<S3BucketBrowserProps> = ({
  datasets,
  onIngestBytes,
}) => {
  const [preset, setPreset] = useState(S3_PRESETS[0]);
  const [endpoint, setEndpoint] = useState('');
  const [region, setRegion] = useState('auto');
  const [bucket, setBucket] = useState('');
  const [prefix, setPrefix] = useState('');
  const [accessKeyId, setAccessKeyId] = useState('');
  const [secretAccessKey, setSecretAccessKey] = useState('');

  const [objects, setObjects] = useState<S3ObjectItem[]>([]);
  const [listing, setListing] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [pushTable, setPushTable] = useState(datasets[0]?.tableName || '');
  const [pushing, setPushing] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  React.useEffect(() => {
    if (datasets.length > 0 && !datasets.some((d) => d.tableName === pushTable)) {
      setPushTable(datasets[0].tableName);
    }
  }, [datasets, pushTable]);

  const handleListBucket = async () => {
    setListing(true);
    setStatus(null);
    try {
      const res = await fetch('/api/s3/list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint,
          region,
          bucket,
          prefix,
          accessKeyId,
          secretAccessKey,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to list S3 bucket');
      }
      setObjects(data.objects || []);
      setStatus({
        ok: true,
        text: `Connected to bucket "${bucket}" · ${(data.objects || []).length} objects listed.`,
      });
    } catch (err) {
      setStatus({
        ok: false,
        text: err instanceof Error ? err.message : 'Bucket listing failed',
      });
    } finally {
      setListing(false);
    }
  };

  const handlePullObject = async (key: string) => {
    setBusyKey(key);
    setStatus(null);
    try {
      const res = await fetch('/api/s3/pull', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint,
          region,
          bucket,
          key,
          accessKeyId,
          secretAccessKey,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Download failed (${res.status})`);
      }
      const buf = await res.arrayBuffer();
      const fileName = key.split('/').pop() || 's3_dataset.parquet';
      await onIngestBytes(fileName, new Uint8Array(buf), `S3: ${bucket}`);
      setStatus({
        ok: true,
        text: `Pulled "${key}" into the Apache Parquet Vault.`,
      });
    } catch (err) {
      setStatus({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to pull S3 object',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handlePushParquet = async () => {
    const target = pushTable || datasets[0]?.tableName;
    if (!target) return;
    setPushing(true);
    setStatus(null);
    try {
      const res = await fetch('/api/s3/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint,
          region,
          bucket,
          accessKeyId,
          secretAccessKey,
          tableName: target,
          key: prefix ? `${prefix.replace(/\/+$/, '')}/${target}.parquet` : `${target}.parquet`,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Upload to S3 failed');
      }
      setStatus({
        ok: true,
        text: `Uploaded "${data.key}" (${formatBytes(data.sizeBytes)}) to bucket "${data.bucket}".`,
      });
      await handleListBucket();
    } catch (err) {
      setStatus({
        ok: false,
        text: err instanceof Error ? err.message : 'Push to bucket failed',
      });
    } finally {
      setPushing(false);
    }
  };

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <FolderGit2 className="w-4 h-4 text-blue-600" />
            <span>Native S3 / Cloudflare R2 / Backblaze B2 / Storj Bucket Browser</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Browse any S3-compatible free cloud bucket, pull .parquet/.csv/.xlsx/.db files into your Vault, or back up .parquet tables directly to the bucket.
          </p>
        </div>

        <button
          type="button"
          disabled={listing || !bucket || !accessKeyId || !secretAccessKey}
          onClick={handleListBucket}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${listing ? 'animate-spin' : ''}`} />
          <span>{listing ? 'Listing...' : 'List Bucket Objects'}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            S3 Storage Provider
          </label>
          <select
            value={preset.id}
            onChange={(e) => {
              const found = S3_PRESETS.find((p) => p.id === e.target.value);
              if (found) {
                setPreset(found);
                setRegion(found.regionDefault);
              }
            }}
            className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
          >
            {S3_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            S3 Endpoint URL
          </label>
          <input
            type="text"
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            placeholder={preset.endpointPlaceholder || 'Default AWS S3 endpoint'}
            className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Bucket Name
            </label>
            <input
              type="text"
              value={bucket}
              onChange={(e) => setBucket(e.target.value)}
              placeholder="my-parquet-bucket"
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Region
            </label>
            <input
              type="text"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              placeholder="auto"
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Access Key ID
          </label>
          <input
            type="text"
            value={accessKeyId}
            onChange={(e) => setAccessKeyId(e.target.value)}
            placeholder="AKIA... / R2 Key ID"
            className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Secret Access Key
          </label>
          <input
            type="password"
            value={secretAccessKey}
            onChange={(e) => setSecretAccessKey(e.target.value)}
            placeholder="••••••••••••••••"
            className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Folder Prefix (Optional)
          </label>
          <input
            type="text"
            value={prefix}
            onChange={(e) => setPrefix(e.target.value)}
            placeholder="warehouse/"
            className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
          />
        </div>
      </div>

      {status && (
        <div
          className={`p-3 rounded-lg border text-xs ${
            status.ok
              ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
              : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
          }`}
        >
          {status.text}
        </div>
      )}

      {objects.length > 0 && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {objects.map((obj) => (
            <div
              key={obj.key}
              className="px-3.5 py-2 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-xs"
            >
              <div className="min-w-0">
                <div className="font-mono font-medium text-slate-800 dark:text-slate-200 truncate">
                  {obj.key}
                </div>
                <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {formatBytes(obj.sizeBytes)}
                </div>
              </div>
              <button
                type="button"
                disabled={busyKey === obj.key}
                onClick={() => handlePullObject(obj.key)}
                className="px-3 py-1 text-[11px] font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md whitespace-nowrap disabled:opacity-50"
              >
                {busyKey === obj.key ? 'Pulling...' : 'Pull to .parquet'}
              </button>
            </div>
          ))}
        </div>
      )}

      {datasets.length > 0 && (
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-3">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Backup local .parquet to bucket:
          </span>
          <select
            value={pushTable || datasets[0]?.tableName || ''}
            onChange={(e) => setPushTable(e.target.value)}
            className="px-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
          >
            {datasets.map((d) => (
              <option key={d.id} value={d.tableName}>
                {d.displayName} ({formatBytes(d.fileSizeBytes)})
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={pushing || !bucket || !accessKeyId || !secretAccessKey}
            onClick={handlePushParquet}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
          >
            <UploadCloud className="w-3.5 h-3.5" />
            <span>{pushing ? 'Uploading...' : 'Push .parquet to Bucket'}</span>
          </button>
        </div>
      )}
    </section>
  );
};
