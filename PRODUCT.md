# Product

<!-- impeccable:product-schema 1 -->

> Setup note (2026-12-11): created by `/impeccable init` + `/impeccable document` scan of the incumbent codebase. Facts marked *[inferred]* come from repository evidence (README, `src/App.tsx`, `server.ts`, component copy) rather than a confirmation interview — confirm or correct them before treating them as binding.

## Platform

web

## Users

- **Primary** *[inferred]*: developers, data analysts, and small teams who work with many data sources at once — free-tier cloud databases, object storage, spreadsheets, and local files — and need to inspect, join, and convert them without writing per-source glue code. They work in a desktop-class browser on a machine running the local server.
- **Secondary** *[inferred]*: app/webhook producers who push events into Parquet tables through the REST gateway instead of operating the UI.

## Product Purpose

Parquet Universal Database Bridge is a local workspace that ingests data from files and live databases, persists it as Apache Parquet in a server-side vault, and makes it queryable, chartable, and re-exportable from one surface. Success means: a user can go from "data lives somewhere" (a Turso/Supabase/MSSQL/ClickHouse/Postgres/MySQL/MongoDB endpoint, an S3 bucket, a Drive file, or a `.parquet`/`.csv`/`.json`/`.xlsx`/`.sqlite` file) to a queryable, reusable Parquet dataset — and back out to another database or an HTTP API — without code. *[inferred]*

## Positioning

One bridge for every source: the differentiator is the combination of (a) in-browser DuckDB-WASM analytics over the vaulted Parquet, (b) real-time import/export/sync against nine database engines from the same UI, and (c) an authenticated REST/webhook gateway that serves the same Parquet tables to external apps. Single-vendor database GUIs do not cover the file + object-storage + webhook sides of that loop. *[inferred]*

## Operating Context

- Runs as a local dev/production server (`npm run dev` / `npm start`, default port 3000); the browser UI talks to the same origin.
- Interface languages: English and Bangla (toggle in the top bar); light and dark themes.
- External systems are reached through the server: database drivers and S3 SDK server-side, Google Drive OAuth in the browser, remote-file fetching through a guarded proxy.
- Vaulted datasets persist on disk in `parquet_vault/`; a built-in sample dataset (global e-commerce orders) seeds first run. *[confirmed in code]*

## Capabilities and Constraints

Confirmed capabilities (see README for the full list):

- File ingest: Parquet, CSV/TSV, JSON/NDJSON, Excel (xlsx/xls/ods), SQLite (.db/.sqlite) — all converted to ZSTD Parquet in the vault.
- DuckDB-WASM SQL workbench, data grid with pagination/sort/filter, column statistics, Parquet metadata inspector, chart studio with SVG/PNG export.
- Real-time database bridge (test / import / export / continuous sync) for: PostgreSQL (incl. CockroachDB/Redshift/YugabyteDB), MySQL/MariaDB/TiDB, Microsoft SQL Server/Azure SQL, ClickHouse (HTTP), LibSQL/Turso/SQLite, MongoDB, Supabase PostgREST, Firebase Firestore (REST), and arbitrary REST/JSON feeds.
- Native S3-compatible bucket browser (R2, B2, Storj, Filebase, AWS S3, MinIO) and a Google Drive live connector.
- REST API gateway (`/api/v1/*`) with optional SHA-256-hashed API keys for reading tables and webhook-ingesting rows.

Constraints and undecided facts:

- The server must be running for vault, database, S3, proxy, and gateway features; the browser-only parts (DuckDB, charts) still need the server-served page. *[confirmed in code]*
- Saved connection profiles (including passwords) persist in browser `localStorage`; Google Drive OAuth tokens are memory-only. *[confirmed in code]*
- Remote-URL fetching is restricted to public http(s) hosts (SSRF guard); database connections are intentionally unrestricted so self-hosted LAN databases work. *[confirmed in code]*
- Browser memory bounds DuckDB-WASM dataset sizes; large remote pulls are capped by per-import limits (default 5,000 rows, max 50,000). *[confirmed in code]*
- Open/undecided: exact primary persona, pricing/packaging, deployment target beyond local use, and any formal accessibility standard. *[to confirm]*

## Brand Commitments

- Name: **Parquet Universal Database Bridge** (renamed 2026-12-11 from "ParquetFlow Studio"; internal storage keys keep the old prefix so saved connections/theme survive).
- Voice: plain, technical, bilingual (EN/BN parity).
- Icons: Lucide only; no emoji-as-icon.
- Existing assets: inline SVG "PQ" favicon in `index.html`; Google "Sign in with Google" button styling in `src/index.css`.

## Evidence on Hand

- Real content: `README.md`, in-app free-database and free-drive directories (`src/data/freeDatabases.ts`, `src/data/freeCloudDrives.ts`), built-in sample datasets (`src/data/sampleDatasets.ts`), offline fixtures (`scripts/`).
- Absences to respect: no testimonials, pricing, benchmarks, or press — do not invent them in UI copy.

## Product Principles

1. Any source in, Parquet out — every connector exists to land data in the vault as Apache Parquet.
2. Operate-mode restraint: this is a tool surface; familiar patterns, scanability, and density beat novelty.
3. Data truth first: types, dates, and numbers must render correctly (e.g., DATE columns as dates, not epoch millis) before any decoration.
4. Local-first trust: run on the user's machine, keep secrets hashed or in memory, and say plainly where credentials go.

## Accessibility & Inclusion

- Established signals in code: `aria-label`s on icon-only buttons, `:focus-visible` rings on navigation and primary actions, dark-mode parity, `lang` attribute and bilingual copy.
- No formal WCAG target has been established yet. *[open decision — confirm before audit work]*
