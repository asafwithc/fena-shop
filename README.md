# Fena Orders

Orders module for a small UK/Ireland e-commerce shop: checkout with coupons and VAT, simulated payments, automatic expiry of unpaid orders, confirmation emails and refunds.

> Work in progress. Architecture, decisions, tests and AI-usage notes will be added as the phases land.

## Requirements

- Node.js 22.9+ (developed on 24, see `.nvmrc`)
- PostgreSQL 14+, either via Docker or installed locally

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Start Postgres. **With Docker:**

   ```bash
   docker compose up -d
   ```

   **Without Docker (macOS, Homebrew):**

   ```bash
   brew install postgresql@17 && brew services start postgresql@17
   psql -d postgres -c "create role fena login password 'fena';" -c "create database fena owner fena;" -c "create database fena_test owner fena;"
   ```

3. Configure the environment:

   ```bash
   cp .env.example .env
   ```

4. Create the tables and load the seed data:

   ```bash
   npm run db:migrate && npm run db:seed
   ```

5. Run the API, worker and web app together:

   ```bash
   npm run dev
   ```

   - Web app: http://localhost:5173
   - API: http://localhost:3000 (health checks at `/health/live` and `/health/ready`)

## Useful scripts

| Script | What it does |
|---|---|
| `npm run dev` | Starts API, worker and web app with live reload |
| `npm run db:migrate` | Applies pending SQL migrations |
| `npm run db:seed` | Loads `/seed` data (safe to re-run) |
| `npm run db:reset` | Wipes all data, migrates and reseeds (refuses in production) |
| `npm run db:generate` | Generates a new migration after editing `packages/db/src/schema.ts` |
| `npm run typecheck` | Type-checks every workspace |

## Project layout

```
apps/
  api/      Fastify HTTP API (stateless, scales horizontally)
  worker/   Background jobs: expiry, emails, refunds
  web/      React + Vite front end
packages/
  shared/   Domain types and constants used by all apps
  db/       Drizzle schema, migrations, DB client and seed loader
seed/       Initial customers and products (written by us; see seed/README.md)
```
