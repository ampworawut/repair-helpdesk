// auth.ts — Auth.js v5 configuration (root-level, per the v5 convention).
//
// Replaces Supabase Auth entirely. Uses the Credentials provider
// (email + password) with bcrypt password verification against the Neon
// `users` table. Sessions are stateless JWTs (strategy: 'jwt') per the
// migration decision — the cookie carries only { sub, email }; role and
// vendor_id are loaded fresh from user_profiles per-request (same pattern
// as the original Supabase app, where the JWT didn't carry role either).
//
// `auth()` is the server-side session reader (middleware, server components,
// API routes). `signIn` / `signOut` are the client-side action helpers.

import NextAuth, { type DefaultSession } from 'next-auth'
import Credentials from 'next-auth/providers/credentials'
import bcrypt from 'bcryptjs'
import { getUserByEmail } from '@/db/index'

// Extend the session type so `user.id` is typed (Auth.js includes it but
// TS doesn't know without this declaration).
declare module 'next-auth' {
  interface Session {
    user: {
      id: string
      email: string
    } & DefaultSession['user']
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  // JWT strategy — stateless, no sessions table needed. The token carries
  // only sub (user id) and email. Role/vendor_id are NOT in the token;
  // they're loaded from user_profiles per-request via db/index.ts.
  session: { strategy: 'jwt' },

  providers: [
    Credentials({
      name: 'credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        const email = credentials?.email
        const password = credentials?.password
        if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
          return null
        }

        const userRow = await getUserByEmail(email.toLowerCase())
        if (!userRow) return null

        // Verify the bcrypt hash. compareSync returns false on any mismatch
        // or malformed hash — never throws, so no try/catch needed.
        const valid = bcrypt.compareSync(password, userRow.passwordHash)
        if (!valid) return null

        // Return the minimal user object that becomes the JWT payload.
        return {
          id: userRow.id,
          email: userRow.email,
        }
      },
    }),
  ],

  callbacks: {
    // On sign-in, the JWT is seeded with the user id + email.
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id!
        token.email = user.email!
      }
      return token
    },

    // Session is derived from the JWT on every request. We include id so
    // server code can look up the profile via db.getProfileByUserId().
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string
        session.user.email = token.email as string
      }
      return session
    },
  },

  pages: {
    signIn: '/login',
  },

  // A non-secret default is fine for dev; production MUST set AUTH_SECRET.
  // Fail-closed behavior happens at runtime: if AUTH_SECRET is unset, Auth.js
  // will throw on first request, which is loud and obvious.
  secret: process.env.AUTH_SECRET,
})
