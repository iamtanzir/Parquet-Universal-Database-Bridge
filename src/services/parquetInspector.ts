import { parquetMetadataAsync } from 'hyparquet';
import { ParquetMetadataInfo, ParquetRowGroupInfo } from '../types/parquet';

function formatStatValue(val: unknown): string | undefined {
  if (val === undefined || val === null) return undefined;
  if (val instanceof Uint8Array) {
    try {
      const decoded = new TextDecoder('utf-8', { fatal: false }).decode(val);
      return decoded.length > 36 ? `${decoded.slice(0, 36)}…` : decoded;
    } catch {
      return `0x${Array.from(val.slice(0, 6)).map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    }
  }
  if (typeof val === 'bigint') return val.toString();
  if (val instanceof Date) return val.toISOString();
  const s = String(val);
  return s.length > 36 ? `${s.slice(0, 36)}…` : s;
}

export async function inspectParquetBuffer(buffer: ArrayBuffer): Promise<ParquetMetadataInfo> {
  const asyncBuffer = {
    byteLength: buffer.byteLength,
    slice(start: number, end?: number) {
      return buffer.slice(start, end);
    },
  };

  const meta = await parquetMetadataAsync(asyncBuffer);

  let totalCompressedBytes = 0;
  let totalUncompressedBytes = 0;

  const rowGroups: ParquetRowGroupInfo[] = (meta.row_groups || []).map((rg, idx) => {
    const codecsSet = new Set<string>();
    let rgCompressed = 0;
    let rgUncompressed = 0;

    const columns = (rg.columns || []).map((col) => {
      const md = col.meta_data;
      const codec = md?.codec ? String(md.codec) : 'UNCOMPRESSED';
      codecsSet.add(codec);
      const compSize = Number(md?.total_compressed_size || 0);
      const uncompSize = Number(md?.total_uncompressed_size || 0);
      rgCompressed += compSize;
      rgUncompressed += uncompSize;

      const stats = md?.statistics;
      return {
        name: md?.path_in_schema ? md.path_in_schema.join('.') : 'column',
        codec,
        type: md?.type ? String(md.type) : 'UNKNOWN',
        numValues: Number(md?.num_values || 0),
        compressedSize: compSize,
        uncompressedSize: uncompSize,
        min: formatStatValue(stats?.min_value ?? stats?.min),
        max: formatStatValue(stats?.max_value ?? stats?.max),
        nullCount: stats?.null_count !== undefined ? Number(stats.null_count) : undefined,
      };
    });

    totalCompressedBytes += rgCompressed;
    totalUncompressedBytes += rgUncompressed;

    return {
      index: idx,
      numRows: Number(rg.num_rows || 0),
      totalByteSize: Number(rg.total_byte_size || rgUncompressed),
      compressedSize: rgCompressed,
      codecs: Array.from(codecsSet),
      columns,
    };
  });

  const compressionRatio =
    totalCompressedBytes > 0
      ? Number((totalUncompressedBytes / totalCompressedBytes).toFixed(2))
      : 1;

  return {
    version: meta.version,
    createdBy: meta.created_by || 'Apache Parquet Writer',
    numRows: Number(meta.num_rows || 0),
    rowGroupCount: rowGroups.length,
    totalCompressedBytes,
    totalUncompressedBytes,
    compressionRatio,
    rowGroups,
    keyValueMetadata: (meta.key_value_metadata || []).map((kv) => ({
      key: kv.key,
      value: kv.value ? (kv.value.length > 220 ? `${kv.value.slice(0, 220)}…` : kv.value) : undefined,
    })),
  };
}
