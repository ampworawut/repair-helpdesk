// db/client.ts — Neon Postgres connection via Drizzle ORM.
//
// Replaces lib/supabase-server.ts. Uses a single pg Pool (Neon's pooled
// connection string from DATABASE_URL). Server-only — never import from a
// client component. For browser code, call Server Actions / API routes that
// use this module.
//
// Neon requires SSL; the connection string includes sslmode=require so the
// Pool enforces it.

import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import * as schema from './schema'

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
  // Fail loudly at boot rather than per-request, so a misconfig is obvious.
  throw new Error('DATABASE_URL is not set. The app cannot run without a Neon connection string.')
}

// One pool per process. Next.js dev hot-reload may re-import this module;
// cache on globalThis to avoid leaking connections across reloads.
const globalForDb = globalThis as unknown as { __dbPool?: Pool }

export const pool: Pool =
  globalForDb.__dbPool ??
  new Pool({
    connectionString,
    // Neon supports a reasonable max; keep the pool modest for a serverless-ish
    // Next.js app. Each Next.js server process gets its own pool.
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  })

if (!globalForDb.__dbPool) {
  globalForDb.__dbPool = pool
}

export const db = drizzle(pool, { schema })
