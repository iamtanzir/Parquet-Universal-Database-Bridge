import * as XLSX from 'xlsx';
import initSqlJs from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';

export interface ParsedTableBatch {
  tableName: string;
  rows: Record<string, unknown>[];
}

export async function parseExcelWorkbookTables(
  fileName: string,
  buffer: ArrayBuffer
): Promise<ParsedTableBatch[]> {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const baseName = fileName.replace(/\.(xlsx|xls|ods)$/i, '');
  const tables: ParsedTableBatch[] = [];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: null,
      raw: true,
    });
    if (rows.length === 0) continue;

    const normalizedRows = rows.map((r) => {
      const clean: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(r)) {
        if (v instanceof Date) clean[k] = v.toISOString();
        else clean[k] = v;
      }
      return clean;
    });

    const tableName =
      workbook.SheetNames.length === 1 ? baseName : `${baseName}_${sheetName}`;
    tables.push({ tableName, rows: normalizedRows });
  }

  if (tables.length === 0) {
    throw new Error('No non-empty sheets found in Excel workbook.');
  }
  return tables;
}

export async function parseSqliteDatabaseTables(
  fileName: string,
  buffer: ArrayBuffer
): Promise<ParsedTableBatch[]> {
  const SQL = await initSqlJs({
    locateFile: () => sqlWasmUrl,
  });

  const db = new SQL.Database(new Uint8Array(buffer));
  try {
    const tablesRes = db.exec(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;"
    );
    const tableNames =
      tablesRes[0]?.values.map((row) => String(row[0])) || [];

    if (tableNames.length === 0) {
      throw new Error('No user tables found in SQLite database file.');
    }

    const basePrefix = fileName.replace(/\.(sqlite|sqlite3|db)$/i, '');
    const results: ParsedTableBatch[] = [];

    for (const tbl of tableNames) {
      const escaped = tbl.replace(/"/g, '""');
      const queryRes = db.exec(`SELECT * FROM "${escaped}" LIMIT 50000;`);
      if (!queryRes[0]) continue;
      const cols = queryRes[0].columns;
      const rows = queryRes[0].values.map((vals) => {
        const obj: Record<string, unknown> = {};
        cols.forEach((col, i) => {
          const v = vals[i];
          if (v instanceof Uint8Array) {
            obj[col] = `[Binary ${v.byteLength}B]`;
          } else {
            obj[col] = v;
          }
        });
        return obj;
      });
      const finalName = tableNames.length === 1 ? tbl : `${basePrefix}_${tbl}`;
      results.push({ tableName: finalName, rows });
    }

    if (results.length === 0) {
      throw new Error('All tables in the SQLite database are empty.');
    }

    return results;
  } finally {
    db.close();
  }
}
