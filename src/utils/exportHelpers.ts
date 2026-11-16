export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, i);
  return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadParquetBytes(bytes: Uint8Array, fileName: string): void {
  const safeName = fileName.endsWith('.parquet') ? fileName : `${fileName}.parquet`;
  const copy = new Uint8Array(bytes);
  const blob = new Blob([copy.buffer], { type: 'application/vnd.apache.parquet' });
  triggerDownload(blob, safeName);
}

export function downloadCsvRows(
  columns: string[],
  rows: Record<string, unknown>[],
  fileName: string
): void {
  const escapeCell = (val: unknown) => {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const header = columns.map(escapeCell).join(',');
  const lines = rows.map((row) => columns.map((col) => escapeCell(row[col])).join(','));
  const csv = [header, ...lines].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, fileName.endsWith('.csv') ? fileName : `${fileName}.csv`);
}

export function downloadJsonRows(rows: Record<string, unknown>[], fileName: string): void {
  const json = JSON.stringify(rows, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
  triggerDownload(blob, fileName.endsWith('.json') ? fileName : `${fileName}.json`);
}
