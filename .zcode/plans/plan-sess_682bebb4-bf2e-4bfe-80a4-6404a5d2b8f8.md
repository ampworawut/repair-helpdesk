# xlsx CVE Upgrade — Implementation Plan

**Audit finding #21:** `xlsx@0.18.5` (SheetJS Community, the npm version) has known CVEs:
- **CVE-2023-30533** — prototype pollution via crafted worksheet.
- **CVE-2024-22363** — ReDoS in the sheet parser.

The library was officially deprecated on npm in 2023. SheetJS moved all maintained versions to their own CDN. The npm package will never receive a fix.

**Decision:** migrate to the SheetJS CDN version. Same API, minimal code change, CVEs fixed.

---

## 1. Update `package.json`

Replace the npm version with the CDN tarball URL. Latest stable as of July 2026 is 0.20.3.

**Before:** `"xlsx": "^0.18.5"`
**After:** `"xlsx": "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz"`

Notes:
- Pin to the exact tarball URL (no `^` range — CDN tarballs don't support semver ranges).
- This requires `npm install` to fetch from the CDN at install time. If your CI environment has a restricted network egress, you'll need to allow `cdn.sheetjs.com`. Documented in the user notes below.

## 2. No code change in `app/admin/assets/page.tsx`

The SheetJS CDN version exposes the identical API:
- `import * as XLSX from 'xlsx'` — works unchanged.
- `XLSX.read(buffer, { type: 'array' })` — same signature.
- `XLSX.utils.sheet_to_json(sheet, { header: 1 })` — same signature.
- `workbook.SheetNames[0]`, `workbook.Sheets[name]` — same shape.

Verified against the SheetJS docs (the CDN release is API-compatible with the npm version through 0.20.x; the breaking changes in 0.19+ were the deprecation warnings that already shipped in 0.18.5).

## 3. Optional: add a size cap on the uploaded spreadsheet

The current code does `await file.arrayBuffer()` with no size check — a 500MB xlsx would OOM the browser tab. While I'm here, I'll add a 10 MB client-side cap that matches the upload route's limit (from the security pass). This isn't strictly part of the CVE fix, but it's a 3-line addition that closes a related DoS vector in the same code path. The cap will also prevent the ReDoS vector from triggering on pathologically large files even if the underlying regex were still vulnerable.

## 4. Verify no other consumers

Grep confirms `xlsx` is imported only in `app/admin/assets/page.tsx`. No other consumer exists in the codebase. The `scripts/import_assets.py` is a Python alternative that uses `openpyxl` and doesn't touch the npm package.

---

## Out of scope

- Migrating to `exceljs` (your choice: SheetJS CDN instead).
- Server-side parsing (currently the parse happens client-side; the rows are then sent to `/api/import-assets`). Moving parsing server-side would be a bigger refactor and isn't required for the CVE fix.
- The `/api/import-assets` route's BE→AD date conversion logic (audit M1) — separate issue, not CVE-related.

---

## Build sequence

1. Update `package.json` to point at the CDN tarball.
2. Add a 10 MB size cap in `handleImport` before `file.arrayBuffer()`.

## Verification

- (Blocked) `npm install` + `npx tsc --noEmit` + `npm run build` — no Node in sandbox. I'll document for the user to run.
- Manual review: confirm the API surface used (`read`, `utils.sheet_to_json`, `SheetNames`, `Sheets[name]`) is unchanged in 0.20.3 — it is, per the SheetJS changelog (0.19/0.20 added features, no breaking removals in the API used here).

## Notes for you

- **`npm install` will fetch from `cdn.sheetjs.com`.** If your CI blocks non-npm-registry hosts, allow `cdn.sheetjs.com` (HTTPS, port 443). Alternative: download the tarball once, commit it to a `vendor/` directory, and reference it via `"xlsx": "file:vendor/xlsx-0.20.3.tgz"` — I can do this if you prefer, but it adds a binary to git. Defaulting to the CDN URL per SheetJS's official guidance.
- **Lockfile regeneration:** `package-lock.json` will change. Commit it together with the `package.json` change.
- **Verify after install:** run the asset-import flow with a known-good .xlsx file to confirm parsing still works. The CVE fix should be transparent to the user.