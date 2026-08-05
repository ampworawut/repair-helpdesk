// app/api/auth/[...nextauth]/route.ts — Auth.js v5 route handlers.
// `handlers` is { GET, POST } from the central auth.ts config. Re-export
// them as named exports so Next.js App Router picks them up as route methods.
import { handlers } from '@/auth'

export const { GET, POST } = handlers
