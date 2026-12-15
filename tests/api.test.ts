/**
 * End-to-end API regression tests.
 *
 * Runs the real server (via tsx) against an isolated temporary Parquet Vault,
 * so the developer's own vault data is never touched. Every test here pins an
 * existing behavior or a data-integrity guarantee; none of them require the
 * network or external databases.
 *
 * Run with: npm test
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parquetWriteBuffer } from 'hyparquet-writer';
import { formatBytes } from '../src/utils/exportHelpers';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 41000 + Math.floor(Math.random() * 20000);
const BASE = `http://127.0.0.1:${PORT}`;

let server: ChildProcess | undefined;
let vaultDir = '';

function makeParquet(rows: Record<string, string | number | null>[]): Uint8Array {
  const columns = Object.keys(rows[0] ?? {});
  const columnData = columns.map((name) => ({
    name,
    data: rows.map((r) => r[name]),
  })) as Parameters<typeof parquetWriteBuffer>[0]['columnData'];
  return new Uint8Array(parquetWriteBuffer({ columnData }));
}

async function call(
  pathname: string,
  init?: RequestInit
): Promise<{ res: Response; body: any }> {
  const res = await fetch(`${BASE}${pathname}`, init);
  const body = await res.json().catch(() => null);
  return { res, body };
}

function postJson(pathname: string, payload: unknown, headers: Record<string, string> = {}) {
  return call(pathname, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
  });
}

before(async () => {
  vaultDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pq-bridge-test-'));
  server = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(PORT),
      PARQUET_VAULT_DIR: vaultDir,
      NODE_ENV: 'production',
      DISABLE_HMR: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let output = '';
  server.stdout?.on('data', (d) => (output += String(d)));
  server.stderr?.on('data', (d) => (output += String(d)));

  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not start on port ${PORT}. Output:\n${output}`);
});

after(async () => {
  server?.kill();
  if (vaultDir) {
    await fs.rm(vaultDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Health & error handling
// ---------------------------------------------------------------------------

test('health endpoint responds', async () => {
  const { res, body } = await call('/api/health');
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
});

test('unknown /api route returns JSON 404, not SPA HTML', async () => {
  const { res, body } = await call('/api/definitely-not-a-route');
  assert.equal(res.status, 404);
  assert.equal(body.ok, false);
  assert.match(body.error, /Unknown API route/);
});

test('malformed JSON body returns JSON 400', async () => {
  const res = await fetch(`${BASE}/api/db/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{not valid json',
  });
  assert.equal(res.status, 400);
  assert.match(res.headers.get('content-type') || '', /application\/json/);
});

// ---------------------------------------------------------------------------
// Parquet Vault (binary storage)
// ---------------------------------------------------------------------------

test('vault rejects an empty binary payload', async () => {
  const res = await fetch(`${BASE}/api/vault/save?fileName=empty.parquet`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array([1, 2, 3]),
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.ok, false);
});

test('vault save → list → read → delete roundtrip preserves bytes', async () => {
  const bytes = makeParquet([
    { id: 1, name: 'alpha' },
    { id: 2, name: 'beta' },
  ]);
  const saveRes = await fetch(`${BASE}/api/vault/save?fileName=vault_roundtrip.parquet`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: bytes as unknown as BodyInit,
  });
  assert.equal(saveRes.status, 200);
  const saved = await saveRes.json();
  assert.equal(saved.fileName, 'vault_roundtrip.parquet');
  assert.equal(saved.tableName, 'vault_roundtrip');

  const list = await call('/api/vault/list');
  assert.ok(list.body.files.some((f: { fileName: string }) => f.fileName === 'vault_roundtrip.parquet'));

  const fileRes = await fetch(`${BASE}/api/vault/file/vault_roundtrip.parquet`);
  assert.equal(fileRes.status, 200);
  const downloaded = new Uint8Array(await fileRes.arrayBuffer());
  assert.deepEqual(Array.from(downloaded), Array.from(bytes));

  const delRes = await fetch(`${BASE}/api/vault/file/vault_roundtrip.parquet`, { method: 'DELETE' });
  assert.equal(delRes.status, 200);

  const missingRes = await fetch(`${BASE}/api/vault/file/vault_roundtrip.parquet`);
  assert.equal(missingRes.status, 404);
});

test('vault file names cannot traverse outside the vault directory', async () => {
  const res = await fetch(`${BASE}/api/vault/file/${encodeURIComponent('../../server.ts')}`);
  assert.equal(res.status, 404);
  const text = await res.text();
  assert.ok(!text.includes('import express'), 'must never serve server source files');
});

// ---------------------------------------------------------------------------
// REST gateway: ingest → read → paginate → export
// ---------------------------------------------------------------------------

test('gateway ingest creates a table readable as JSON', async () => {
  const { res, body } = await postJson('/api/v1/ingest/gateway_test', {
    event: 'signup',
    country: 'BD',
    amount: 12.5,
  });
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.appendedRows, 1);
  assert.equal(body.totalRows, 1);

  const read = await call('/api/v1/tables/gateway_test');
  assert.equal(read.res.status, 200);
  assert.equal(read.body.totalRows, 1);
  assert.deepEqual(read.body.columns.sort(), ['_ingested_at', 'amount', 'country', 'event'].sort());
  assert.equal(read.body.rows[0].country, 'BD');
});

test('gateway supports array appends, limit/offset, search and CSV', async () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({
    id: i + 1,
    label: `label-${i + 1}`,
    score: i * 2,
  }));
  const { res } = await postJson('/api/v1/tables/paging_test/append', rows);
  assert.equal(res.status, 200);

  const page = await call('/api/v1/tables/paging_test?limit=10&offset=5');
  assert.equal(page.body.rows.length, 10);
  assert.equal(page.body.totalRows, 25);
  assert.equal(page.body.rows[0].id, 6);

  const searched = await call('/api/v1/tables/paging_test?search=label-2&limit=100');
  assert.ok(searched.body.matchedRows >= 5);

  const csv = await fetch(`${BASE}/api/v1/tables/paging_test?format=csv&limit=3`);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type') || '', /text\/csv/);
  const csvText = await csv.text();
  assert.match(csvText.split('\n')[0], /^id,label,score$/);
});

test('gateway serves the stored Parquet binary', async () => {
  const res = await fetch(`${BASE}/api/v1/tables/paging_test/parquet`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /apache\.parquet/);
  const bytes = new Uint8Array(await res.arrayBuffer());
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'PAR1');
  assert.equal(String.fromCharCode(...bytes.slice(-4)), 'PAR1');
});

test('gateway returns 404 JSON for a missing table', async () => {
  const { res, body } = await call('/api/v1/tables/no_such_table');
  assert.equal(res.status, 404);
  assert.equal(body.ok, false);
});

test('concurrent appends do not lose rows', async () => {
  const batch = Array.from({ length: 10 }, (_, i) => ({ n: i, batch_row: true }));
  const responses = await Promise.all(
    Array.from({ length: 10 }, () =>
      fetch(`${BASE}/api/v1/ingest/concurrent_test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(batch),
      })
    )
  );
  for (const r of responses) assert.equal(r.status, 200);

  const { body } = await call('/api/v1/tables/concurrent_test');
  assert.equal(body.totalRows, 100, 'all 10 concurrent appends of 10 rows must survive');
});

// ---------------------------------------------------------------------------
// API key protection
// ---------------------------------------------------------------------------

test('API key protects the gateway and revoking restores open mode', async () => {
  const created = await postJson('/api/v1/keys', { label: 'test-key' });
  assert.equal(created.res.status, 200);
  assert.match(created.body.apiKey, /^pfk_/);
  const key: string = created.body.apiKey;
  const keyId: string = created.body.record.id;

  const noKey = await call('/api/v1/tables');
  assert.equal(noKey.res.status, 401);

  const wrongKey = await call('/api/v1/tables', { headers: { 'x-api-key': 'pfk_wrong' } });
  assert.equal(wrongKey.res.status, 401);

  const withKey = await call('/api/v1/tables', { headers: { 'x-api-key': key } });
  assert.equal(withKey.res.status, 200);

  const bearer = await call('/api/v1/tables', { headers: { Authorization: `Bearer ${key}` } });
  assert.equal(bearer.res.status, 200);

  const revoked = await call(`/api/v1/keys/${encodeURIComponent(keyId)}`, { method: 'DELETE' });
  assert.equal(revoked.res.status, 200);

  const openAgain = await call('/api/v1/tables');
  assert.equal(openAgain.res.status, 200);
});

// ---------------------------------------------------------------------------
// SSRF guard on the remote-URL proxy
// ---------------------------------------------------------------------------

test('proxy-fetch rejects missing, invalid and non-http URLs', async () => {
  assert.equal((await call('/api/proxy-fetch')).res.status, 400);
  assert.equal((await call('/api/proxy-fetch?url=not-a-url')).res.status, 400);
  assert.equal(
    (await call(`/api/proxy-fetch?url=${encodeURIComponent('ftp://example.com/x.parquet')}`)).res.status,
    400
  );
});

test('proxy-fetch blocks loopback, private and metadata hosts', async () => {
  const blocked = [
    'http://127.0.0.1/',
    'http://localhost/',
    'http://[::1]/',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.1.2.3/data.parquet',
    'http://192.168.1.10/x.csv',
    'http://0x7f000001/',
  ];
  for (const url of blocked) {
    const { res } = await call(`/api/proxy-fetch?url=${encodeURIComponent(url)}`);
    assert.equal(res.status, 403, `${url} must be blocked`);
  }
});

// ---------------------------------------------------------------------------
// External database bridge error paths (offline, deterministic)
// ---------------------------------------------------------------------------

test('db bridge rejects unknown engines', async () => {
  const { res, body } = await postJson('/api/db/test', { engine: 'not-a-real-engine' });
  assert.equal(res.status, 400);
  assert.match(body.error, /Unsupported engine/);
});

test('db import validates required connection fields', async () => {
  const mssql = await postJson('/api/db/import', {
    connection: { engine: 'mssql' },
    tableName: 'x',
  });
  assert.equal(mssql.res.status, 400);
  assert.match(mssql.body.error, /Host/i);

  const mongo = await postJson('/api/db/import', {
    connection: { engine: 'mongodb' },
    tableName: 'x',
  });
  assert.equal(mongo.res.status, 400);
  assert.match(mongo.body.error, /connection string/i);
});

test('db bridge blocks private rest-json URLs', async () => {
  const { res, body } = await postJson('/api/db/test', {
    engine: 'rest-json',
    apiUrl: 'http://127.0.0.1:1234/data',
  });
  assert.equal(res.status, 403);
  assert.match(body.error, /blocked/i);
});

test('db export rejects an empty row set', async () => {
  const { res, body } = await postJson('/api/db/export', {
    connection: { engine: 'postgres' },
    targetTable: 'x',
    columns: ['a'],
    rows: [],
  });
  assert.equal(res.status, 400);
  assert.match(body.error, /No rows/i);
});

test('s3 list requires credentials', async () => {
  const { res, body } = await postJson('/api/s3/list', {});
  assert.equal(res.status, 400);
  assert.match(body.error, /required/i);
});

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

test('formatBytes formats sizes consistently', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1023), '1023 B');
  assert.equal(formatBytes(1024), '1.0 KB');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(1048576), '1.0 MB');
});
