import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { uploadToS3 } from '@/lib/s3'

// Hard cap on a single uploaded file. The client compresses images first
// (see lib/compress.ts), but the server cannot trust that.
const MAX_FILE_BYTES = 10 * 1024 * 1024 // 10 MB

// MIME types we accept, keyed by their signature. Validated by magic bytes so
// a spoofed client-supplied Content-Type cannot smuggle HTML/SVG/executables.
const ALLOWED_SIGNATURES: { mime: string; ext: string; bytes: number[] }[] = [
  { mime: 'image/jpeg', ext: 'jpg', bytes: [0xff, 0xd8, 0xff] },
  { mime: 'image/png', ext: 'png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: 'image/gif', ext: 'gif', bytes: [0x47, 0x49, 0x46, 0x38] }, // GIF8
  { mime: 'image/webp', ext: 'webp', bytes: [0x52, 0x49, 0x46, 0x46] }, // RIFF (WebP container)
  { mime: 'application/pdf', ext: 'pdf', bytes: [0x25, 0x50, 0x44, 0x46] }, // %PDF
]

// UUID v4-shaped validation (good enough; Supabase IDs are UUIDs).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function detectMime(buf: Buffer): { mime: string; ext: string } | null {
  for (const sig of ALLOWED_SIGNATURES) {
    let match = true
    for (let i = 0; i < sig.bytes.length; i++) {
      if (buf[i] !== sig.bytes[i]) {
        match = false
        break
      }
    }
    if (match) return { mime: sig.mime, ext: sig.ext }
  }
  return null
}

// Sanitize an arbitrary user-supplied filename down to safe path characters.
function sanitizeFileName(name: string): string {
  const base = name.replace(/^.*[\\/]/, '') // drop any path components
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '_').replace(/\.{2,}/g, '.')
  const trimmed = cleaned.replace(/^[._]+|[._]+$/g, '')
  return (trimmed || 'file').slice(0, 80)
}

export async function POST(req: NextRequest) {
  // ---- Auth: build a session-scoped (anon) client so RLS applies ----
  const cookieStore = cookies()
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { get: (name: string) => cookieStore.get(name)?.value } }
  )
  const {
    data: { session },
  } = await supabase.auth.getSession()
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    // Reject obviously oversized requests early.
    const contentLength = Number(req.headers.get('content-length') || 0)
    if (contentLength && contentLength > MAX_FILE_BYTES * 1.5) {
      return NextResponse.json({ error: 'Request too large' }, { status: 413 })
    }

    const formData = await req.formData()
    const file = formData.get('file') as File | null
    const caseId = (formData.get('caseId') as string | null) || ''

    if (!file) {
      return NextResponse.json({ error: 'Missing file' }, { status: 400 })
    }
    if (!UUID_RE.test(caseId)) {
      return NextResponse.json({ error: 'Missing or invalid caseId' }, { status: 400 })
    }
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: `File exceeds ${MAX_FILE_BYTES} bytes` },
        { status: 413 }
      )
    }

    const buffer = Buffer.from(await file.arrayBuffer())

    // Validate by magic bytes (do not trust client-supplied MIME).
    const detected = detectMime(buffer)
    if (!detected) {
      return NextResponse.json(
        { error: 'Unsupported file type' },
        { status: 415 }
      )
    }

    // ---- Per-case authorization via RLS ----
    // The anon client is scoped to the caller's session. If RLS does not grant
    // them read access to this case, this returns no row and we reject.
    const { data: visibleCase, error: visErr } = await supabase
      .from('repair_cases')
      .select('id')
      .eq('id', caseId)
      .maybeSingle()

    if (visErr) {
      console.error('[upload] authz query error:', visErr.message)
      return NextResponse.json({ error: 'Authorization check failed' }, { status: 500 })
    }
    if (!visibleCase) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    // ---- Server-generated key (no path traversal possible) ----
    const safeName = sanitizeFileName(file.name || `upload.${detected.ext}`)
    const key = `${caseId}/${Date.now()}_${safeName}`

    await uploadToS3(key, buffer, detected.mime)

    return NextResponse.json({ success: true, key })
  } catch (err: unknown) {
    console.error('[upload] error:', err)
    return NextResponse.json({ error: 'Upload failed' }, { status: 500 })
  }
}
