import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getProfileByUserId } from '@/db/index'
import { listS3Files, getS3PublicUrl, getS3DownloadUrl } from '@/lib/s3'

export async function GET(req: NextRequest) {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const profile = await getProfileByUserId(session.user.id)
    if (!profile || profile.role !== 'admin') {
      return NextResponse.json({ error: 'Admin only' }, { status: 403 })
    }

    const action = req.nextUrl.searchParams.get('action') || 'list'
    const prefix = req.nextUrl.searchParams.get('prefix') || ''

    if (action === 'list') {
      const files = await listS3Files(prefix || undefined)

      const fileList = files.map(f => ({
        name: f.key,
        size: f.size,
        lastModified: f.lastModified.toISOString(),
        url: getS3PublicUrl(f.key),
      }))

      const totalSize = fileList.reduce((sum, f) => sum + (f.size || 0), 0)
      return NextResponse.json({ bucket: process.env.AWS_S3_BUCKET, files: fileList, totalFiles: fileList.length, totalSize })
    }

    if (action === 'download') {
      const path = req.nextUrl.searchParams.get('path') || ''
      const url = await getS3DownloadUrl(path)
      return NextResponse.redirect(url)
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
