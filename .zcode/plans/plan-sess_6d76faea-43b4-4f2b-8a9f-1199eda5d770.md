# Supabase → Neon migration: Stages 3–7 implementation plan

## Architecture decisions (locked)
- **DB**: Neon Postgres (schema already live + verified, `neon/schema.sql`)
- **ORM**: Drizzle ORM (raw `pg` pool under it)
- **Auth**: Auth.js v5 (NextAuth), **Credentials provider** (email/password), **JWT sessions** (stateless)
- **Users**: separate `users` table (Auth.js: email + bcrypt hash) + existing `user_profiles` table (role, vendor_id, etc.), `user_profiles.id` → `users.id`
- **Realtime**: replace 4 Supabase subscriptions with HTTP polling
- **Types**: keep hand-written `types/index.ts` interfaces; map Drizzle rows → them at the data-access boundary (preserves all UI code)
- **RPCs**: keep as Postgres functions, call via `sql\`SELECT ...\`` through Drizzle

## Stage 3 — Drizzle data layer

**3.1 New tables on Neon (additive)** — small migration adding Auth.js's `users` table:
- `users (id uuid PK, email text unique not null, password_hash text not null, email_verified timestamptz, created_at, updated_at)`
- `user_profiles.id` already exists as a plain UUID; we add `REFERENCES users(id) ON DELETE CASCADE` so it tracks the auth user.
- Drop the old `current_app_user_id()` reliance for now — Stage 5 will `SET LOCAL app.user_id` per request so existing triggers (which read `current_app_user_id()`) keep attributing actions correctly.

**3.2 New files:**
- `db/schema.ts` — Drizzle table definitions for all 19 tables (generated from `neon/schema.sql` columns/types; enum unions as `pgEnum` where useful, otherwise `text` with CHECK).
- `db/client.ts` — exports a `pool` (pg Pool from `DATABASE_URL`) and `db` (Drizzle instance). Reads `process.env.DATABASE_URL`.
- `db/index.ts` — typed data-access functions that mirror the Supabase query patterns found in the audit, returning the existing `types/index.ts` interfaces. Examples: `getCaseById`, `listCases`, `createCase`, `getProfileByUserId`, `recordCaseEvent` (calls the RPC), `mergeCases`, `bulkUpdateCases`, `autoEscalate`, `getRecentOpenCaseForVendorGroup` (the 3-hop join from the LINE webhook).

**3.3 Replace the two Supabase client helpers:**
- `lib/supabase.ts` (browser client) — **delete**. Browser code no longer talks to the DB directly; it calls Next.js Server Actions / API routes which use `db/`.
- `lib/supabase-server.ts` (server client) — **delete**. Replaced by `db/client.ts`.
- Every `createClient()` import site (25 browser + 6 server + middleware) gets rewritten in Stage 5.

**Dependencies:** add `drizzle-orm`, `pg` (already present), `bcryptjs`, `@auth/drizzle-adapter` (only if needed — with JWT sessions we likely don't need the adapter).

## Stage 4 — Auth.js v5

**4.1 New files:**
- `auth.ts` (project root, per Auth.js v5 convention) — exports `handlers` (GET/POST route handlers), `auth()` (server session helper), `signIn`/`signOut`. Credentials provider verifies email/password against `users.password_hash` with bcrypt. JWT callback adds nothing extra (we load profile fresh per-request).
- `app/api/auth/[...nextauth]/route.ts` — re-exports `handlers`.
- `middleware.ts` — rewritten to call `auth()` instead of `supabase.auth.getSession()`. Public paths unchanged (`/login`, `/auth/*`, `/api/line/webhook`, `/api/notify`, `/api/cron/*`, now also `/api/auth/*`). Admin gate: still loads `user_profiles.role` via Drizzle and redirects non-admins.

**4.2 Rewrite auth pages:**
- `app/login/page.tsx` — replace `supabase.auth.signInWithPassword` with a Server Action or fetch to `/api/auth/callback` using the Credentials provider flow (Auth.js v5 pattern: a `signIn("credentials", {...})` client call).
- `app/auth/callback/route.ts` — **delete** (OAuth unused; Auth.js owns `/api/auth/*` now).
- `app/api/users/create/route.ts` — replace `supabaseAdmin.auth.admin.createUser` with a Drizzle insert into `users` (bcrypt-hash the password) + `user_profiles`, same two-step-with-compensation pattern. Same for `/api/users/delete` (delete from `users` cascades to `user_profiles`).

**4.3 Session/profile wiring:**
- `contexts/profile-context.tsx` — keep as-is (it's already passive).
- `components/layout/app-layout.tsx` — replace the Supabase `getSession()` + profile query with an Auth.js session check + a Drizzle `getProfileByUserId`. Profile shape unchanged.

## Stage 5 — Rewrite the ~140 call sites

This is the bulk, done file-by-file with typecheck gates. Two helper utilities make it mechanical:
- `withUser(db, userId, fn)` — a wrapper that runs `SET LOCAL app.user_id = $userId` then `fn` inside one transaction, so triggers attribute correctly. Used by every mutation.
- Keep `types/index.ts` interfaces; data-access functions in `db/index.ts` return them.

**Pages rewritten (15):** `app/page.tsx`, `app/cases/{page,new,batch,[id]}/page.tsx`, `app/{profile,reports,assets/[id],login}/page.tsx`, `app/admin/{vendors,vendor-groups,assets,locations,users,templates,sla,holidays,export,email}/page.tsx`. Each: drop `createClient()` import, import from `db/` + server actions, replace `supabase.from(...)` with Drizzle calls.

**API routes rewritten (16):** `app/api/{notify,upload,email,import-assets,line/{webhook,detect-group},users/{create,delete,change-password},admin/{email-config,holidays,sla-config,export-db,export-storage},cases/{bulk,merge},cron/{sla-escalation,notify-drain}}/route.ts`. Each: replace `createClient` with `db`, replace `supabase.rpc` with `sql\`SELECT ...\``, keep CRON_SECRET auth.

**Libs rewritten:** `lib/{notifications,email,s3,line,permissions}` — replace Supabase client with `db`. `lib/auth.ts` — replace Supabase `getSession` with Auth.js `auth()`.

**Components rewritten:** `components/layout/app-layout.tsx`, `components/{line-group-detector,line-group-listener,keyboard-shortcuts,sla-init}.tsx`, `components/cases/{asset-autocomplete,location-picker,merge-case-button}.tsx` — replace Supabase client with server-action calls.

## Stage 6 — Replace realtime with polling

4 subscription sites → polling hooks:
- `hooks/use-notifications.ts` (new) — replaces the notification-badge channel in `app-layout.tsx`; `setInterval` refetch every 30s.
- `hooks/use-case-activity.ts` (new) — replaces both `hooks/use-realtime-activity.ts` and the inline `case-${id}` channel; polls every 10s on the case-detail page.
- `components/line-group-listener.tsx` — poll `line_webhook_logs` every 3s.
- Delete the `.channel()` code in each; the polling hooks return the same data shape so UI stays identical.

## Stage 7 — Cutover + verify

- **Bootstrap admin user:** insert one `users` row (admin email + known bcrypt hash) + matching `user_profiles` row (role='admin') via a one-off script, since we're starting with no data.
- **Vercel env:** the Neon integration already set `DATABASE_URL` etc. Remove/replace the `NEXT_PUBLIC_SUPABASE_*` + `SUPABASE_SERVICE_ROLE_KEY` vars once the cutover is verified.
- **Verify:** build, typecheck, login flow, case CRUD, notification outbox drain, SLA escalation cron.
- Remove `@supabase/ssr`, `@supabase/supabase-js` from `package.json`; delete `lib/supabase*.ts`, `app/auth/callback/`.

## Execution order & gating
Stages land as separate commits on the branch, each typecheck-clean:
1. Stage 3.2–3.3 (db layer) — compiles standalone, no app changes yet.
2. Stage 4 (Auth.js) + Stage 5 — land together (the app only compiles when all call sites are migrated; intermediate state won't build). This is the big commit.
3. Stage 6 (polling) — small, follows.
4. Stage 7 (cutover + bootstrap + cleanup) — final.

## Out of scope (flagged)
- No data migration (per your decision — fresh start).
- The notification-outbox + auto-assign feature is preserved (already in `neon/schema.sql`).
- RLS is not replicated — access control moves to app code (Drizzle layer), which is a deliberate, accepted security tradeoff of leaving Supabase.

## Risk to call out
The Stage 4+5 commit is large (~35 files). I'll do it in a verified, typecheck-at-each-step way, but it won't be a small review. I'll keep each file's logic identical to today — only swapping the data-access mechanism — so the diff is mechanical rather than behavioral.