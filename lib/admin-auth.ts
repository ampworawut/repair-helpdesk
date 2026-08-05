// lib/admin-auth.ts — shared guard for admin API routes.
//
// Replaces the per-route Supabase getSession() + role check with a single
// Auth.js session lookup + user_profiles role check. Returns the session
// (with user.id) on success, or null when the caller should respond with a
// 401/403 (the response is returned via the second element).
//
//   const [session, errRes] = await requireAdmin()
//   if (errRes) return errRes

import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getProfileByUserId } from '@/db/index'
import type { Session } from 'next-auth'

export async function requireAdmin(): Promise<
  [{ user: { id: string; email: string } } & Session, null] | [null, NextResponse]
> {
  const session = await auth()
  if (!session?.user?.id) {
    return [null, NextResponse.json({ error: 'Unauthorized' }, { status: 401 })]
  }

  const profile = await getProfileByUserId(session.user.id)
  if (!profile || profile.role !== 'admin') {
    return [null, NextResponse.json({ error: 'Admin only' }, { status: 403 })]
  }

  return [session as { user: { id: string; email: string } } & Session, null]
}

/** Like requireAdmin but only checks that the user is signed in (any role). */
export async function requireSession(): Promise<
  [{ user: { id: string; email: string } } & Session, null] | [null, NextResponse]
> {
  const session = await auth()
  if (!session?.user?.id) {
    return [null, NextResponse.json({ error: 'Unauthorized' }, { status: 401 })]
  }
  return [session as { user: { id: string; email: string } } & Session, null]
}
