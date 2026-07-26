'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ChevronRight, Home } from 'lucide-react'

const LABELS: Record<string, string> = {
  cases: 'เคสซ่อมทั้งหมด',
  new: 'แจ้งซ่อมใหม่',
  batch: 'สร้างหลายเคส',
  admin: 'จัดการระบบ',
  users: 'ผู้ใช้งาน',
  vendors: 'ผู้ให้เช่า',
  'vendor-groups': 'กลุ่มบริษัท',
  assets: 'เครื่องคอมพิวเตอร์',
  locations: 'สถานที่',
  templates: 'เทมเพลต',
  sla: 'ตั้งค่า SLA',
  holidays: 'วันหยุด',
  export: 'ส่งออกข้อมูล',
  email: 'ตั้งค่าอีเมล',
  reports: 'รายงาน',
  profile: 'โปรไฟล์',
  edit: 'แก้ไข',
}

function isUUID(seg: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)
}

export default function Breadcrumbs() {
  const pathname = usePathname()
  const segments = pathname.split('/').filter(Boolean)

  if (segments.length <= 1) return null

  return (
    <nav className="mb-4 flex items-center gap-1.5 text-[13px] text-muted-foreground">
      <Link href="/" className="transition-colors hover:text-primary"><Home className="h-4 w-4" /></Link>
      {segments.map((seg, i) => {
        const href = '/' + segments.slice(0, i + 1).join('/')
        const isLast = i === segments.length - 1
        // Skip UUID segments (case IDs, asset IDs, etc.)
        if (isUUID(seg)) return null
        const label = LABELS[seg] || seg
        return (
          <span key={seg} className="flex items-center gap-1.5">
            <span className="opacity-50">/</span>
            {isLast ? (
              <span className="font-medium text-foreground">{label}</span>
            ) : (
              <Link href={href} className="transition-colors hover:text-primary">{label}</Link>
            )}
          </span>
        )
      })}
    </nav>
  )
}
