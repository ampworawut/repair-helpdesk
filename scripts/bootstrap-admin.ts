// scripts/bootstrap-admin.ts — creates the first admin user on a fresh Neon DB.
// Run with: npx tsx --env-file=.env.local scripts/bootstrap-admin.ts
//
// Creates an admin@repairdesk.local user with a known password so you can
// log in and provision real users via the admin panel. CHANGE THE PASSWORD
// after first login.

import bcrypt from 'bcryptjs'
import { db, pool } from '../db/client'
import { users, userProfiles } from '../db/schema'
import { eq, sql } from 'drizzle-orm'

async function main() {
  const email = 'admin@repairdesk.local'
  const password = 'admin123456'

  // Check if any user already exists.
  const existing = await db.select({ count: sql<number>`count(*)::int` }).from(users)
  if ((existing[0]?.count ?? 0) > 0) {
    const row = await db.select({ email: users.email }).from(users).limit(1)
    console.log('A user already exists:', row[0]?.email, '— skipping bootstrap.')
    await pool.end()
    return
  }

  const hash = bcrypt.hashSync(password, 10)

  const [userRow] = await db.insert(users).values({
    email,
    passwordHash: hash,
    emailVerified: new Date(),
  }).returning({ id: users.id })

  await db.insert(userProfiles).values({
    id: userRow.id,
    displayName: 'Administrator',
    role: 'admin',
    email,
    isActive: true,
  })

  console.log('✓ Admin user created on Neon')
  console.log('  Email:   ', email)
  console.log('  Password:', password)
  console.log('  User ID: ', userRow.id)
  console.log('')
  console.log('⚠️  Change this password after first login!')
  await pool.end()
}

main().catch((err) => {
  console.error('Bootstrap failed:', err.message)
  process.exit(1)
})
