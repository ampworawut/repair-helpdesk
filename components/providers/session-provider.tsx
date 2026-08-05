'use client'

import { SessionProvider } from 'next-auth/react'

// Client-side SessionProvider wrapper. Required for next-auth/react hooks
// (signIn, useSession) to work in client components. Placed at the root.
export function AuthSessionProvider({ children }: { children: React.ReactNode }) {
  return <SessionProvider>{children}</SessionProvider>
}
