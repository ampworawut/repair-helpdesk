// lib/auth.ts — server-side auth helpers.
//
// Replaces the Supabase-based getCurrentUser(). Uses Auth.js auth() to read
// the JWT session, then loads the profile row from Neon via Drizzle.
// The permission helpers (canCreateCase, etc.) are pure and unchanged.

import { auth } from '@/auth'
import { getProfileByUserId } from '@/db/index'
import type { UserProfile } from '@/types'

export async function getCurrentUser(): Promise<UserProfile | null> {
  const session = await auth()
  if (!session?.user?.id) return null
  return getProfileByUserId(session.user.id)
}

export async function getCurrentRole(): Promise<string | null> {
  const user = await getCurrentUser()
  return user?.role || null
}

export async function getCurrentUserId(): Promise<string | null> {
  const session = await auth()
  return session?.user?.id ?? null
}

export function canCreateCase(role: string | null): boolean {
  return role !== null && role !== 'vendor_staff'
}

export function canCloseCase(role: string | null, isOwner: boolean): boolean {
  if (!role) return false
  if (role === 'admin' || role === 'supervisor') return true
  if (role === 'helpdesk' && isOwner) return true
  return false
}

export function canChangeOwner(role: string | null): boolean {
  return role === 'admin' || role === 'supervisor'
}

export function isAdmin(role: string | null): boolean {
  return role === 'admin'
}
