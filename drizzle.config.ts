// drizzle.config.ts — configuration for drizzle-kit (migrations / introspect).
//
// The canonical schema for this project lives in neon/schema.sql (applied
// directly to Neon). This Drizzle config exists for `drizzle-kit studio` /
// introspection / future migration workflows. db/schema.ts is kept in sync
// with neon/schema.sql by hand.

import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  schema: './db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
  // Don't let drizzle-kit push drops accidentally during development.
  strict: true,
  verbose: true,
})
