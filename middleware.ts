// middleware.ts — request-level auth gate using Auth.js v5.
//
// Replaces the Supabase-ssr middleware. auth() reads the JWT session cookie
// and attaches `auth` (the session or null) to the request. We then gate:
//   - public paths: login, auth callback, line webhook, notify, cron, auth/*
//   - everything else: redirect to /login if no session
//   - /admin/*: additionally check user_profiles.role === 'admin' via Neon
//
// The admin check requires a DB query (Neon) per /admin request — acceptable
// for an internal helpdesk. The query is a single indexed lookup on
// user_profiles PK.

import { auth } from '@/auth'
import { NextResponse } from 'next/server'
import { getProfileByUserId } from '@/db/index'
import type { UserRole } from '@/types'

const PUBLIC_PATHS = [
  '/login',
  '/auth',
  '/api/auth', // Auth.js own routes (sign-in, sign-out, session, csrf)
  '/api/line/webhook',
  '/api/notify',
  '/api/cron', // authenticated by CRON_SECRET bearer, not session
]

const ADMIN_PATHS = ['/admin']

export default auth(async (req) => {
  const pathname = req.nextUrl.pathname

  // Allow public paths through.
  if (PUBLIC_PATHS.some((p) => pathname.startsWith(p))) {
    // If already logged in and hitting /login, redirect to dashboard.
    if (req.auth && pathname === '/login') {
      return NextResponse.redirect(new URL('/', req.url))
    }
    return NextResponse.next()
  }

  // Require auth for all other paths.
  if (!req.auth?.user?.id) {
    const loginUrl = new URL('/login', req.url)
    loginUrl.searchParams.set('next', pathname)
    return NextResponse.redirect(loginUrl)
  }

  // Admin gate: load the profile and check role.
  if (ADMIN_PATHS.some((p) => pathname.startsWith(p))) {
    const profile = await getProfileByUserId(req.auth.user.id)
    const role = profile?.role as UserRole | undefined
    if (role !== 'admin') {
      return NextResponse.redirect(new URL('/', req.url))
    }
  }

  return NextResponse.next()
})

export const config = {
  // Match everything except static assets and public files.
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
