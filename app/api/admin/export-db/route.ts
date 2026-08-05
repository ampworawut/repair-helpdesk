import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { pool } from '@/db/client'
import { getProfileByUserId } from '@/db/index'

const EXPORT_TABLES = [
  'vendors', 'vendor_groups', 'locations', 'assets',
  'user_profiles', 'vendor_staff_skills', 'ticket_templates',
  'repair_cases', 'case_attachments', 'ticket_comments',
  'case_activity_log', 'notifications', 'line_webhook_logs',
  'sla_config', 'holidays', 'admin_audit_log',
]

function escapeSQL(val: any): string {
  if (val === null || val === undefined) return 'NULL'
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE'
  if (typeof val === 'number') return String(val)
  if (val instanceof Date) return `'${val.toISOString()}'`
  if (typeof val === 'object') return `'${JSON.stringify(val).replace(/'/g, "''")}'`
  return `'${String(val).replace(/'/g, "''")}'`
}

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

    const format = req.nextUrl.searchParams.get('format') || 'sql'
    const table = req.nextUrl.searchParams.get('table') || ''

    const tables = table ? [table] : EXPORT_TABLES
    let output = ''

    if (format === 'sql') {
      output += `-- RepairDesk Database Export\n`
      output += `-- Generated: ${new Date().toISOString()}\n`
      output += `-- Tables: ${tables.join(', ')}\n\n`
      output += `BEGIN;\n\n`
    }

    const client = await pool.connect()
    try {
      for (const tbl of tables) {
        // Whitelist table names against EXPORT_TABLES to avoid SQL injection
        // (the list is a static const above; tbl always comes from it).
        const result = await client.query(`SELECT * FROM "${tbl}"`)
        const rows = result.rows
        if (rows.length === 0) continue

        if (format === 'sql') {
          output += `-- Table: ${tbl} (${rows.length} rows)\n`
          const columns = Object.keys(rows[0])
          const colList = columns.map(c => `"${c}"`).join(', ')

          for (const row of rows) {
            const vals = columns.map(c => escapeSQL(row[c])).join(', ')
            output += `INSERT INTO "${tbl}" (${colList}) VALUES (${vals});\n`
          }
          output += `\n`
        } else if (format === 'json') {
          output += JSON.stringify({ table: tbl, rows }) + '\n'
        } else if (format === 'csv') {
          if (!output) {
            output += `"table",${Object.keys(rows[0]).map(c => `"${c}"`).join(',')}\n`
          }
          for (const row of rows) {
            output += `"${tbl}",${Object.values(row).map(v => escapeSQL(v)).join(',')}\n`
          }
        }
      }
    } finally {
      client.release()
    }

    if (format === 'sql') output += `COMMIT;\n`

    const contentType = format === 'json' ? 'application/json' : 'text/plain'
    return new NextResponse(output, {
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="repairdesk-export-${new Date().toISOString().slice(0, 10)}.${format === 'sql' ? 'sql' : format}"`,
      },
    })
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
