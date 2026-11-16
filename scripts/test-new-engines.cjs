// End-to-end checks for the new database engines against the running dev server.
const BASE = 'http://127.0.0.1:3000';
const dbPath = 'C:/Users/User/Documents/GitHub/Parquet-Universal-Database-Bridge/test_bridge.db';
const libsqlUrl = `file:///${dbPath.split('\\').join('/')}`;

async function post(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

(async () => {
  const out = {};

  // 1. Real database FILE read via LibSQL/SQLite driver (offline)
  out.libsqlTest = await post('/api/db/test', { engine: 'libsql', connectionString: libsqlUrl });
  out.libsqlImport = await post('/api/db/import', {
    connection: { engine: 'libsql', connectionString: libsqlUrl },
    tableName: 'products',
    limit: 50,
  });

  // 2. ClickHouse through its HTTP interface (mock server on 8124)
  const ch = { engine: 'clickhouse', apiUrl: 'http://127.0.0.1:8124', database: 'default', username: 'default', password: '' };
  out.clickhouseTest = await post('/api/db/test', ch);
  out.clickhouseImport = await post('/api/db/import', { connection: ch, tableName: 'events', limit: 10 });
  out.clickhouseExport = await post('/api/db/export', {
    connection: ch,
    targetTable: 'parquet_export',
    columns: ['id', 'event', 'amount'],
    rows: [
      { id: 1, event: 'click', amount: 10.5 },
      { id: 2, event: 'view', amount: 3.25 },
      { id: 3, event: 'purchase', amount: 99.99 },
    ],
    mode: 'replace',
  });

  // 3. MS SQL Server (no server here — expect a connection-level error, NOT "Unsupported engine")
  out.mssqlTest = await post('/api/db/test', { engine: 'mssql', host: '127.0.0.1', port: 1499, database: 'master', username: 'sa', password: 'nope' });
  out.mssqlImport = await post('/api/db/import', {
    connection: { engine: 'mssql', host: '127.0.0.1', port: 1499, database: 'master', username: 'sa', password: 'nope' },
    tableName: 'products',
    limit: 10,
  });

  // 4. Sanity: unknown engine still handled
  out.unknownEngine = await post('/api/db/test', { engine: 'definitely-not-real' });

  console.log(JSON.stringify(out, null, 2));
})().catch((e) => {
  console.error('FAILED:', e);
  process.exit(1);
});
