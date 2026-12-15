# Parquet Universal Database Bridge

**Parquet Universal Database Bridge** — read, query, visualize, and sync data from virtually any database or file format into Apache Parquet, and serve those Parquet datasets back out through a universal REST API.

> Open a `.parquet` / `.csv` / `.json` / `.xlsx` / `.sqlite` file, query it with DuckDB-WASM, chart it, then push it to PostgreSQL, MySQL, MS SQL Server, ClickHouse, MongoDB, Turso — or expose it as an authenticated HTTP API for any website, app, or webhook.

---

## ✨ Features

- **Universal data ingest** — drag & drop `.parquet`, `.csv`, `.tsv`, `.json`, `.ndjson`, Excel (`.xlsx`/`.xls`/`.ods`), SQLite (`.sqlite`/`.db`) files. Everything is converted and persisted as **ZSTD Apache Parquet** in the server-side *Parquet Vault*.
- **DuckDB-WASM SQL workbench** — full DuckDB dialect: CTEs, window functions, `SUMMARIZE`, multi-table JOINs, instant Parquet binary export.
- **Interactive data grid** — pagination, sorting, full-text filter, column statistics, Parquet internals inspector (row groups, codecs, compression ratio, column stats).
- **Chart Studio** — bar, stacked bar, line, area, scatter, pie/donut, histogram; SVG/PNG export.
- **Read any database in real time** — connection test, live import (→ Parquet), and export back to the remote database:

  | Engine | Driver | Notes |
  |---|---|---|
  | PostgreSQL | `pg` | Also CockroachDB, Redshift, YugabyteDB |
  | MySQL / MariaDB | `mysql2` | Also TiDB |
  | Microsoft SQL Server / Azure SQL | `mssql` (tedious) | Host + port + database + user/password |
  | ClickHouse | HTTP interface | ClickHouse Cloud, Altinity, Yandex Cloud, local Docker (port 8123 / 8443) |
  | LibSQL / Turso / SQLite | `@libsql/client` | Remote Turso DBs or local `file:` SQLite |
  | MongoDB Atlas | `mongodb` | JSON filter queries |
  | Supabase PostgREST | HTTP | OpenAPI auto-discovery of tables |
  | Firebase Firestore | REST | Web API key / OAuth token |
  | Any REST / JSON feed | HTTP | GitHub, HuggingFace, open-data portals… |

- **Continuous sync** — poll a remote table on an interval and keep a local Parquet view fresh (1–60s).
- **Universal REST API Gateway (`/api/v1/*`)** — any app or webhook can read Parquet tables and append rows into them:
  - `GET /api/v1/tables` · `GET /api/v1/tables/:table` (JSON/CSV, limit/offset/search) · `GET /api/v1/tables/:table/parquet` · `POST /api/v1/tables/:table/append` · `POST /api/v1/ingest/:table`
  - Optional API-key protection (`x-api-key` / `Authorization: Bearer`). Keys managed from the built-in UI (host machine only).
- **Native S3-compatible bucket browser** — Cloudflare R2, Backblaze B2, Storj, Filebase, AWS S3, MinIO: list buckets, pull Parquet into the vault, push vault tables back.
- **Google Drive live connector** — OAuth (read-only + file scope): browse Drive `.parquet`/`.csv`/Sheets, pull into Parquet, back up Parquet tables to Drive.
- **Free Cloud Hub** — built-in directories of free cloud databases & drives (with connection templates) to get started without a credit card.

## 🧰 Tech stack

React 19 · TypeScript · Vite 8 · Express 4 · DuckDB-WASM (in-browser analytics) · Apache Parquet (`hyparquet` / `hyparquet-writer`) · Tailwind CSS 4 · Recharts

## 🚀 Getting started

**Requirements:** Node.js ≥ 20 (v22+ recommended), npm.

```bash
npm install        # install dependencies
npm run dev        # dev server with HMR → http://localhost:3000
```

Production:

```bash
npm run build      # vite production build → dist/
npm start          # NODE_ENV=production node server (tsx server.ts) → http://localhost:3000
```

Other scripts:

```bash
npm run lint       # type-check (tsc --noEmit)
npm test           # end-to-end API regression tests (isolated temp vault)
npm run preview    # vite preview of the production build
```

If port 3000 is busy: `PORT=3100 npm run dev` (PowerShell: `$env:PORT=3100; npm run dev`).

## ⚙️ Configuration

Optional `.env` (see `.env.example`):

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port (default `3000`) |
| `NODE_ENV` | `production` serves the built app from `dist/`; anything else runs Vite middleware with HMR |
| `DISABLE_HMR` | Set to `true` to disable HMR (useful in sandboxes) |

Optional integrations live entirely in the UI — no server env vars required:

- **Google Drive** — uses the committed `firebase-applet-config.json` (public client config, OAuth via popup).
- **S3 / R2 / B2**, **Supabase**, **Turso**, **ClickHouse**, **MS SQL Server**, **MongoDB**, **PostgREST**, **Firestore** — credentials are entered in the browser and sent per-request to the local server, which connects on your behalf. Nothing is written to disk except:
  - `parquet_vault/` — your Parquet files (gitignored)
  - `.api_keys.json` — hashed API keys for the REST gateway (gitignored)

## 🌐 REST API quick reference

```bash
# List vault tables (add -H "x-api-key: <key>" when keys are configured)
curl http://localhost:3000/api/v1/tables

# Read rows as JSON (also ?format=csv)
curl "http://localhost:3000/api/v1/tables/global_ecommerce_orders?limit=50"

# Append rows / webhook ingest (creates the table if needed)
curl -X POST http://localhost:3000/api/v1/ingest/events \
  -H "Content-Type: application/json" \
  -d '{"event":"signup","country":"BD","plan":"Pro"}'
```

When no API keys exist, the gateway is open (dev mode). Create one in **DB Bridge → Universal REST API & Webhooks** — shown once, stored as SHA-256.

## 🔒 Security notes

- Remote-URL proxy (`/api/proxy-fetch`, `/api/drive-fetch`) blocks loopback/private/CGNAT/ULA hosts **and any public hostname resolving to them** (DNS-checked), validates every redirect hop, and only allows `http(s)`.
- API-key management (`/api/v1/keys*`) is allowed only from the host machine (loopback); the built-in UI uses an internal bypass that is likewise ignored for remote clients.
- Database connections are **intentional** — no SSRF restriction applies (self-hosted LAN databases must work).
- Google Drive tokens are held in memory only and never persisted to `localStorage`.

## 🎨 Design system & Impeccable workflow

UI work follows the official [Impeccable](https://github.com/pbakaus/impeccable) skill (Apache-2.0, installed project-locally in `.opencode/skills/impeccable` via `npx impeccable install`):

- **`PRODUCT.md`** — durable product truth (users, purpose, constraints). Read it before any design change.
- **`DESIGN.md`** — the incumbent visual system (tokens + rules), generated by `/impeccable document` scan. Refinements must preserve it; a redesign replaces it deliberately.
- **`.impeccable/design.json`** — machine-readable sidecar (tonal ramps, shadows, component snippets) for live/critique tooling.

Standard loop for any UI change: `/impeccable critique` or `/impeccable audit` first → edit → verify the rendered result at phone (~390px) and desktop widths → `impeccable detect` on changed files → `/impeccable polish`. Full command list: `npx impeccable help`. Docs: https://impeccable.style/

## 🧪 Test fixtures

`scripts/` contains offline fixtures used during development:

| Script | Purpose |
|---|---|
| `node scripts/make-test-db.cjs` | Create a sample `test_bridge.db` (SQLite) at repo root |
| `node scripts/test-new-engines.cjs` | End-to-end probe of the LibSQL / ClickHouse / MSSQL bridge endpoints against a running dev server |
| `node scripts/mock-clickhouse.cjs` | Minimal ClickHouse HTTP mock for offline development |

## 📁 Project layout

```
server.ts               Express API: vault, proxy-fetch, DB bridge, REST gateway, S3 browser
src/App.tsx             Workspace shell (tabs, boot, sync jobs)
src/components/         Explorer grid, SQL workbench, chart studio, DB bridge, cloud hub, …
src/services/           duckdbService · parquetInspector · vaultService · universalFileParser · googleDriveService
src/data/               Free database & drive directories, sample datasets
tests/                  End-to-end API regression tests (npm test)
scripts/                Offline test fixtures
```

## 📄 License

Private project. All rights reserved.
