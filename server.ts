import express from 'express';
import path from 'path';
import fs from 'fs/promises';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { Pool as PgPool } from 'pg';
import mysql from 'mysql2/promise';
import { createClient as createLibsqlClient } from '@libsql/client';
import { MongoClient } from 'mongodb';
import mssql from 'mssql';
import { parquetMetadataAsync, parquetReadObjects } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';
import { ByteWriter, parquetWriteRows } from 'hyparquet-writer';
import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createServer as createViteServer } from 'vite';
import dns from 'dns/promises';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const PARQUET_VAULT_DIR = process.env.PARQUET_VAULT_DIR
  ? path.resolve(process.env.PARQUET_VAULT_DIR)
  : path.join(__dirname, 'parquet_vault');
const API_KEYS_FILE = path.join(PARQUET_VAULT_DIR, '.api_keys.json');

// Serialize read-modify-write operations per resource (table file, key file)
// so concurrent appends or key creations cannot lose each other's writes.
const resourceLocks = new Map<string, Promise<unknown>>();

async function withResourceLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = resourceLocks.get(key) ?? Promise.resolve();
  const run = previous.then(fn, fn);
  const tail = run.then(
    () => undefined,
    () => undefined
  );
  resourceLocks.set(key, tail);
  try {
    return await run;
  } finally {
    if (resourceLocks.get(key) === tail) {
      resourceLocks.delete(key);
    }
  }
}

// Write to a temp file in the same directory, then rename: readers never see a
// half-written Parquet file even if the process dies mid-write.
async function writeFileAtomic(targetPath: string, data: Uint8Array | string): Promise<void> {
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    await fs.writeFile(tmpPath, data);
    await fs.rename(tmpPath, targetPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

type EngineType =
  | 'postgres'
  | 'mysql'
  | 'libsql'
  | 'mongodb'
  | 'mssql'
  | 'clickhouse'
  | 'supabase-rest'
  | 'firestore-rest'
  | 'rest-json';

interface ConnectionPayload {
  engine: EngineType;
  connectionString?: string;
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  password?: string;
  authToken?: string;
  apiUrl?: string;
  apiKey?: string;
  projectId?: string;
  ssl?: boolean;
}

function isPrivateIPv4(a: number, b: number): boolean {
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark ranges
  if (a >= 224) return true; // multicast / reserved / broadcast
  return false;
}

function isPrivateIPv6(lower: string): boolean {
  const addr = lower.replace(/^\[|\]$/g, '');
  if (addr === '::1' || addr === '::') return true;
  if (addr.startsWith('fe80:') || addr.startsWith('fe90:') || addr.startsWith('fea0:') || addr.startsWith('feb0:')) return true; // link-local fe80::/10
  if (addr.startsWith('fc') || addr.startsWith('fd')) return true; // unique local fc00::/7
  const mapped = /^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(addr);
  if (mapped) {
    return isPrivateIPv4(Number(mapped[1]), Number(mapped[2]));
  }
  return false;
}

function isBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.lan') ||
    lower.endsWith('.home') ||
    lower.endsWith('.corp')
  ) {
    return true;
  }
  if (lower.includes(':')) {
    return isPrivateIPv6(lower);
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    return isPrivateIPv4(a, b);
  }
  return false;
}

// Resolve the hostname via DNS and block if it maps to any private/loopback address.
// Prevents SSRF via public domains pointing at internal infrastructure.
async function assertHostNotPrivate(hostname: string): Promise<void> {
  if (isBlockedHost(hostname)) {
    throw new Error('Private or loopback network URLs are blocked');
  }
  // Skip DNS check for IP literals (already validated by isBlockedHost)
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':')) {
    return;
  }
  let addresses: Array<{ address: string; family: number }> = [];
  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error(`Unable to resolve hostname: ${hostname}`);
  }
  for (const entry of addresses) {
    if (isBlockedHost(entry.address)) {
      throw new Error('Hostname resolves to a private or loopback network address');
    }
  }
}

function sanitizeIdentifier(name: string): string {
  return name.replace(/[^a-zA-Z0-9_]/g, '_');
}

function inferPgType(values: unknown[]): string {
  let hasFloat = false;
  let hasInt = false;
  let hasBool = false;
  let hasText = false;
  for (const val of values) {
    if (val === null || val === undefined || val === '') continue;
    if (typeof val === 'boolean') {
      hasBool = true;
    } else if (typeof val === 'number') {
      if (Number.isInteger(val)) hasInt = true;
      else hasFloat = true;
    } else {
      hasText = true;
    }
  }
  if (hasText) return 'TEXT';
  if (hasFloat) return 'DOUBLE PRECISION';
  if (hasInt) return 'BIGINT';
  if (hasBool) return 'BOOLEAN';
  return 'TEXT';
}

function inferMysqlType(values: unknown[]): string {
  const pg = inferPgType(values);
  if (pg === 'DOUBLE PRECISION') return 'DOUBLE';
  if (pg === 'BIGINT') return 'BIGINT';
  if (pg === 'BOOLEAN') return 'TINYINT(1)';
  return 'TEXT';
}

function inferMssqlType(values: unknown[]): string {
  const pg = inferPgType(values);
  if (pg === 'DOUBLE PRECISION') return 'FLOAT';
  if (pg === 'BIGINT') return 'BIGINT';
  if (pg === 'BOOLEAN') return 'BIT';
  return 'NVARCHAR(MAX)';
}

function inferClickHouseType(values: unknown[]): string {
  const pg = inferPgType(values);
  if (pg === 'DOUBLE PRECISION') return 'Float64';
  if (pg === 'BIGINT') return 'Int64';
  if (pg === 'BOOLEAN') return 'UInt8';
  return 'String';
}

function inferSqliteType(values: unknown[]): string {
  const pg = inferPgType(values);
  if (pg === 'DOUBLE PRECISION') return 'REAL';
  if (pg === 'BIGINT' || pg === 'BOOLEAN') return 'INTEGER';
  return 'TEXT';
}

function flattenObject(obj: Record<string, unknown>, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}_${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
      const nested = flattenObject(v as Record<string, unknown>, key);
      Object.assign(out, nested);
    } else if (Array.isArray(v)) {
      out[key] = JSON.stringify(v);
    } else if (v instanceof Date) {
      out[key] = v.toISOString();
    } else if (typeof v === 'object' && v !== null && '_bsontype' in v) {
      out[key] = String(v);
    } else {
      out[key] = v;
    }
  }
  return out;
}

function normalizeRows(rawRows: Record<string, unknown>[]): {
  columns: string[];
  rows: Record<string, unknown>[];
} {
  const colSet = new Set<string>();
  const rows = rawRows.map((r) => {
    const flat = flattenObject(r);
    Object.keys(flat).forEach((k) => colSet.add(k));
    return flat;
  });
  return { columns: Array.from(colSet), rows };
}

function buildPgPool(conn: ConnectionPayload): PgPool {
  if (conn.connectionString) {
    const needsSsl =
      conn.ssl !== false &&
      !conn.connectionString.includes('sslmode=disable');
    return new PgPool({
      connectionString: conn.connectionString,
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
      connectionTimeoutMillis: 10000,
      max: 2,
    });
  }
  return new PgPool({
    host: conn.host,
    port: conn.port || 5432,
    database: conn.database || 'postgres',
    user: conn.username,
    password: conn.password,
    ssl: conn.ssl !== false ? { rejectUnauthorized: false } : undefined,
    connectionTimeoutMillis: 10000,
    max: 2,
  });
}

async function buildMysqlConnection(conn: ConnectionPayload) {
  if (conn.connectionString) {
    return mysql.createConnection({
      uri: conn.connectionString,
      ssl: conn.ssl !== false ? { rejectUnauthorized: false } : undefined,
      connectTimeout: 10000,
    });
  }
  return mysql.createConnection({
    host: conn.host,
    port: conn.port || 3306,
    database: conn.database,
    user: conn.username,
    password: conn.password,
    ssl: conn.ssl !== false ? { rejectUnauthorized: false } : undefined,
    connectTimeout: 10000,
  });
}

function buildLibsql(conn: ConnectionPayload) {
  const url = conn.connectionString || conn.apiUrl || '';
  if (!url) {
    throw new Error('LibSQL / Turso URL is required (e.g., libsql://... or https://...)');
  }
  return createLibsqlClient({
    url,
    authToken: conn.authToken || conn.apiKey || undefined,
  });
}

function buildMssqlConfig(conn: ConnectionPayload): mssql.config {
  if (!conn.host?.trim()) {
    throw new Error('Microsoft SQL Server requires a Host (e.g., db.example.com or 192.168.1.10)');
  }
  return {
    server: conn.host.trim(),
    port: conn.port || 1433,
    database: conn.database || 'master',
    user: conn.username || undefined,
    password: conn.password || undefined,
    options: {
      encrypt: conn.ssl !== false,
      trustServerCertificate: true,
    },
    connectionTimeout: 10000,
    requestTimeout: 60000,
    pool: { max: 2 },
  };
}

function bracketIdent(name: string): string {
  return `[${name.replace(/\]/g, ']]')}]`;
}

function qualifiedMssqlName(table: string): string {
  const parts = table.split('.').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) throw new Error('Target table name is required');
  return parts.map(bracketIdent).join('.');
}

function backtickIdent(name: string): string {
  return '`' + name.replace(/`/g, '``') + '`';
}

function qualifiedClickHouseName(table: string): string {
  const parts = table.split('.').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) throw new Error('Target table name is required');
  return parts.map(backtickIdent).join('.');
}

interface ClickHouseJsonResult {
  meta?: Array<{ name: string; type: string }>;
  data?: Record<string, unknown>[];
  rows?: number;
}

// ClickHouse exposes a plain HTTP interface: POST the SQL as the body.
// Adding FORMAT JSON returns structured results.
async function clickhouseQuery(
  conn: ConnectionPayload,
  query: string,
  formatJson = false
): Promise<{ json?: ClickHouseJsonResult; text?: string }> {
  const base = (conn.apiUrl || 'http://localhost:8123').trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    throw new Error('ClickHouse requires a valid HTTP(S) URL, e.g., http://localhost:8123');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('ClickHouse URL must use http:// or https://');
  }
  const db = conn.database?.trim();
  const url = `${base}${db ? `/?database=${encodeURIComponent(db)}` : '/'}`;
  const auth = `${conn.username || 'default'}:${conn.password || ''}`;
  const body = formatJson
    ? `${query.trim().replace(/;+$/, '')}\nFORMAT JSON`
    : query;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(auth).toString('base64')}`,
      'Content-Type': 'text/plain; charset=utf-8',
      'User-Agent': 'Parquet-Universal-Database-Bridge/1.0',
    },
    body,
  });
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`ClickHouse error (${resp.status}): ${text.slice(0, 300)}`);
  }
  if (!formatJson) return { text };
  try {
    return { json: JSON.parse(text) as ClickHouseJsonResult };
  } catch {
    throw new Error('ClickHouse returned an unreadable response (expected JSON)');
  }
}

async function ensureVaultDir() {
  await fs.mkdir(PARQUET_VAULT_DIR, { recursive: true });
}

function safeParquetFileName(raw: string): string {
  const base = path.basename(raw).replace(/[^a-zA-Z0-9._-]/g, '_');
  const withoutExt = base.replace(/\.parquet$/i, '') || 'dataset';
  return `${withoutExt}.parquet`;
}

async function startServer() {
  await ensureVaultDir();
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  // Persistent Apache Parquet Vault APIs
  app.get('/api/vault/list', async (_req, res) => {
    try {
      await ensureVaultDir();
      const entries = await fs.readdir(PARQUET_VAULT_DIR, { withFileTypes: true });
      const files = await Promise.all(
        entries
          .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.parquet'))
          .map(async (e) => {
            const fullPath = path.join(PARQUET_VAULT_DIR, e.name);
            const stat = await fs.stat(fullPath);
            return {
              fileName: e.name,
              tableName: e.name.replace(/\.parquet$/i, ''),
              sizeBytes: stat.size,
              updatedAt: stat.mtime.toISOString(),
            };
          })
      );
      files.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      res.json({ ok: true, files });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to list vault' });
    }
  });

  app.post(
    '/api/vault/save',
    express.raw({ type: 'application/octet-stream', limit: '100mb' }),
    async (req, res) => {
      try {
        await ensureVaultDir();
        const headerName = String(req.headers['x-parquet-filename'] || req.query.fileName || 'dataset.parquet');
        const safeName = safeParquetFileName(headerName);
        const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
        if (bodyBuf.byteLength < 8) {
          res.status(400).json({ ok: false, error: 'Empty or invalid Parquet binary payload' });
          return;
        }
        const targetPath = path.join(PARQUET_VAULT_DIR, safeName);
        await withResourceLock(safeName, () => writeFileAtomic(targetPath, bodyBuf));
        const stat = await fs.stat(targetPath);
        res.json({
          ok: true,
          fileName: safeName,
          tableName: safeName.replace(/\.parquet$/i, ''),
          sizeBytes: stat.size,
          updatedAt: stat.mtime.toISOString(),
        });
      } catch (err) {
        res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to save Parquet file' });
      }
    }
  );

  app.get('/api/vault/file/:fileName', async (req, res) => {
    try {
      const safeName = safeParquetFileName(req.params.fileName);
      const targetPath = path.join(PARQUET_VAULT_DIR, safeName);
      const buffer = await fs.readFile(targetPath);
      res.setHeader('Content-Type', 'application/vnd.apache.parquet');
      res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
      res.send(buffer);
    } catch {
      res.status(404).json({ ok: false, error: 'Parquet file not found in vault' });
    }
  });

  app.delete('/api/vault/file/:fileName', async (req, res) => {
    try {
      const safeName = safeParquetFileName(req.params.fileName);
      const targetPath = path.join(PARQUET_VAULT_DIR, safeName);
      await fs.unlink(targetPath);
      res.json({ ok: true, deleted: safeName });
    } catch {
      res.status(404).json({ ok: false, error: 'Parquet file not found in vault' });
    }
  });

  // Fetch with manual redirect handling so every hop is re-validated against the SSRF blocklist.
async function fetchFollowingRedirects(
  url: string,
  init: RequestInit,
  maxHops = 5
): Promise<Response> {
  let current = url;
  for (let hop = 0; ; hop += 1) {
    const resp = await fetch(current, { ...init, redirect: 'manual' });
    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      if (!location || hop >= maxHops) {
        return resp;
      }
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw new Error('Upstream returned an invalid redirect URL');
      }
      if (next.protocol !== 'http:' && next.protocol !== 'https:') {
        throw new Error('Redirect to a non-HTTP protocol is blocked');
      }
      await assertHostNotPrivate(next.hostname);
      current = next.toString();
      continue;
    }
    return resp;
  }
}

function normalizeCloudDriveUrl(input: string): string {
    try {
      const u = new URL(input);
      // Dropbox share link -> direct binary download
      if (u.hostname.includes('dropbox.com')) {
        u.searchParams.set('dl', '1');
        return u.toString();
      }
      // OneDrive / SharePoint personal link -> direct download query flag
      if (u.hostname.includes('onedrive.live.com') || u.hostname.includes('sharepoint.com')) {
        if (!u.searchParams.has('download')) {
          u.searchParams.set('download', '1');
        }
        return u.toString();
      }
      // Google Drive file view link -> direct uc export link
      if (u.hostname === 'drive.google.com') {
        const match = /\/file\/d\/([^/]+)/.exec(u.pathname);
        if (match?.[1]) {
          return `https://drive.google.com/uc?export=download&id=${match[1]}`;
        }
      }
      // Google Sheets link -> CSV export link
      if (u.hostname === 'docs.google.com' && u.pathname.includes('/spreadsheets/d/')) {
        const match = /\/spreadsheets\/d\/([^/]+)/.exec(u.pathname);
        if (match?.[1]) {
          return `https://docs.google.com/spreadsheets/d/${match[1]}/export?format=csv`;
        }
      }
      return input;
    } catch {
      return input;
    }
  }

  // CORS-safe proxy for fetching remote .parquet, .csv, .json, .ndjson URLs
  app.get('/api/proxy-fetch', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl) {
      res.status(400).json({ error: 'Missing url query parameter' });
      return;
    }

    const normalizedUrl = normalizeCloudDriveUrl(rawUrl);
    let parsed: URL;
    try {
      parsed = new URL(normalizedUrl);
    } catch {
      res.status(400).json({ error: 'Invalid URL format' });
      return;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      res.status(400).json({ error: 'Only http and https URLs are supported' });
      return;
    }

    try {
      await assertHostNotPrivate(parsed.hostname);
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Blocked host' });
      return;
    }

    try {
      const response = await fetchFollowingRedirects(parsed.toString(), {
        headers: {
          'User-Agent': 'Parquet-Universal-Database-Bridge/1.0',
          Accept: '*/*',
        },
      });

      if (!response.ok) {
        res.status(response.status).json({
          error: `Upstream returned ${response.status} ${response.statusText}`,
        });
        return;
      }

      const contentType = response.headers.get('content-type') || 'application/octet-stream';
      const contentDisp = response.headers.get('content-disposition');
      const arrayBuf = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);

      res.setHeader('Content-Type', contentType);
      if (contentDisp) res.setHeader('Content-Disposition', contentDisp);
      res.setHeader('Content-Length', String(buffer.byteLength));
      res.send(buffer);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch remote resource';
      res.status(502).json({ error: message });
    }
  });

  // Authenticated Cloud Drive fetch (OneDrive Microsoft Graph, WebDAV/Nextcloud, Dropbox, S3 Presigned)
  app.post('/api/drive-fetch', async (req, res) => {
    const { url, authHeader } = req.body as { url?: string; authHeader?: string };
    const rawUrl = String(url || '').trim();
    if (!rawUrl) {
      res.status(400).json({ error: 'Missing Cloud Drive URL' });
      return;
    }

    const normalizedUrl = normalizeCloudDriveUrl(rawUrl);
    let parsed: URL;
    try {
      parsed = new URL(normalizedUrl);
    } catch {
      res.status(400).json({ error: 'Invalid URL format' });
      return;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      res.status(400).json({ error: 'Only http and https URLs are supported' });
      return;
    }

    try {
      await assertHostNotPrivate(parsed.hostname);
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Blocked host' });
      return;
    }

    try {
      const headers: Record<string, string> = {
        'User-Agent': 'Parquet-Universal-Database-Bridge/1.0',
        Accept: '*/*',
      };
      if (authHeader?.trim()) {
        headers['Authorization'] = authHeader.trim();
      }
      const response = await fetchFollowingRedirects(parsed.toString(), { headers });
      if (!response.ok) {
        res.status(response.status).json({
          error: `Cloud Drive returned ${response.status} ${response.statusText}`,
        });
        return;
      }
      const contentType = response.headers.get('content-type') || 'application/octet-stream';
      const contentDisp = response.headers.get('content-disposition');
      const arrayBuf = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      res.setHeader('Content-Type', contentType);
      if (contentDisp) res.setHeader('Content-Disposition', contentDisp);
      res.setHeader('Content-Length', String(buffer.byteLength));
      res.send(buffer);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch from Cloud Drive',
      });
    }
  });

  // Test external database connection & return metadata + table list
  app.post('/api/db/test', async (req, res) => {
    const conn = req.body as ConnectionPayload;
    const start = performance.now();

    try {
      if (conn.engine === 'postgres') {
        const pool = buildPgPool(conn);
        try {
          const ver = await pool.query('SELECT version() AS version');
          const tablesRes = await pool.query(`
            SELECT table_schema, table_name, table_type
            FROM information_schema.tables
            WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
            ORDER BY table_schema, table_name
            LIMIT 200
          `);
          res.json({
            ok: true,
            latencyMs: Math.round(performance.now() - start),
            version: ver.rows[0]?.version || 'PostgreSQL',
            tables: tablesRes.rows.map((r) => ({
              schema: r.table_schema,
              name: r.table_name,
              fullName: r.table_schema === 'public' ? r.table_name : `${r.table_schema}.${r.table_name}`,
              type: r.table_type,
            })),
          });
        } finally {
          await pool.end();
        }
        return;
      }

      if (conn.engine === 'mysql') {
        const connection = await buildMysqlConnection(conn);
        try {
          const [verRows] = await connection.query('SELECT VERSION() AS version');
          const [tableRows] = await connection.query(`
            SELECT TABLE_SCHEMA as table_schema, TABLE_NAME as table_name, TABLE_TYPE as table_type, TABLE_ROWS as row_estimate
            FROM information_schema.tables
            WHERE TABLE_SCHEMA = DATABASE()
            ORDER BY TABLE_NAME
            LIMIT 200
          `);
          const v = Array.isArray(verRows) && verRows[0] ? (verRows[0] as Record<string, unknown>).version : 'MySQL';
          res.json({
            ok: true,
            latencyMs: Math.round(performance.now() - start),
            version: String(v),
            tables: (tableRows as Record<string, unknown>[]).map((r) => ({
              schema: String(r.table_schema || ''),
              name: String(r.table_name || ''),
              fullName: String(r.table_name || ''),
              type: String(r.table_type || 'BASE TABLE'),
              rowEstimate: r.row_estimate ? Number(r.row_estimate) : undefined,
            })),
          });
        } finally {
          await connection.end();
        }
        return;
      }

      if (conn.engine === 'libsql') {
        const client = buildLibsql(conn);
        try {
          const ver = await client.execute('SELECT sqlite_version() AS version');
          const tablesRes = await client.execute(`
            SELECT name, type FROM sqlite_master
            WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'
            ORDER BY name
          `);
          res.json({
            ok: true,
            latencyMs: Math.round(performance.now() - start),
            version: `LibSQL / SQLite ${ver.rows[0]?.version || ''}`,
            tables: tablesRes.rows.map((r) => ({
              schema: 'main',
              name: String(r.name),
              fullName: String(r.name),
              type: String(r.type),
            })),
          });
        } finally {
          client.close();
        }
        return;
      }

      if (conn.engine === 'mongodb') {
        if (!conn.connectionString) {
          res.status(400).json({ error: 'MongoDB connection string is required' });
          return;
        }
        const client = new MongoClient(conn.connectionString, {
          serverSelectionTimeoutMS: 8000,
        });
        try {
          await client.connect();
          const db = conn.database ? client.db(conn.database) : client.db();
          const collections = await db.listCollections().toArray();
          res.json({
            ok: true,
            latencyMs: Math.round(performance.now() - start),
            version: `MongoDB (${db.databaseName})`,
            tables: collections.map((c) => ({
              schema: db.databaseName,
              name: c.name,
              fullName: c.name,
              type: c.type || 'collection',
            })),
          });
        } finally {
          await client.close();
        }
        return;
      }

      if (conn.engine === 'mssql') {
        const pool = new mssql.ConnectionPool(buildMssqlConfig(conn));
        try {
          await pool.connect();
          const ver = await pool.request().query('SELECT @@VERSION AS version');
          const tablesRes = await pool.request().query(`
            SELECT TABLE_SCHEMA AS table_schema, TABLE_NAME AS table_name, TABLE_TYPE AS table_type
            FROM INFORMATION_SCHEMA.TABLES
            ORDER BY TABLE_SCHEMA, TABLE_NAME
          `);
          const rawVer = String(ver.recordset?.[0]?.version || 'Microsoft SQL Server');
          res.json({
            ok: true,
            latencyMs: Math.round(performance.now() - start),
            version: rawVer.split('\n')[0].trim(),
            tables: tablesRes.recordset
              .slice(0, 200)
              .map((r: Record<string, unknown>) => ({
                schema: String(r.table_schema || 'dbo'),
                name: String(r.table_name || ''),
                fullName:
                  String(r.table_schema || 'dbo').toLowerCase() === 'dbo'
                    ? String(r.table_name || '')
                    : `${r.table_schema}.${r.table_name}`,
                type: String(r.table_type || 'BASE TABLE'),
              })),
          });
        } finally {
          await pool.close().catch(() => {});
        }
        return;
      }

      if (conn.engine === 'clickhouse') {
        const ver = await clickhouseQuery(conn, 'SELECT version() AS version', true);
        const tables = await clickhouseQuery(
          conn,
          'SELECT name, engine FROM system.tables WHERE is_temporary = 0 ORDER BY name',
          true
        );
        res.json({
          ok: true,
          latencyMs: Math.round(performance.now() - start),
          version: `ClickHouse ${ver.json?.data?.[0]?.version || ''}`.trim(),
          tables: (tables.json?.data || []).slice(0, 200).map((r) => ({
            schema: conn.database?.trim() || 'default',
            name: String(r.name),
            fullName: String(r.name),
            type: String(r.engine || 'MergeTree'),
          })),
        });
        return;
      }

      if (conn.engine === 'supabase-rest') {
        if (!conn.apiUrl || !conn.apiKey) {
          res.status(400).json({ error: 'Supabase Project URL and Anon/Service Key are required' });
          return;
        }
        const baseUrl = conn.apiUrl.replace(/\/+$/, '');
        const specRes = await fetch(`${baseUrl}/rest/v1/`, {
          headers: {
            apikey: conn.apiKey,
            Authorization: `Bearer ${conn.apiKey}`,
            Accept: 'application/openapi+json',
          },
        });
        if (!specRes.ok) {
          throw new Error(`Supabase REST returned ${specRes.status}`);
        }
        const openapi = (await specRes.json()) as { paths?: Record<string, unknown> };
        const tables = Object.keys(openapi.paths || {})
          .filter((p) => p !== '/' && !p.startsWith('/rpc/'))
          .map((p) => p.replace(/^\//, ''))
          .map((name) => ({
            schema: 'public',
            name,
            fullName: name,
            type: 'REST Table',
          }));
        res.json({
          ok: true,
          latencyMs: Math.round(performance.now() - start),
          version: 'Supabase PostgREST',
          tables,
        });
        return;
      }

      if (conn.engine === 'firestore-rest') {
        const projectId = conn.projectId || conn.database;
        if (!projectId) {
          res.status(400).json({ error: 'Firebase Project ID is required' });
          return;
        }
        const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents:listCollectionIds`;
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (conn.apiKey) headers['x-goog-api-key'] = conn.apiKey;
        if (conn.authToken) headers['Authorization'] = `Bearer ${conn.authToken}`;

        const resp = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify({ pageSize: 50 }) });
        if (!resp.ok) {
          const text = await resp.text();
          throw new Error(`Firestore REST error (${resp.status}): ${text.slice(0, 200)}`);
        }
        const data = (await resp.json()) as { collectionIds?: string[] };
        res.json({
          ok: true,
          latencyMs: Math.round(performance.now() - start),
          version: `Firebase Firestore (${projectId})`,
          tables: (data.collectionIds || []).map((id) => ({
            schema: 'default',
            name: id,
            fullName: id,
            type: 'Firestore Collection',
          })),
        });
        return;
      }

      if (conn.engine === 'rest-json') {
        if (!conn.apiUrl) {
          res.status(400).json({ error: 'REST / JSON Endpoint URL is required' });
          return;
        }
        const parsed = new URL(conn.apiUrl);
        try {
          await assertHostNotPrivate(parsed.hostname);
        } catch (err) {
          res.status(403).json({ ok: false, error: err instanceof Error ? err.message : 'Blocked host' });
          return;
        }
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (conn.apiKey) headers['Authorization'] = `Bearer ${conn.apiKey}`;
        const resp = await fetch(parsed.toString(), { headers });
        if (!resp.ok) {
          throw new Error(`Endpoint returned ${resp.status} ${resp.statusText}`);
        }
        const data = await resp.json();
        const isArray = Array.isArray(data);
        const count = isArray
          ? data.length
          : Array.isArray((data as Record<string, unknown>).rows)
            ? ((data as Record<string, unknown>).rows as unknown[]).length
            : Array.isArray((data as Record<string, unknown>).data)
              ? ((data as Record<string, unknown>).data as unknown[]).length
              : 1;
        res.json({
          ok: true,
          latencyMs: Math.round(performance.now() - start),
          version: `HTTP JSON Feed (${count} records detected)`,
          tables: [{ schema: 'http', name: 'feed_data', fullName: 'feed_data', type: 'JSON API' }],
        });
        return;
      }

      res.status(400).json({ error: `Unsupported engine: ${conn.engine}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Connection failed';
      res.status(400).json({ ok: false, error: message });
    }
  });

  // Real-time Import from external database -> tabular JSON ready for DuckDB / Parquet
  app.post('/api/db/import', async (req, res) => {
    const { connection: conn, tableName, customQuery, limit = 5000 } = req.body as {
      connection: ConnectionPayload;
      tableName?: string;
      customQuery?: string;
      limit?: number;
    };

    const safeLimit = Math.min(Math.max(Number(limit) || 1000, 1), 50000);
    const start = performance.now();

    try {
      if (conn.engine === 'postgres') {
        const pool = buildPgPool(conn);
        try {
          const sql = customQuery?.trim()
            ? customQuery.trim()
            : `SELECT * FROM ${tableName?.includes('.') ? tableName.split('.').map((p) => `"${p.replace(/"/g, '')}"`).join('.') : `"${(tableName || '').replace(/"/g, '')}"`} LIMIT ${safeLimit}`;
          const result = await pool.query(sql);
          const normalized = normalizeRows(result.rows as Record<string, unknown>[]);
          res.json({
            ok: true,
            ...normalized,
            rowCount: normalized.rows.length,
            elapsedMs: Math.round(performance.now() - start),
          });
        } finally {
          await pool.end();
        }
        return;
      }

      if (conn.engine === 'mysql') {
        const connection = await buildMysqlConnection(conn);
        try {
          const sql = customQuery?.trim()
            ? customQuery.trim()
            : `SELECT * FROM \`${(tableName || '').replace(/`/g, '')}\` LIMIT ${safeLimit}`;
          const [rows] = await connection.query(sql);
          const normalized = normalizeRows(Array.isArray(rows) ? (rows as Record<string, unknown>[]) : []);
          res.json({
            ok: true,
            ...normalized,
            rowCount: normalized.rows.length,
            elapsedMs: Math.round(performance.now() - start),
          });
        } finally {
          await connection.end();
        }
        return;
      }

      if (conn.engine === 'libsql') {
        const client = buildLibsql(conn);
        try {
          const sql = customQuery?.trim()
            ? customQuery.trim()
            : `SELECT * FROM "${(tableName || '').replace(/"/g, '')}" LIMIT ${safeLimit}`;
          const result = await client.execute(sql);
          const rawRows = result.rows.map((r) => {
            const obj: Record<string, unknown> = {};
            result.columns.forEach((col, i) => {
              obj[col] = r[i];
            });
            return obj;
          });
          const normalized = normalizeRows(rawRows);
          res.json({
            ok: true,
            ...normalized,
            rowCount: normalized.rows.length,
            elapsedMs: Math.round(performance.now() - start),
          });
        } finally {
          client.close();
        }
        return;
      }

      if (conn.engine === 'mongodb') {
        if (!conn.connectionString) throw new Error('MongoDB connection string is required');
        if (!tableName) throw new Error('Collection name is required');
        const client = new MongoClient(conn.connectionString, { serverSelectionTimeoutMS: 8000 });
        try {
          await client.connect();
          const db = conn.database ? client.db(conn.database) : client.db();
          let filter: Record<string, unknown> = {};
          if (customQuery?.trim()) {
            filter = JSON.parse(customQuery.trim()) as Record<string, unknown>;
          }
          const docs = await db.collection(tableName).find(filter).limit(safeLimit).toArray();
          const normalized = normalizeRows(docs as unknown as Record<string, unknown>[]);
          res.json({
            ok: true,
            ...normalized,
            rowCount: normalized.rows.length,
            elapsedMs: Math.round(performance.now() - start),
          });
        } finally {
          await client.close();
        }
        return;
      }

      if (conn.engine === 'mssql') {
        if (!tableName && !customQuery?.trim()) {
          throw new Error('Table name is required');
        }
        const pool = new mssql.ConnectionPool(buildMssqlConfig(conn));
        try {
          await pool.connect();
          const sql = customQuery?.trim()
            ? customQuery.trim()
            : `SELECT TOP (${safeLimit}) * FROM ${qualifiedMssqlName(tableName || '')}`;
          const result = await pool.request().query(sql);
          const normalized = normalizeRows((result.recordset || []) as Record<string, unknown>[]);
          res.json({
            ok: true,
            ...normalized,
            rowCount: normalized.rows.length,
            elapsedMs: Math.round(performance.now() - start),
          });
        } finally {
          await pool.close().catch(() => {});
        }
        return;
      }

      if (conn.engine === 'clickhouse') {
        if (!tableName && !customQuery?.trim()) {
          throw new Error('Table name is required');
        }
        const sql = customQuery?.trim()
          ? customQuery.trim()
          : `SELECT * FROM ${qualifiedClickHouseName(tableName || '')} LIMIT ${safeLimit}`;
        const result = await clickhouseQuery(conn, sql, true);
        const normalized = normalizeRows(
          (result.json?.data || []).slice(0, safeLimit) as Record<string, unknown>[]
        );
        res.json({
          ok: true,
          ...normalized,
          rowCount: normalized.rows.length,
          elapsedMs: Math.round(performance.now() - start),
        });
        return;
      }

      if (conn.engine === 'supabase-rest') {
        if (!conn.apiUrl || !conn.apiKey) throw new Error('Supabase URL & Key required');
        if (!tableName) throw new Error('Table name required');
        const baseUrl = conn.apiUrl.replace(/\/+$/, '');
        const resp = await fetch(`${baseUrl}/rest/v1/${encodeURIComponent(tableName)}?select=*&limit=${safeLimit}`, {
          headers: {
            apikey: conn.apiKey,
            Authorization: `Bearer ${conn.apiKey}`,
          },
        });
        if (!resp.ok) throw new Error(`Supabase REST error ${resp.status}`);
        const json = (await resp.json()) as Record<string, unknown>[];
        const normalized = normalizeRows(Array.isArray(json) ? json : []);
        res.json({
          ok: true,
          ...normalized,
          rowCount: normalized.rows.length,
          elapsedMs: Math.round(performance.now() - start),
        });
        return;
      }

      if (conn.engine === 'firestore-rest') {
        const projectId = conn.projectId || conn.database;
        if (!projectId || !tableName) throw new Error('Project ID and Collection name required');
        const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${encodeURIComponent(tableName)}?pageSize=${Math.min(safeLimit, 300)}`;
        const headers: Record<string, string> = {};
        if (conn.apiKey) headers['x-goog-api-key'] = conn.apiKey;
        if (conn.authToken) headers['Authorization'] = `Bearer ${conn.authToken}`;
        const resp = await fetch(url, { headers });
        if (!resp.ok) throw new Error(`Firestore REST error ${resp.status}`);
        const data = (await resp.json()) as {
          documents?: Array<{ name: string; fields?: Record<string, Record<string, unknown>> }>;
        };
        const rawRows = (data.documents || []).map((doc) => {
          const row: Record<string, unknown> = { _doc_id: doc.name.split('/').pop() };
          for (const [k, v] of Object.entries(doc.fields || {})) {
            if ('stringValue' in v) row[k] = v.stringValue;
            else if ('integerValue' in v) row[k] = Number(v.integerValue);
            else if ('doubleValue' in v) row[k] = Number(v.doubleValue);
            else if ('booleanValue' in v) row[k] = Boolean(v.booleanValue);
            else if ('timestampValue' in v) row[k] = v.timestampValue;
            else row[k] = JSON.stringify(v);
          }
          return row;
        });
        const normalized = normalizeRows(rawRows);
        res.json({
          ok: true,
          ...normalized,
          rowCount: normalized.rows.length,
          elapsedMs: Math.round(performance.now() - start),
        });
        return;
      }

      if (conn.engine === 'rest-json') {
        if (!conn.apiUrl) throw new Error('API URL required');
        const parsed = new URL(conn.apiUrl);
        await assertHostNotPrivate(parsed.hostname);
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (conn.apiKey) headers['Authorization'] = `Bearer ${conn.apiKey}`;
        const resp = await fetch(parsed.toString(), { headers });
        if (!resp.ok) throw new Error(`HTTP error ${resp.status}`);
        const json = await resp.json();
        let arr: Record<string, unknown>[] = [];
        if (Array.isArray(json)) {
          arr = json;
        } else if (json && typeof json === 'object') {
          const obj = json as Record<string, unknown>;
          const candidate = obj.rows || obj.data || obj.results || obj.items || obj.records;
          if (Array.isArray(candidate)) {
            arr = candidate as Record<string, unknown>[];
          } else {
            arr = [obj];
          }
        }
        // Handle HuggingFace datasets-server row wrapper `{ row: { ... } }`
        if (arr.length > 0 && arr[0] && typeof arr[0] === 'object' && 'row' in arr[0] && typeof arr[0].row === 'object') {
          arr = arr.map((item) => item.row as Record<string, unknown>);
        }
        const normalized = normalizeRows(arr.slice(0, safeLimit));
        res.json({
          ok: true,
          ...normalized,
          rowCount: normalized.rows.length,
          elapsedMs: Math.round(performance.now() - start),
        });
        return;
      }

      res.status(400).json({ error: `Unsupported engine: ${conn.engine}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Import failed';
      res.status(400).json({ ok: false, error: message });
    }
  });

  // Real-time Export from Parquet / SQL result -> external database
  app.post('/api/db/export', async (req, res) => {
    const {
      connection: conn,
      targetTable,
      columns,
      rows,
      mode = 'append',
    } = req.body as {
      connection: ConnectionPayload;
      targetTable: string;
      columns: string[];
      rows: Record<string, unknown>[];
      mode?: 'append' | 'replace';
    };

    const start = performance.now();
    const safeTable = sanitizeIdentifier(targetTable || 'parquet_export');
    const safeCols = columns.map(sanitizeIdentifier);

    if (!rows || rows.length === 0) {
      res.status(400).json({ error: 'No rows provided to export' });
      return;
    }

    try {
      if (conn.engine === 'postgres') {
        const pool = buildPgPool(conn);
        try {
          if (mode === 'replace') {
            await pool.query(`DROP TABLE IF EXISTS "${safeTable}"`);
          }
          const colDefs = columns.map((orig, i) => {
            const sampleVals = rows.slice(0, 100).map((r) => r[orig]);
            return `"${safeCols[i]}" ${inferPgType(sampleVals)}`;
          });
          await pool.query(`CREATE TABLE IF NOT EXISTS "${safeTable}" (${colDefs.join(', ')})`);

          const chunkSize = 200;
          let inserted = 0;
          for (let i = 0; i < rows.length; i += chunkSize) {
            const chunk = rows.slice(i, i + chunkSize);
            const params: unknown[] = [];
            const placeholders: string[] = [];
            chunk.forEach((row, rIdx) => {
              const rowPh: string[] = [];
              columns.forEach((orig, cIdx) => {
                params.push(row[orig] === undefined ? null : row[orig]);
                rowPh.push(`$${rIdx * columns.length + cIdx + 1}`);
              });
              placeholders.push(`(${rowPh.join(', ')})`);
            });
            const colList = safeCols.map((c) => `"${c}"`).join(', ');
            await pool.query(
              `INSERT INTO "${safeTable}" (${colList}) VALUES ${placeholders.join(', ')}`,
              params
            );
            inserted += chunk.length;
          }
          res.json({
            ok: true,
            insertedRows: inserted,
            targetTable: safeTable,
            elapsedMs: Math.round(performance.now() - start),
          });
        } finally {
          await pool.end();
        }
        return;
      }

      if (conn.engine === 'mysql') {
        const connection = await buildMysqlConnection(conn);
        try {
          if (mode === 'replace') {
            await connection.query(`DROP TABLE IF EXISTS \`${safeTable}\``);
          }
          const colDefs = columns.map((orig, i) => {
            const sampleVals = rows.slice(0, 100).map((r) => r[orig]);
            return `\`${safeCols[i]}\` ${inferMysqlType(sampleVals)}`;
          });
          await connection.query(`CREATE TABLE IF NOT EXISTS \`${safeTable}\` (${colDefs.join(', ')})`);

          const chunkSize = 200;
          let inserted = 0;
          const colList = safeCols.map((c) => `\`${c}\``).join(', ');
          for (let i = 0; i < rows.length; i += chunkSize) {
            const chunk = rows.slice(i, i + chunkSize);
            const values = chunk.map((row) =>
              columns.map((orig) => (row[orig] === undefined ? null : row[orig]))
            );
            await connection.query(`INSERT INTO \`${safeTable}\` (${colList}) VALUES ?`, [values]);
            inserted += chunk.length;
          }
          res.json({
            ok: true,
            insertedRows: inserted,
            targetTable: safeTable,
            elapsedMs: Math.round(performance.now() - start),
          });
        } finally {
          await connection.end();
        }
        return;
      }

      if (conn.engine === 'libsql') {
        const client = buildLibsql(conn);
        try {
          if (mode === 'replace') {
            await client.execute(`DROP TABLE IF EXISTS "${safeTable}"`);
          }
          const colDefs = columns.map((orig, i) => {
            const sampleVals = rows.slice(0, 100).map((r) => r[orig]);
            return `"${safeCols[i]}" ${inferSqliteType(sampleVals)}`;
          });
          await client.execute(`CREATE TABLE IF NOT EXISTS "${safeTable}" (${colDefs.join(', ')})`);

          const colList = safeCols.map((c) => `"${c}"`).join(', ');
          const ph = safeCols.map(() => '?').join(', ');
          const statements = rows.map((row) => ({
            sql: `INSERT INTO "${safeTable}" (${colList}) VALUES (${ph})`,
            args: columns.map((orig) => {
              const v = row[orig];
              if (v === undefined || v === null) return null;
              if (typeof v === 'boolean') return v ? 1 : 0;
              if (typeof v === 'object') return JSON.stringify(v);
              return v as string | number;
            }),
          }));

          const chunkSize = 100;
          for (let i = 0; i < statements.length; i += chunkSize) {
            await client.batch(statements.slice(i, i + chunkSize), 'write');
          }
          res.json({
            ok: true,
            insertedRows: rows.length,
            targetTable: safeTable,
            elapsedMs: Math.round(performance.now() - start),
          });
        } finally {
          client.close();
        }
        return;
      }

      if (conn.engine === 'mongodb') {
        if (!conn.connectionString) throw new Error('MongoDB connection string is required');
        const client = new MongoClient(conn.connectionString, { serverSelectionTimeoutMS: 8000 });
        try {
          await client.connect();
          const db = conn.database ? client.db(conn.database) : client.db();
          const collection = db.collection(safeTable);
          if (mode === 'replace') {
            await collection.deleteMany({});
          }
          const docs = rows.map((r) => {
            const copy = { ...r };
            delete copy._id;
            return copy;
          });
          const result = await collection.insertMany(docs);
          res.json({
            ok: true,
            insertedRows: result.insertedCount,
            targetTable: safeTable,
            elapsedMs: Math.round(performance.now() - start),
          });
        } finally {
          await client.close();
        }
        return;
      }

      if (conn.engine === 'mssql') {
        const pool = new mssql.ConnectionPool(buildMssqlConfig(conn));
        try {
          await pool.connect();
          if (mode === 'replace') {
            await pool.request().query(`IF OBJECT_ID(N'${safeTable}', 'U') IS NOT NULL DROP TABLE ${qualifiedMssqlName(safeTable)}`);
          }
          const colDefs = columns.map((orig, i) => {
            const sampleVals = rows.slice(0, 100).map((r) => r[orig]);
            return `${bracketIdent(safeCols[i])} ${inferMssqlType(sampleVals)} NULL`;
          });
          await pool.request().query(
            `IF OBJECT_ID(N'${safeTable}', 'U') IS NULL CREATE TABLE ${qualifiedMssqlName(safeTable)} (${colDefs.join(', ')})`
          );

          const chunkSize = 200;
          let inserted = 0;
          const colList = safeCols.map(bracketIdent).join(', ');
          for (let i = 0; i < rows.length; i += chunkSize) {
            const chunk = rows.slice(i, i + chunkSize);
            const req = pool.request();
            const placeholders = chunk.map((row, rIdx) => {
              const rowParams: string[] = [];
              columns.forEach((orig, cIdx) => {
                const paramName = `p${rIdx}_${cIdx}`;
                const v = row[orig];
                req.input(paramName, v === undefined ? null : (v as string | number | boolean | Date | null));
                rowParams.push(`@${paramName}`);
              });
              return `(${rowParams.join(', ')})`;
            });
            await req.query(
              `INSERT INTO ${qualifiedMssqlName(safeTable)} (${colList}) VALUES ${placeholders.join(', ')}`
            );
            inserted += chunk.length;
          }
          res.json({
            ok: true,
            insertedRows: inserted,
            targetTable: safeTable,
            elapsedMs: Math.round(performance.now() - start),
          });
        } finally {
          await pool.close().catch(() => {});
        }
        return;
      }

      if (conn.engine === 'clickhouse') {
        const target = qualifiedClickHouseName(safeTable);
        if (mode === 'replace') {
          await clickhouseQuery(conn, `DROP TABLE IF EXISTS ${target}`);
        }
        const colDefs = columns.map((orig, i) => {
          const sampleVals = rows.slice(0, 100).map((r) => r[orig]);
          return `${backtickIdent(safeCols[i])} ${inferClickHouseType(sampleVals)}`;
        });
        await clickhouseQuery(
          conn,
          `CREATE TABLE IF NOT EXISTS ${target} (${colDefs.join(', ')}) ENGINE = MergeTree ORDER BY tuple()`
        );

        const colList = safeCols.map(backtickIdent).join(', ');
        const chunkSize = 500;
        for (let i = 0; i < rows.length; i += chunkSize) {
          const chunk = rows.slice(i, i + chunkSize);
          const lines = chunk.map((row) => {
            const obj: Record<string, unknown> = {};
            columns.forEach((orig, cIdx) => {
              const v = row[orig];
              if (v === undefined || v === null) {
                obj[safeCols[cIdx]] = null;
              } else if (typeof v === 'boolean') {
                obj[safeCols[cIdx]] = v ? 1 : 0;
              } else {
                obj[safeCols[cIdx]] = v;
              }
            });
            return JSON.stringify(obj);
          });
          await clickhouseQuery(conn, `INSERT INTO ${target} (${colList}) FORMAT JSONEachRow\n${lines.join('\n')}`);
        }
        res.json({
          ok: true,
          insertedRows: rows.length,
          targetTable: safeTable,
          elapsedMs: Math.round(performance.now() - start),
        });
        return;
      }

      if (conn.engine === 'supabase-rest') {
        if (!conn.apiUrl || !conn.apiKey) throw new Error('Supabase URL & Key required');
        const baseUrl = conn.apiUrl.replace(/\/+$/, '');
        const resp = await fetch(`${baseUrl}/rest/v1/${encodeURIComponent(safeTable)}`, {
          method: 'POST',
          headers: {
            apikey: conn.apiKey,
            Authorization: `Bearer ${conn.apiKey}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify(rows),
        });
        if (!resp.ok) {
          const text = await resp.text();
          throw new Error(`Supabase REST export error (${resp.status}): ${text.slice(0, 200)}`);
        }
        res.json({
          ok: true,
          insertedRows: rows.length,
          targetTable: safeTable,
          elapsedMs: Math.round(performance.now() - start),
        });
        return;
      }

      res.status(400).json({ error: `Export not supported for engine: ${conn.engine}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Export failed';
      res.status(400).json({ ok: false, error: message });
    }
  });

  // --------------------------------------------------------------------------
  // Universal REST API Gateway & Webhook Ingest (/api/v1/*)
  // --------------------------------------------------------------------------
  interface StoredApiKey {
    id: string;
    label: string;
    prefix: string;
    hash: string;
    createdAt: string;
  }

  async function loadApiKeys(): Promise<StoredApiKey[]> {
    try {
      const raw = await fs.readFile(API_KEYS_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async function saveApiKeys(keys: StoredApiKey[]): Promise<void> {
    await ensureVaultDir();
    await writeFileAtomic(API_KEYS_FILE, JSON.stringify(keys, null, 2));
  }

  function hashApiKey(rawKey: string): string {
    return crypto.createHash('sha256').update(rawKey).digest('hex');
  }

  function isLoopbackRequest(req: express.Request): boolean {
    const remote = (req.socket?.remoteAddress || '').toLowerCase();
    return (
      remote === '127.0.0.1' ||
      remote === '::1' ||
      remote === '::ffff:127.0.0.1' ||
      remote.startsWith('::ffff:127.')
    );
  }

  async function checkGatewayAuth(req: express.Request): Promise<{ allowed: boolean; mode: 'open' | 'keyed' }> {
    const keys = await loadApiKeys();
    if (keys.length === 0) return { allowed: true, mode: 'open' };
    // The built-in UI may use the internal bypass, but only from the host machine itself.
    if (req.headers['x-internal-ui'] === 'true' && isLoopbackRequest(req)) {
      return { allowed: true, mode: 'keyed' };
    }

    const headerKey =
      String(req.headers['x-api-key'] || '').trim() ||
      String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim() ||
      String(req.query.api_key || '').trim();

    if (!headerKey) return { allowed: false, mode: 'keyed' };
    const incomingHash = hashApiKey(headerKey);
    const valid = keys.some((k) => k.hash === incomingHash);
    return { allowed: valid, mode: 'keyed' };
  }

  function sanitizeJsValue(v: unknown): unknown {
    if (typeof v === 'bigint') {
      if (v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER)) {
        return Number(v);
      }
      return v.toString();
    }
    if (v instanceof Date) return v.toISOString();
    if (v instanceof Uint8Array) return Buffer.from(v).toString('base64');
    return v;
  }

  async function readVaultParquet(tableName: string): Promise<{
    fileName: string;
    columns: string[];
    rows: Record<string, unknown>[];
    numRows: number;
  }> {
    const safeName = safeParquetFileName(tableName);
    const fullPath = path.join(PARQUET_VAULT_DIR, safeName);
    const buf = await fs.readFile(fullPath);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const asyncBuf = {
      byteLength: ab.byteLength,
      slice(start: number, end?: number) {
        return ab.slice(start, end);
      },
    };
    const meta = await parquetMetadataAsync(asyncBuf);
    const rawObjects = await parquetReadObjects({ file: asyncBuf, compressors });
    const colSet = new Set<string>();
    const rows = rawObjects.map((obj) => {
      const clean: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        colSet.add(k);
        clean[k] = sanitizeJsValue(v);
      }
      return clean;
    });
    return {
      fileName: safeName,
      columns: Array.from(colSet),
      rows,
      numRows: Number(meta.num_rows || rows.length),
    };
  }

  async function writeVaultParquet(
    tableName: string,
    rows: Record<string, unknown>[]
  ): Promise<{ fileName: string; totalRows: number; sizeBytes: number }> {
    await ensureVaultDir();
    const safeName = safeParquetFileName(tableName);
    const fullPath = path.join(PARQUET_VAULT_DIR, safeName);
    const normalized = normalizeRows(rows);
    const cols = normalized.columns.length > 0 ? normalized.columns : ['payload'];
    const mixedStringCols = new Set<string>();
    for (const c of cols) {
      const typesSeen = new Set<string>();
      for (const r of normalized.rows) {
        const val = r[c];
        if (val !== null && val !== undefined) {
          typesSeen.add(typeof val);
          if (typesSeen.size > 1) {
            mixedStringCols.add(c);
            break;
          }
        }
      }
    }

    const safeRows = normalized.rows.map((r) => {
      const out: Record<string, unknown> = {};
      for (const c of cols) {
        const val = r[c];
        if (val === undefined || val === null) {
          out[c] = null;
        } else if (mixedStringCols.has(c)) {
          out[c] = String(val);
        } else {
          out[c] = val;
        }
      }
      return out;
    });

    const columnsSpec = cols.map((name) => ({ name, nullable: true }));
    const writer = new ByteWriter();
    await parquetWriteRows({
      writer,
      rows: safeRows,
      columns: columnsSpec,
      codec: 'SNAPPY',
    });
    writer.finish();
    const outBytes = writer.getBytes();
    await writeFileAtomic(fullPath, Buffer.from(outBytes));
    return {
      fileName: safeName,
      totalRows: safeRows.length,
      sizeBytes: outBytes.byteLength,
    };
  }

  // Key management is restricted to requests originating from this machine (the built-in UI).
  const requireLoopbackForKeys = (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (!isLoopbackRequest(req)) {
      res.status(403).json({ ok: false, error: 'API key management is only allowed from the host machine' });
      return;
    }
    next();
  };

  app.get('/api/v1/keys', requireLoopbackForKeys, async (_req, res) => {
    const keys = await loadApiKeys();
    res.json({
      ok: true,
      mode: keys.length > 0 ? 'keyed' : 'open',
      keys: keys.map((k) => ({
        id: k.id,
        label: k.label,
        prefix: k.prefix,
        createdAt: k.createdAt,
      })),
    });
  });

  app.post('/api/v1/keys', requireLoopbackForKeys, async (req, res) => {
    try {
      const label = String(req.body?.label || 'External App Key').trim().slice(0, 60);
      const rawKey = `pfk_${crypto.randomBytes(20).toString('hex')}`;
      const newEntry: StoredApiKey = {
        id: `key_${Date.now()}`,
        label,
        prefix: `${rawKey.slice(0, 10)}...${rawKey.slice(-4)}`,
        hash: hashApiKey(rawKey),
        createdAt: new Date().toISOString(),
      };
      await withResourceLock('.api_keys', async () => {
        const current = await loadApiKeys();
        current.unshift(newEntry);
        await saveApiKeys(current);
      });
      res.json({
        ok: true,
        apiKey: rawKey,
        record: {
          id: newEntry.id,
          label: newEntry.label,
          prefix: newEntry.prefix,
          createdAt: newEntry.createdAt,
        },
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to create API key' });
    }
  });

  app.delete('/api/v1/keys/:id', requireLoopbackForKeys, async (req, res) => {
    try {
      const keys = await loadApiKeys();
      const filtered = keys.filter((k) => k.id !== req.params.id);
      await saveApiKeys(filtered);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to revoke API key' });
    }
  });

  app.get('/api/v1/tables', async (req, res) => {
    const auth = await checkGatewayAuth(req);
    if (!auth.allowed) {
      res.status(401).json({ ok: false, error: 'Invalid or missing API key (x-api-key or Bearer)' });
      return;
    }
    try {
      await ensureVaultDir();
      const entries = await fs.readdir(PARQUET_VAULT_DIR, { withFileTypes: true });
      const tables = await Promise.all(
        entries
          .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.parquet'))
          .map(async (e) => {
            const tableName = e.name.replace(/\.parquet$/i, '');
            const stat = await fs.stat(path.join(PARQUET_VAULT_DIR, e.name));
            try {
              const data = await readVaultParquet(tableName);
              return {
                tableName,
                fileName: e.name,
                rowCount: data.numRows,
                columns: data.columns,
                sizeBytes: stat.size,
                updatedAt: stat.mtime.toISOString(),
              };
            } catch {
              return {
                tableName,
                fileName: e.name,
                rowCount: 0,
                columns: [],
                sizeBytes: stat.size,
                updatedAt: stat.mtime.toISOString(),
              };
            }
          })
      );
      res.json({ ok: true, authMode: auth.mode, tables });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to list tables' });
    }
  });

  app.get('/api/v1/tables/:table', async (req, res) => {
    const auth = await checkGatewayAuth(req);
    if (!auth.allowed) {
      res.status(401).json({ ok: false, error: 'Invalid or missing API key' });
      return;
    }
    try {
      const data = await readVaultParquet(req.params.table);
      const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 10000);
      const offset = Math.max(Number(req.query.offset) || 0, 0);
      const search = String(req.query.search || '').trim().toLowerCase();
      const format = String(req.query.format || 'json').toLowerCase();

      let rows = data.rows;
      if (search) {
        rows = rows.filter((r) =>
          Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(search))
        );
      }
      const totalMatched = rows.length;
      const sliced = rows.slice(offset, offset + limit);

      if (format === 'csv') {
        const escapeCsv = (val: unknown) => {
          if (val === null || val === undefined) return '';
          const s = String(val);
          return s.includes(',') || s.includes('"') || s.includes('\n')
            ? `"${s.replace(/"/g, '""')}"`
            : s;
        };
        const header = data.columns.map(escapeCsv).join(',');
        const lines = sliced.map((r) => data.columns.map((c) => escapeCsv(r[c])).join(','));
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.send([header, ...lines].join('\n'));
        return;
      }

      res.json({
        ok: true,
        table: req.params.table,
        totalRows: data.numRows,
        matchedRows: totalMatched,
        limit,
        offset,
        columns: data.columns,
        rows: sliced,
      });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        res.status(404).json({ ok: false, error: `Parquet table "${req.params.table}" not found` });
      } else {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to read Parquet table',
        });
      }
    }
  });

  app.get('/api/v1/tables/:table/parquet', async (req, res) => {
    const auth = await checkGatewayAuth(req);
    if (!auth.allowed) {
      res.status(401).json({ ok: false, error: 'Invalid or missing API key' });
      return;
    }
    try {
      const safeName = safeParquetFileName(req.params.table);
      const buffer = await fs.readFile(path.join(PARQUET_VAULT_DIR, safeName));
      res.setHeader('Content-Type', 'application/vnd.apache.parquet');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.send(buffer);
    } catch {
      res.status(404).json({ ok: false, error: 'Parquet file not found' });
    }
  });

  const handleAppendOrIngest = async (req: express.Request, res: express.Response) => {
    const auth = await checkGatewayAuth(req);
    if (!auth.allowed) {
      res.status(401).json({ ok: false, error: 'Invalid or missing API key' });
      return;
    }
    try {
      const tableName = req.params.table;
      const body = req.body;
      let incoming: Record<string, unknown>[] = [];
      if (Array.isArray(body)) {
        incoming = body as Record<string, unknown>[];
      } else if (body && Array.isArray(body.rows)) {
        incoming = body.rows as Record<string, unknown>[];
      } else if (body && typeof body === 'object') {
        incoming = [{ ...body, _ingested_at: new Date().toISOString() }];
      }

      if (incoming.length === 0) {
        res.status(400).json({ ok: false, error: 'Provide a JSON object or array of rows to ingest' });
        return;
      }

      let existingRows: Record<string, unknown>[] = [];
      const written = await withResourceLock(safeParquetFileName(tableName), async () => {
        try {
          const existing = await readVaultParquet(tableName);
          existingRows = existing.rows;
        } catch {
          // Table does not exist yet; creating a brand new Parquet table
        }

        const combined = [...existingRows, ...incoming];
        return writeVaultParquet(tableName, combined);
      });

      res.json({
        ok: true,
        table: tableName,
        fileName: written.fileName,
        appendedRows: incoming.length,
        totalRows: written.totalRows,
        sizeBytes: written.sizeBytes,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to append rows into Parquet table',
      });
    }
  };

  app.post('/api/v1/tables/:table/append', handleAppendOrIngest);
  app.post('/api/v1/ingest/:table', handleAppendOrIngest);

  // --------------------------------------------------------------------------
  // Native S3-Compatible Object Storage Browser (Cloudflare R2, Backblaze B2, AWS S3, Storj, MinIO)
  // --------------------------------------------------------------------------
  interface S3Payload {
    endpoint?: string;
    region?: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
    prefix?: string;
    key?: string;
    tableName?: string;
  }

  function createS3(cfg: S3Payload): S3Client {
    if (!cfg.accessKeyId || !cfg.secretAccessKey || !cfg.bucket) {
      throw new Error('Bucket name, Access Key ID, and Secret Access Key are required');
    }
    const cleanEndpoint = cfg.endpoint?.trim();
    return new S3Client({
      region: cfg.region?.trim() || 'auto',
      endpoint: cleanEndpoint || undefined,
      forcePathStyle: Boolean(cleanEndpoint),
      credentials: {
        accessKeyId: cfg.accessKeyId.trim(),
        secretAccessKey: cfg.secretAccessKey.trim(),
      },
    });
  }

  app.post('/api/s3/list', async (req, res) => {
    const cfg = req.body as S3Payload;
    try {
      const client = createS3(cfg);
      const out = await client.send(
        new ListObjectsV2Command({
          Bucket: cfg.bucket.trim(),
          Prefix: cfg.prefix?.trim() || undefined,
          MaxKeys: 200,
        })
      );
      const objects = (out.Contents || [])
        .filter((o) => o.Key && !o.Key.endsWith('/'))
        .map((o) => ({
          key: o.Key!,
          sizeBytes: Number(o.Size || 0),
          lastModified: o.LastModified?.toISOString() || '',
        }));
      res.json({ ok: true, objects });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to list S3 bucket objects',
      });
    }
  });

  app.post('/api/s3/pull', async (req, res) => {
    const cfg = req.body as S3Payload;
    try {
      if (!cfg.key) throw new Error('Object key is required');
      const client = createS3(cfg);
      const out = await client.send(
        new GetObjectCommand({
          Bucket: cfg.bucket.trim(),
          Key: cfg.key,
        })
      );
      if (!out.Body) throw new Error('Empty S3 object body');
      const bytes = await out.Body.transformToByteArray();
      const buffer = Buffer.from(bytes);
      res.setHeader('Content-Type', out.ContentType || 'application/octet-stream');
      res.setHeader('Content-Length', String(buffer.byteLength));
      res.send(buffer);
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to download S3 object',
      });
    }
  });

  app.post('/api/s3/push', async (req, res) => {
    const cfg = req.body as S3Payload;
    try {
      if (!cfg.tableName) throw new Error('Local Parquet table name is required');
      const safeName = safeParquetFileName(cfg.tableName);
      const fileBytes = await fs.readFile(path.join(PARQUET_VAULT_DIR, safeName));
      const targetKey = cfg.key?.trim() || safeName;
      const client = createS3(cfg);
      await client.send(
        new PutObjectCommand({
          Bucket: cfg.bucket.trim(),
          Key: targetKey,
          Body: fileBytes,
          ContentType: 'application/vnd.apache.parquet',
        })
      );
      res.json({
        ok: true,
        bucket: cfg.bucket.trim(),
        key: targetKey,
        sizeBytes: fileBytes.byteLength,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to upload .parquet to S3 bucket',
      });
    }
  });

  // Unknown /api routes return JSON instead of falling through to the SPA HTML.
  app.use('/api', (_req, res) => {
    res.status(404).json({ ok: false, error: 'Unknown API route' });
  });

  // JSON error responses for /api (malformed JSON body, payload too large, ...)
  app.use(
    '/api',
    (
      err: Error & { status?: number; statusCode?: number },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      if (res.headersSent) return;
      const status = err.status || err.statusCode || 500;
      res.status(status).json({ ok: false, error: err.message || 'Internal API error' });
    }
  );

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Parquet Universal Database Bridge listening on http://0.0.0.0:${PORT}`);
  });

  // Graceful shutdown: release the port on Ctrl+C / process managers instead of
  // leaving a stale listener behind after a restart.
  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down...`);
    const forceExit = setTimeout(() => process.exit(1), 5000);
    forceExit.unref();
    httpServer.close(() => process.exit(0));
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
