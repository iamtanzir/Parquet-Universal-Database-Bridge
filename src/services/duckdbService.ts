import * as duckdb from '@duckdb/duckdb-wasm';
import duckdb_wasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import mvp_worker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import duckdb_wasm_eh from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import eh_worker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import { ColumnSchema, ColumnSummaryStat, QueryResult } from '../types/parquet';

let dbInstance: duckdb.AsyncDuckDB | null = null;
let dbInitPromise: Promise<duckdb.AsyncDuckDB> | null = null;

function convertArrowValue(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (typeof val === 'bigint') {
    if (val >= BigInt(Number.MIN_SAFE_INTEGER) && val <= BigInt(Number.MAX_SAFE_INTEGER)) {
      return Number(val);
    }
    return val.toString();
  }
  if (val instanceof Date) {
    return val.toISOString();
  }
  if (val instanceof Uint8Array) {
    return `[Binary ${val.byteLength}B]`;
  }
  if (typeof val === 'object') {
    if (Array.isArray(val)) return val.map(convertArrowValue);
    try {
      return JSON.stringify(val, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    } catch {
      return String(val);
    }
  }
  return val;
}

export function sanitizeTableName(raw: string): string {
  const base = raw
    .replace(/\.(parquet|pq|csv|json|ndjson|tsv|xlsx|xls|ods|sqlite|sqlite3|db)$/i, '')
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/^_+/, '');
  if (!base) return 'dataset_table';
  if (/^[0-9]/.test(base)) return `t_${base}`;
  return base.toLowerCase();
}

function uniqueVfsSuffix(): string {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export async function getDuckDB(): Promise<duckdb.AsyncDuckDB> {
  if (dbInstance) return dbInstance;
  if (dbInitPromise) return dbInitPromise;

  dbInitPromise = (async () => {
    const MANUAL_BUNDLES: duckdb.DuckDBBundles = {
      mvp: {
        mainModule: duckdb_wasm,
        mainWorker: mvp_worker,
      },
      eh: {
        mainModule: duckdb_wasm_eh,
        mainWorker: eh_worker,
      },
    };
    const bundle = await duckdb.selectBundle(MANUAL_BUNDLES);
    const worker = new Worker(bundle.mainWorker!);
    const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
    const db = new duckdb.AsyncDuckDB(logger, worker);
    await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
    dbInstance = db;
    return db;
  })();

  return dbInitPromise;
}

function convertTemporalValue(val: bigint | number): string {
  const n = Number(val);
  if (!Number.isFinite(n)) return String(val);
  const abs = Math.abs(n);
  // duckdb-wasm may hand back epoch days, seconds or milliseconds depending on the arrow type
  const ms = abs > 1e12 ? n : abs > 1e9 ? n * 1000 : n * 86_400_000;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? String(val) : d.toISOString();
}

export async function runSqlQuery(sql: string): Promise<QueryResult> {
  const db = await getDuckDB();
  const conn = await db.connect();
  const start = performance.now();
  try {
    const table = await conn.query(sql);
    const elapsedMs = Math.round(performance.now() - start);
    const fields = table.schema.fields;
    const columns = fields.map((f) => f.name);
    const columnTypes: Record<string, string> = {};
    const temporalCols = new Set<string>();
    fields.forEach((f) => {
      const typeStr = String(f.type);
      columnTypes[f.name] = typeStr;
      if (/date|time/i.test(typeStr)) {
        temporalCols.add(f.name);
      }
    });

    const rawRows = table.toArray();
    const rows: Record<string, unknown>[] = rawRows.map((rowObj) => {
      const jsonRow = typeof rowObj.toJSON === 'function' ? rowObj.toJSON() : rowObj;
      const out: Record<string, unknown> = {};
      for (const col of columns) {
        const cell = (jsonRow as Record<string, unknown>)[col];
        if (
          temporalCols.has(col) &&
          (typeof cell === 'bigint' || typeof cell === 'number')
        ) {
          out[col] = convertTemporalValue(cell);
          continue;
        }
        out[col] = convertArrowValue(cell);
      }
      return out;
    });

    return {
      columns,
      columnTypes,
      rows,
      rowCount: rows.length,
      elapsedMs,
      sql,
    };
  } finally {
    await conn.close();
  }
}

export async function registerParquetBytes(
  fileName: string,
  bytes: Uint8Array,
  preferredTableName?: string
): Promise<{
  tableName: string;
  rowCount: number;
  columns: ColumnSchema[];
}> {
  const db = await getDuckDB();
  const tableName = sanitizeTableName(preferredTableName || fileName);
  const vfsName = `${tableName}_${uniqueVfsSuffix()}.parquet`;
  await db.registerFileBuffer(vfsName, bytes);

  const conn = await db.connect();
  try {
    await conn.query(
      `CREATE OR REPLACE TABLE "${tableName}" AS SELECT * FROM read_parquet('${vfsName}')`
    );
    const countRes = await conn.query(`SELECT COUNT(*)::BIGINT AS cnt FROM "${tableName}"`);
    const rowCount = Number(countRes.toArray()[0]?.cnt ?? 0);

    const descRes = await conn.query(`DESCRIBE "${tableName}"`);
    const columns: ColumnSchema[] = descRes.toArray().map((r) => ({
      name: String(r.column_name),
      type: String(r.column_type),
      nullable: String(r.null) === 'YES',
    }));

    return { tableName, rowCount, columns };
  } finally {
    await conn.close();
    try {
      await db.dropFile(vfsName);
    } catch {
      // ignore cleanup errors
    }
  }
}

export async function registerCsvBytes(
  fileName: string,
  bytes: Uint8Array,
  preferredTableName?: string
): Promise<{
  tableName: string;
  rowCount: number;
  columns: ColumnSchema[];
}> {
  const db = await getDuckDB();
  const tableName = sanitizeTableName(preferredTableName || fileName);
  const vfsName = `${tableName}_${uniqueVfsSuffix()}.csv`;
  await db.registerFileBuffer(vfsName, bytes);

  const conn = await db.connect();
  try {
    await conn.query(
      `CREATE OR REPLACE TABLE "${tableName}" AS SELECT * FROM read_csv_auto('${vfsName}', header=true)`
    );
    const countRes = await conn.query(`SELECT COUNT(*)::BIGINT AS cnt FROM "${tableName}"`);
    const rowCount = Number(countRes.toArray()[0]?.cnt ?? 0);

    const descRes = await conn.query(`DESCRIBE "${tableName}"`);
    const columns: ColumnSchema[] = descRes.toArray().map((r) => ({
      name: String(r.column_name),
      type: String(r.column_type),
      nullable: String(r.null) === 'YES',
    }));

    return { tableName, rowCount, columns };
  } finally {
    await conn.close();
    try {
      await db.dropFile(vfsName);
    } catch {
      // ignore
    }
  }
}

export async function registerJsonRowsAsTable(
  tableNameInput: string,
  rows: Record<string, unknown>[]
): Promise<{
  tableName: string;
  rowCount: number;
  columns: ColumnSchema[];
  parquetBytes: Uint8Array;
}> {
  const db = await getDuckDB();
  const tableName = sanitizeTableName(tableNameInput);
  const vfsJson = `${tableName}_${uniqueVfsSuffix()}.json`;
  const encoder = new TextEncoder();
  const safeJson = JSON.stringify(
    rows.length > 0 ? rows : [{ empty: true }],
    (_k, v) => (typeof v === 'bigint' ? v.toString() : v)
  );
  await db.registerFileBuffer(vfsJson, encoder.encode(safeJson));

  const conn = await db.connect();
  try {
    if (rows.length === 0) {
      await conn.query(`CREATE OR REPLACE TABLE "${tableName}" (id INTEGER)`);
    } else {
      await conn.query(
        `CREATE OR REPLACE TABLE "${tableName}" AS SELECT * FROM read_json_auto('${vfsJson}')`
      );
    }

    const countRes = await conn.query(`SELECT COUNT(*)::BIGINT AS cnt FROM "${tableName}"`);
    const rowCount = Number(countRes.toArray()[0]?.cnt ?? 0);

    const descRes = await conn.query(`DESCRIBE "${tableName}"`);
    const columns: ColumnSchema[] = descRes.toArray().map((r) => ({
      name: String(r.column_name),
      type: String(r.column_type),
      nullable: String(r.null) === 'YES',
    }));

    const parquetBytes = await exportQueryToParquetBytes(`SELECT * FROM "${tableName}"`);
    return { tableName, rowCount, columns, parquetBytes };
  } finally {
    await conn.close();
    try {
      await db.dropFile(vfsJson);
    } catch {
      // ignore
    }
  }
}

export async function exportQueryToParquetBytes(sql: string): Promise<Uint8Array> {
  const db = await getDuckDB();
  const conn = await db.connect();
  const outName = `export_${uniqueVfsSuffix()}.parquet`;
  const cleanedSql = sql.trim().replace(/;+$/, '');
  try {
    await conn.query(
      `COPY (${cleanedSql}) TO '${outName}' (FORMAT PARQUET, COMPRESSION ZSTD)`
    );
    const buffer = await db.copyFileToBuffer(outName);
    return new Uint8Array(buffer);
  } finally {
    await conn.close();
    try {
      await db.dropFile(outName);
    } catch {
      // ignore
    }
  }
}

export async function fetchTablePage(
  tableName: string,
  page: number,
  pageSize: number,
  sortCol?: string,
  sortDir: 'ASC' | 'DESC' = 'ASC',
  searchFilter?: string,
  columns?: string[]
): Promise<{ rows: Record<string, unknown>[]; totalFiltered: number }> {
  const offset = Math.max(0, (page - 1) * pageSize);
  let whereClause = '';
  if (searchFilter && searchFilter.trim() && columns && columns.length > 0) {
    const escaped = searchFilter.trim().replace(/'/g, "''");
    const predicates = columns.map(
      (c) => `CAST("${c.replace(/"/g, '""')}" AS VARCHAR) ILIKE '%${escaped}%'`
    );
    whereClause = `WHERE ${predicates.join(' OR ')}`;
  }

  const orderClause = sortCol
    ? `ORDER BY "${sortCol.replace(/"/g, '""')}" ${sortDir} NULLS LAST`
    : '';

  const safeTable = tableName.replace(/"/g, '""');
  const countRes = await runSqlQuery(
    `SELECT COUNT(*)::BIGINT AS cnt FROM "${safeTable}" ${whereClause}`
  );
  const totalFiltered = Number(countRes.rows[0]?.cnt ?? 0);

  const pageRes = await runSqlQuery(
    `SELECT * FROM "${safeTable}" ${whereClause} ${orderClause} LIMIT ${pageSize} OFFSET ${offset}`
  );

  return { rows: pageRes.rows, totalFiltered };
}

export async function summarizeTable(tableName: string): Promise<ColumnSummaryStat[]> {
  const res = await runSqlQuery(`SUMMARIZE "${tableName}"`);
  return res.rows.map((r) => ({
    column_name: String(r.column_name ?? ''),
    column_type: String(r.column_type ?? ''),
    min: r.min !== null && r.min !== undefined ? String(r.min) : '—',
    max: r.max !== null && r.max !== undefined ? String(r.max) : '—',
    approx_unique: String(r.approx_unique ?? '—'),
    avg: r.avg !== null && r.avg !== undefined ? Number(r.avg).toFixed(2) : '—',
    std: r.std !== null && r.std !== undefined ? Number(r.std).toFixed(2) : '—',
    q25: r.q25 !== null && r.q25 !== undefined ? String(r.q25) : '—',
    q50: r.q50 !== null && r.q50 !== undefined ? String(r.q50) : '—',
    q75: r.q75 !== null && r.q75 !== undefined ? String(r.q75) : '—',
    count: String(r.count ?? '0'),
    null_percentage: String(r.null_percentage ?? '0%'),
  }));
}

export async function dropTable(tableName: string): Promise<void> {
  await runSqlQuery(`DROP TABLE IF EXISTS "${tableName}"`);
}
