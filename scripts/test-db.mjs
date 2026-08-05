// scripts/test-db.mjs — smoke test for the Drizzle data-access layer against Neon.
// Run with: node --env-file=.env.local scripts/test-db.mjs
//
// Exercises the core data-access functions in db/index.ts to confirm the
// connection works and queries return correctly-typed results.

import { db, pool } from '../db/client.ts'
import * as data from '../db/index.ts'
import { sql } from 'drizzle-orm'

let passed = 0, failed = 0
function ok(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`) }
}

try {
  // 1. Locations (seeded)
  const locs = await data.listLocations()
  ok('listLocations returns 5', locs.length === 5, `got ${locs.length}`)
  ok('locations are typed (Location interface)', typeof locs[0]?.name === 'string' && 'sort_order' in locs[0])

  // 2. Holidays (seeded)
  const hols = await data.listHolidays()
  ok('listHolidays returns 20', hols.length === 20, `got ${hols.length}`)
  ok('holiday has date+name', !!hols[0]?.date && !!hols[0]?.name)

  // 3. SLA config (singleton)
  const sla = await data.getSlaConfig()
  ok('getSlaConfig returns row', !!sla, `got ${JSON.stringify(sla)}`)
  ok('sla response_hours is 4', sla?.responseHours === '4' || sla?.responseHours === '4.00', `got ${sla?.responseHours}`)

  // 4. Email config (singleton)
  const email = await data.getEmailConfig()
  ok('getEmailConfig returns row', !!email)

  // 5. Vendors / groups (empty — fresh DB)
  const vendors = await data.listVendors()
  ok('listVendors returns array (empty)', Array.isArray(vendors))
  const groups = await data.listVendorGroups()
  ok('listVendorGroups returns array', Array.isArray(groups))

  // 6. Cases (empty — fresh DB)
  const cases = await data.listRecentCases()
  ok('listRecentCases returns array', Array.isArray(cases))

  // 7. User creation + profile (the Auth.js two-step path)
  const testEmail = `test-${Date.now()}@example.com`
  const bcrypt = await import('bcryptjs')
  const hash = await bcrypt.hash('testpass123', 10)
  const created = await data.createUserWithProfile({
    email: testEmail, passwordHash: hash,
    displayName: 'Test User', role: 'admin',
  })
  ok('createUserWithProfile returns userId', !!created.userId)
  ok('createUserWithProfile returns profile', !!created.profile)
  ok('profile.role is admin', created.profile?.role === 'admin')

  // 8. Profile lookup
  const profile = await data.getProfileByUserId(created.userId)
  ok('getProfileByUserId finds the user', !!profile)
  ok('profile matches created', profile?.display_name === 'Test User')

  // 9. withUserCtx (transaction + SET app.user_id)
  await data.withUserCtx(created.userId, async (tx) => {
    const res = await tx.execute(sql`SELECT current_app_user_id() AS uid`)
    const uid = res.rows[0]?.uid
    ok('withUserCtx sets app.user_id', uid === created.userId, `got ${uid}`)
  })

  // 10. Cleanup: delete the test user (cascades to profile)
  await data.deleteUserCascade(created.userId)
  const gone = await data.getProfileByUserId(created.userId)
  ok('deleteUserCascade removes profile', gone === null)

  // 11. recordCaseEvent RPC (should return 0 for non-existent case)
  const inserted = await data.recordCaseEvent('00000000-0000-0000-0000-000000000000', 'case_created')
  ok('recordCaseEvent returns 0 for missing case', inserted === 0, `got ${inserted}`)

  // 12. Outbox (empty)
  const outbox = await data.listDueOutbox()
  ok('listDueOutbox returns array', Array.isArray(outbox))

  console.log(`\n${'='.repeat(50)}`)
  console.log(`RESULT: ${passed} passed, ${failed} failed`)
} catch (err) {
  console.error('\n❌ SMOKE TEST ERROR:', err.message)
  console.error(err.stack?.split('\n').slice(0, 5).join('\n'))
  failed++
} finally {
  await pool.end()
  process.exit(failed > 0 ? 1 : 0)
}
