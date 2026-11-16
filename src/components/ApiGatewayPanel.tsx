import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Play,
  Plus,
  Trash2,
  Webhook,
} from 'lucide-react';
import { DatasetEntry } from '../types/parquet';

interface ApiKeyRecord {
  id: string;
  label: string;
  prefix: string;
  createdAt: string;
}

interface ApiGatewayPanelProps {
  datasets: DatasetEntry[];
  activeDataset: DatasetEntry | null;
  onRefreshTableFromVault: (tableName: string) => Promise<void>;
}

export const ApiGatewayPanel: React.FC<ApiGatewayPanelProps> = ({
  datasets,
  activeDataset,
  onRefreshTableFromVault,
}) => {
  const [selectedTable, setSelectedTable] = useState(
    activeDataset?.tableName || datasets[0]?.tableName || 'orders'
  );
  const [snippetLang, setSnippetLang] = useState<'curl' | 'js' | 'python'>('curl');
  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const [authMode, setAuthMode] = useState<'open' | 'keyed'>('open');
  const [newKeyLabel, setNewKeyLabel] = useState('Production Web App');
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [testPayload, setTestPayload] = useState(
    JSON.stringify(
      {
        event: 'order_created',
        customer: 'Dhaka Store',
        amount: 249.5,
        currency: 'USD',
      },
      null,
      2
    )
  );
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  const loadKeys = async () => {
    const res = await fetch('/api/v1/keys');
    if (res.ok) {
      const data = await res.json();
      setKeys(data.keys || []);
      setAuthMode(data.mode || 'open');
    }
  };

  useEffect(() => {
    loadKeys();
  }, []);

  useEffect(() => {
    if (activeDataset && (selectedTable === 'orders' || !selectedTable)) {
      setSelectedTable(activeDataset.tableName);
    } else if (
      datasets.length > 0 &&
      selectedTable === 'orders' &&
      !datasets.some((d) => d.tableName === 'orders')
    ) {
      setSelectedTable(datasets[0].tableName);
    }
  }, [activeDataset?.tableName, datasets]);

  const copyText = (id: string, value: string) => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(value).catch(() => {});
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handleGenerateKey = async () => {
    try {
      const res = await fetch('/api/v1/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: newKeyLabel }),
      });
      if (!res.ok) throw new Error('Failed to create API key');
      const data = await res.json();
      setNewlyCreatedKey(data.apiKey);
      await loadKeys();
    } catch (err) {
      setTestResult(err instanceof Error ? err.message : 'Failed to create API key');
    }
  };

  const handleRevokeKey = async (id: string) => {
    try {
      const res = await fetch(`/api/v1/keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to revoke API key');
      await loadKeys();
    } catch (err) {
      setTestResult(err instanceof Error ? err.message : 'Failed to revoke API key');
    }
  };

  const handleSendTestWebhook = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const parsed = JSON.parse(testPayload);
      const res = await fetch(`/api/v1/ingest/${encodeURIComponent(selectedTable)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-internal-ui': 'true',
        },
        body: JSON.stringify(parsed),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Webhook ingest failed');
      }
      await onRefreshTableFromVault(selectedTable);
      setTestResult(
        `Appended ${data.appendedRows} row(s) into "${data.fileName}" (${data.totalRows} total rows stored in Parquet Vault).`
      );
    } catch (err) {
      setTestResult(err instanceof Error ? err.message : 'Test failed');
    } finally {
      setTesting(false);
    }
  };

  const authHeaderExample =
    authMode === 'keyed' ? '  -H "x-api-key: YOUR_API_KEY" \\\n' : '';
  const jsAuthHeader =
    authMode === 'keyed' ? ",\n  headers: { 'x-api-key': 'YOUR_API_KEY' }" : '';
  const pyAuthHeader =
    authMode === 'keyed' ? ", headers={'x-api-key': 'YOUR_API_KEY'}" : '';

  const codeSnippets: Record<'curl' | 'js' | 'python', string> = {
    curl: `# 1. Read rows from Apache Parquet table\ncurl "${baseUrl}/api/v1/tables/${selectedTable}?limit=50" \\\n${authHeaderExample}\n# 2. Ingest / Append live JSON or Webhook event directly into .parquet\ncurl -X POST "${baseUrl}/api/v1/ingest/${selectedTable}" \\\n  -H "Content-Type: application/json" \\\n${authHeaderExample}  -d '{"event": "signup", "country": "Bangladesh", "plan": "Pro"}'`,
    js: `// Read rows from Apache Parquet Vault in any React / Next.js / Node app\nconst res = await fetch('${baseUrl}/api/v1/tables/${selectedTable}?limit=50'${jsAuthHeader});\nconst { rows, columns } = await res.json();\n\n// Append new record directly into .parquet storage\nawait fetch('${baseUrl}/api/v1/ingest/${selectedTable}', {\n  method: 'POST',\n  headers: { 'Content-Type': 'application/json'${authMode === 'keyed' ? ", 'x-api-key': 'YOUR_API_KEY'" : ''} },\n  body: JSON.stringify({ event: 'order_paid', amount: 149.00 })\n});`,
    python: `import requests\n\n# Read Apache Parquet table as JSON\nr = requests.get("${baseUrl}/api/v1/tables/${selectedTable}?limit=100"${pyAuthHeader})\ndata = r.json()["rows"]\n\n# Push new rows directly into .parquet storage\nrequests.post(\n    "${baseUrl}/api/v1/ingest/${selectedTable}",\n    json={"event": "sensor_tick", "temp": 28.4}${pyAuthHeader}\n)`,
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6">
      <div className="max-w-5xl space-y-6">
        {/* Header & Target Table */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Webhook className="w-4 h-4 text-blue-600" />
                <span>Universal REST API Gateway &amp; Live Webhook Ingest</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Let any website, mobile app, Python script, or external webhook read and write directly to your Apache Parquet (.parquet) Vault.
              </p>
            </div>
            <div className="text-xs font-mono">
              Security Mode:{' '}
              <span
                className={
                  authMode === 'keyed'
                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                    : 'text-amber-700 dark:text-amber-400 font-semibold'
                }
              >
                {authMode === 'keyed' ? 'API Key Protected' : 'Open Dev Mode (Add key to lock)'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Target Parquet Table
              </label>
              <div className="flex gap-2">
                <select
                  value={selectedTable}
                  onChange={(e) => setSelectedTable(e.target.value)}
                  className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  {datasets.map((d) => (
                    <option key={d.id} value={d.tableName}>
                      {d.tableName} ({d.rowCount.toLocaleString()} rows)
                    </option>
                  ))}
                  {!datasets.some((d) => d.tableName === selectedTable) && (
                    <option value={selectedTable}>{selectedTable} (new table)</option>
                  )}
                </select>
                <input
                  type="text"
                  value={selectedTable}
                  onChange={(e) => setSelectedTable(e.target.value.replace(/[^a-zA-Z0-9_]/g, '_'))}
                  placeholder="or type new table"
                  className="w-40 px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Webhook Ingest Endpoint (Creates or Appends .parquet)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  readOnly
                  value={`${baseUrl}/api/v1/ingest/${selectedTable}`}
                  className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => copyText('webhook-url', `${baseUrl}/api/v1/ingest/${selectedTable}`)}
                  className="px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                >
                  {copiedId === 'webhook-url' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>Copy</span>
                </button>
              </div>
            </div>
          </div>

          {/* Code Snippets */}
          <div className="space-y-2 pt-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {(['curl', 'js', 'python'] as const).map((langKey) => (
                  <button
                    key={langKey}
                    type="button"
                    onClick={() => setSnippetLang(langKey)}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                      snippetLang === langKey
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {langKey === 'curl' ? 'cURL' : langKey === 'js' ? 'JavaScript / Next.js' : 'Python'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => copyText('snippet', codeSnippets[snippetLang])}
                className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {copiedId === 'snippet' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copy Code</span>
              </button>
            </div>

            <pre className="p-4 rounded-lg bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed">
              {codeSnippets[snippetLang]}
            </pre>
          </div>
        </section>

        {/* Bottom Grid: API Key Manager + Live Webhook Tester */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* API Keys */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-blue-600" />
              <span>External App API Keys</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Generate an API key to secure `/api/v1/*` endpoints when connecting external apps or webhooks.
            </p>

            <div className="flex gap-2">
              <input
                type="text"
                value={newKeyLabel}
                onChange={(e) => setNewKeyLabel(e.target.value)}
                placeholder="Key label (e.g. Mobile App)"
                className="flex-1 px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
              <button
                type="button"
                onClick={handleGenerateKey}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Key</span>
              </button>
            </div>

            {newlyCreatedKey && (
              <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 space-y-1.5">
                <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                  Copy your new API key now (shown once):
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 text-xs font-mono text-slate-900 dark:text-white break-all">
                    {newlyCreatedKey}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyText('new-key', newlyCreatedKey)}
                    className="px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                  >
                    {copiedId === 'new-key' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            )}

            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {keys.length === 0 ? (
                <div className="p-4 text-xs text-slate-400 text-center">
                  No API keys configured yet. Endpoints are open for quick testing.
                </div>
              ) : (
                keys.map((k) => (
                  <div key={k.id} className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-slate-200">{k.label}</div>
                      <div className="font-mono text-[11px] text-slate-500">{k.prefix}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRevokeKey(k.id)}
                      aria-label={`Revoke ${k.label}`}
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Live Webhook Tester */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Play className="w-4 h-4 text-emerald-600" />
              <span>Test Live Webhook → .parquet Ingest</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Send a sample JSON event directly into <code className="font-mono">{selectedTable}.parquet</code> and watch the Vault update immediately.
            </p>
            <textarea
              rows={5}
              value={testPayload}
              onChange={(e) => setTestPayload(e.target.value)}
              spellCheck={false}
              className="w-full p-3 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            {testResult && (
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-300">
                {testResult}
              </div>
            )}
            <button
              type="button"
              disabled={testing}
              onClick={handleSendTestWebhook}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{testing ? 'Ingesting...' : `Ingest Event into ${selectedTable}.parquet`}</span>
            </button>
          </section>
        </div>
      </div>
    </div>
  );
};
