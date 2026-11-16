export interface VaultFileRecord {
  fileName: string;
  tableName: string;
  sizeBytes: number;
  updatedAt: string;
}

export async function listVaultParquetFiles(): Promise<VaultFileRecord[]> {
  const res = await fetch('/api/vault/list');
  if (!res.ok) return [];
  const data = (await res.json()) as { ok?: boolean; files?: VaultFileRecord[] };
  return data.files || [];
}

export async function saveParquetToVault(
  fileName: string,
  bytes: Uint8Array
): Promise<VaultFileRecord | null> {
  const safeName = fileName.endsWith('.parquet') ? fileName : `${fileName}.parquet`;
  const copy = new Uint8Array(bytes);
  const res = await fetch(`/api/vault/save?fileName=${encodeURIComponent(safeName)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'x-parquet-filename': safeName,
    },
    body: copy.buffer,
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    ok?: boolean;
    fileName?: string;
    tableName?: string;
    sizeBytes?: number;
    updatedAt?: string;
  };
  if (!data.ok || !data.fileName) return null;
  return {
    fileName: data.fileName,
    tableName: data.tableName || data.fileName.replace(/\.parquet$/i, ''),
    sizeBytes: data.sizeBytes || bytes.byteLength,
    updatedAt: data.updatedAt || new Date().toISOString(),
  };
}

export async function fetchVaultParquetBytes(fileName: string): Promise<Uint8Array> {
  const res = await fetch(`/api/vault/file/${encodeURIComponent(fileName)}`);
  if (!res.ok) {
    throw new Error(`Failed to load ${fileName} from Parquet Vault`);
  }
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

export async function deleteVaultParquetFile(fileName: string): Promise<void> {
  await fetch(`/api/vault/file/${encodeURIComponent(fileName)}`, {
    method: 'DELETE',
  });
}
