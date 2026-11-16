import { registerJsonRowsAsTable } from '../services/duckdbService';
import { inspectParquetBuffer } from '../services/parquetInspector';
import { saveParquetToVault } from '../services/vaultService';
import { DatasetEntry } from '../types/parquet';

const REGIONS = ['North America', 'Europe', 'Asia Pacific', 'Latin America', 'Middle East'];
const COUNTRIES: Record<string, string[]> = {
  'North America': ['United States', 'Canada', 'Mexico'],
  Europe: ['Germany', 'United Kingdom', 'France', 'Netherlands'],
  'Asia Pacific': ['Bangladesh', 'Singapore', 'Japan', 'India', 'Australia'],
  'Latin America': ['Brazil', 'Colombia', 'Chile'],
  'Middle East': ['UAE', 'Saudi Arabia', 'Qatar'],
};
const CATEGORIES = ['Cloud Compute', 'Analytics', 'Security', 'Storage', 'Developer Tools'];
const PRODUCTS: Record<string, string[]> = {
  'Cloud Compute': ['Cluster Node X4', 'GPU Worker Pod', 'Edge Serverless Pro'],
  Analytics: ['Lakehouse Query Engine', 'Parquet Stream Sync', 'BI Connector'],
  Security: ['ZeroTrust Vault', 'KMS Hardware Key', 'Audit Sentinel'],
  Storage: ['Object Bucket ZSTD', 'NVMe Block Tier', 'Cold Archive'],
  'Developer Tools': ['SQL Workbench Pro', 'CI Pipeline Runner', 'API Gateway'],
};
const PAYMENTS = ['Stripe Card', 'Wire Transfer', 'AWS Marketplace', 'Invoice Net-30'];
const TIERS = ['Enterprise', 'Growth', 'Starter', 'Academic'];

export function buildSampleEcommerceRows(count = 2500): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  const startMs = new Date('2025-01-01T00:00:00Z').getTime();
  for (let i = 0; i < count; i++) {
    const region = REGIONS[i % REGIONS.length];
    const countryList = COUNTRIES[region];
    const country = countryList[(i * 3) % countryList.length];
    const category = CATEGORIES[(i * 7) % CATEGORIES.length];
    const prodList = PRODUCTS[category];
    const product = prodList[(i * 5) % prodList.length];
    const qty = 1 + ((i * 11) % 18);
    const unitPrice = Number((45 + ((i * 37) % 480) + (i % 9) * 0.5).toFixed(2));
    const discountPct = (i % 5) * 5;
    const revenue = Number((qty * unitPrice * (1 - discountPct / 100)).toFixed(2));
    const profit = Number((revenue * (0.24 + (i % 7) * 0.04)).toFixed(2));
    const date = new Date(startMs + i * 3600 * 1000 * 3.2);

    rows.push({
      order_id: `ORD-${String(100001 + i)}`,
      order_date: date.toISOString().slice(0, 10),
      month: date.toISOString().slice(0, 7),
      region,
      country,
      category,
      product_name: product,
      unit_price: unitPrice,
      quantity: qty,
      discount_pct: discountPct,
      revenue,
      profit,
      payment_method: PAYMENTS[i % PAYMENTS.length],
      shipping_days: 1 + (i % 9),
      customer_tier: TIERS[(i * 3) % TIERS.length],
    });
  }
  return rows;
}

export function buildSampleClimateRows(count = 1500): Record<string, unknown>[] {
  const cities = [
    { city: 'Dhaka', continent: 'Asia', lat: 23.81, lon: 90.41, baseTemp: 29.5 },
    { city: 'Singapore', continent: 'Asia', lat: 1.35, lon: 103.82, baseTemp: 28.8 },
    { city: 'London', continent: 'Europe', lat: 51.51, lon: -0.13, baseTemp: 13.4 },
    { city: 'Frankfurt', continent: 'Europe', lat: 50.11, lon: 8.68, baseTemp: 14.2 },
    { city: 'New York', continent: 'North America', lat: 40.71, lon: -74.01, baseTemp: 15.8 },
    { city: 'Tokyo', continent: 'Asia', lat: 35.68, lon: 139.65, baseTemp: 18.1 },
    { city: 'Sao Paulo', continent: 'South America', lat: -23.55, lon: -46.63, baseTemp: 22.3 },
  ];
  const rows: Record<string, unknown>[] = [];
  const baseMs = new Date('2025-06-01T00:00:00Z').getTime();

  for (let i = 0; i < count; i++) {
    const c = cities[i % cities.length];
    const wave = Math.sin(i / 18) * 4.5 + ((i % 7) - 3) * 0.4;
    const temp = Number((c.baseTemp + wave).toFixed(2));
    const humidity = Number(Math.min(98, Math.max(25, 68 - wave * 2 + (i % 13))).toFixed(1));
    const aqi = Math.round(32 + ((i * 19) % 140) + (c.city === 'Dhaka' ? 40 : 0));
    rows.push({
      station_id: `STN-${String(101 + (i % cities.length))}`,
      recorded_at: new Date(baseMs + i * 3600 * 1000 * 4).toISOString().slice(0, 16).replace('T', ' '),
      continent: c.continent,
      city: c.city,
      latitude: c.lat,
      longitude: c.lon,
      temp_celsius: temp,
      humidity_pct: humidity,
      wind_kmh: Number((6.2 + ((i * 7) % 28) * 0.8).toFixed(1)),
      aqi_index: aqi,
      precipitation_mm: Number(((i % 11 === 0 ? 12.4 : 0.4) + (i % 5) * 0.9).toFixed(1)),
      sensor_status: aqi > 150 ? 'Alert' : aqi > 100 ? 'Moderate' : 'Nominal',
    });
  }
  return rows;
}

export async function loadInitialSampleParquetDataset(
  kind: 'ecommerce' | 'climate' = 'ecommerce'
): Promise<DatasetEntry> {
  const rows = kind === 'ecommerce' ? buildSampleEcommerceRows(2500) : buildSampleClimateRows(1500);
  const tableName = kind === 'ecommerce' ? 'global_ecommerce_orders' : 'climate_sensor_telemetry';
  const displayName =
    kind === 'ecommerce' ? 'global_ecommerce_orders.parquet' : 'climate_sensor_telemetry.parquet';

  const result = await registerJsonRowsAsTable(tableName, rows);
  await saveParquetToVault(displayName, result.parquetBytes).catch(() => null);
  const parquetMeta = await inspectParquetBuffer(
    result.parquetBytes.buffer.slice(
      result.parquetBytes.byteOffset,
      result.parquetBytes.byteOffset + result.parquetBytes.byteLength
    ) as ArrayBuffer
  );

  return {
    id: `${tableName}_${Date.now()}`,
    tableName: result.tableName,
    displayName,
    sourceType: 'sample',
    sourceLabel: 'Parquet Vault (ZSTD)',
    fileSizeBytes: result.parquetBytes.byteLength,
    rowCount: result.rowCount,
    columns: result.columns,
    parquetMeta,
    loadedAt: new Date().toISOString(),
  };
}
