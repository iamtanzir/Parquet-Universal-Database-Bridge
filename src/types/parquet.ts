export type WorkspaceTab =
  | 'explorer'
  | 'sql'
  | 'charts'
  | 'bridge'
  | 'directory';

export type LanguageCode = 'en' | 'bn';

export interface ColumnSchema {
  name: string;
  type: string;
  nullable: boolean;
}

export interface ColumnSummaryStat {
  column_name: string;
  column_type: string;
  min: string;
  max: string;
  approx_unique: string;
  avg: string;
  std: string;
  q25: string;
  q50: string;
  q75: string;
  count: string;
  null_percentage: string;
}

export interface ParquetRowGroupInfo {
  index: number;
  numRows: number;
  totalByteSize: number;
  compressedSize: number;
  codecs: string[];
  columns: {
    name: string;
    codec: string;
    type: string;
    numValues: number;
    compressedSize: number;
    uncompressedSize: number;
    min?: string;
    max?: string;
    nullCount?: number;
  }[];
}

export interface ParquetMetadataInfo {
  version: number;
  createdBy: string;
  numRows: number;
  rowGroupCount: number;
  totalCompressedBytes: number;
  totalUncompressedBytes: number;
  compressionRatio: number;
  rowGroups: ParquetRowGroupInfo[];
  keyValueMetadata: { key: string; value?: string }[];
}

export interface DatasetEntry {
  id: string;
  tableName: string;
  displayName: string;
  sourceType: 'parquet' | 'csv' | 'json' | 'remote-db' | 'sample' | 'sql-result';
  sourceLabel: string;
  fileSizeBytes: number;
  rowCount: number;
  columns: ColumnSchema[];
  parquetMeta?: ParquetMetadataInfo | null;
  loadedAt: string;
  syncConnectionId?: string;
  syncTableName?: string;
}

export interface QueryResult {
  columns: string[];
  columnTypes: Record<string, string>;
  rows: Record<string, unknown>[];
  rowCount: number;
  elapsedMs: number;
  sql: string;
}

export type ChartKind =
  | 'bar'
  | 'stacked-bar'
  | 'line'
  | 'area'
  | 'scatter'
  | 'pie'
  | 'histogram';

export type AggregationFn = 'none' | 'sum' | 'avg' | 'count' | 'min' | 'max';

export interface ChartConfig {
  id: string;
  title: string;
  datasetTable: string;
  chartKind: ChartKind;
  xField: string;
  yFields: string[];
  aggregation: AggregationFn;
  groupByField?: string;
  sortBy: 'x-asc' | 'x-desc' | 'y-desc' | 'y-asc';
  limit: number;
  palette: 'cobalt' | 'emerald' | 'slate' | 'vivid';
  showGrid: boolean;
  showLegend: boolean;
}

export type DbEngineType =
  | 'postgres'
  | 'mysql'
  | 'libsql'
  | 'mongodb'
  | 'mssql'
  | 'clickhouse'
  | 'supabase-rest'
  | 'firestore-rest'
  | 'rest-json';

export interface DbConnectionProfile {
  id: string;
  name: string;
  provider: string;
  engine: DbEngineType;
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
  lastTestedAt?: string;
  lastVersion?: string;
}

export interface RemoteTableInfo {
  schema: string;
  name: string;
  fullName: string;
  type: string;
  rowEstimate?: number;
}

export interface SyncJob {
  id: string;
  connectionId: string;
  connectionName: string;
  remoteTable: string;
  localTable: string;
  intervalSeconds: number;
  lastSyncedAt: string;
  lastRowCount: number;
  active: boolean;
}

export interface FreeDatabaseProvider {
  id: string;
  name: string;
  providerGroup: string;
  bestUseCase: string;
  category:
    | 'PostgreSQL'
    | 'MySQL'
    | 'SQLite / Edge'
    | 'NoSQL / Document'
    | 'Analytical & Parquet'
    | 'Self-Hosted (Free OSS)'
    | 'AI / Vector & RAG Data';
  engine: DbEngineType | 'parquet-url';
  freeQuota: string;
  highlights: string;
  officialUrl: string;
  docsUrl: string;
  connectionTemplate: string;
  sampleFeedUrl?: string;
  regionSupport: string;
}
