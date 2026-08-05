'use client'

import { useState, useEffect } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import Link from 'next/link'
import { useSession, signOut } from 'next-auth/react'
import { UserProfile, UserRole, ROLE_LABELS } from '@/types'
import { NAV_ITEMS } from '@/lib/permissions'
import { cn } from '@/lib/cva'
import { ProfileProvider, useProfile } from '@/contexts/profile-context'
import { useTheme } from '@/contexts/theme-context'
import { Avatar } from '@/components/ui/avatar'
import { IconButton } from '@/components/ui/icon-button'
import Breadcrumbs from './breadcrumbs'
import {
  LayoutDashboard, ClipboardList, PlusCircle, Settings, Users, Building2,
  Monitor, MapPin, BarChart3, Menu, X, LogOut, ChevronDown, ChevronRight,
  Layers, FileText, Network, Clock, Calendar, Download, Sun, Moon, Mail,
  Bell, UserRound,
} from 'lucide-react'

const ICON_MAP: Record<string, React.ElementType> = {
  LayoutDashboard, ClipboardList, PlusCircle, Settings, Users, Building2,
  Monitor, MapPin, BarChart3, Layers, FileText, Network, Clock, Calendar,
  Download, Mail,
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const [profile, setProfile] = useState<UserProfile | null>(null)
  const pathname = usePathname()
  const router = useRouter()
  const { data: session, status } = useSession()
  const isAuthPage = pathname === '/login' || pathname.startsWith('/auth/callback')

  useEffect(() => {
    if (isAuthPage) return
    if (status === 'loading') return
    if (status === 'unauthenticated' || !session?.user?.id) {
      router.push('/login')
      return
    }
    // Load the profile (role, vendor_id, ...) from the server. The session JWT
    // only carries id + email, so we must fetch the profile row separately.
    fetch('/api/profile')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (data) setProfile(data as UserProfile) })
      .catch(() => { /* keep loading spinner */ })
  }, [isAuthPage, status, session, router])

  if (isAuthPage) return <>{children}</>
  if (!profile) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    )
  }

  return (
    <ProfileProvider profile={profile} loading={false}>
      <AppShell>{children}</AppShell>
    </ProfileProvider>
  )
}

function AppShell({ children }: { children: React.ReactNode }) {
  const profile = useProfile().profile!
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const { theme, toggle: toggleTheme } = useTheme()
  const [expandedMenus, setExpandedMenus] = useState<Set<string>>(new Set())
  const [notifCount, setNotifCount] = useState(0)
  const pathname = usePathname()
  const router = useRouter()
  const role = profile.role as UserRole | null
  const visibleNav = NAV_ITEMS.filter(item => role && item.roles.includes(role))

  // Notification badge: initial load + polling every 30s (replaces the Supabase
  // realtime subscription on the notifications table).
  useEffect(() => {
    let active = true
    async function refresh() {
      try {
        const res = await fetch('/api/notifications/count')
        if (!res.ok) return
        const data = await res.json()
        if (active && typeof data.count === 'number') setNotifCount(data.count)
      } catch { /* ignore */ }
    }
    refresh()
    const timer = setInterval(refresh, 30000)
    return () => { active = false; clearInterval(timer) }
  }, [profile.id])

  function toggleExpand(key: string) {
    setExpandedMenus(prev => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
  }

  async function handleSignOut() {
    await signOut({ redirect: false })
    router.push('/login')
  }

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      {/* Mobile drawer overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 bg-black/30 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Sidebar */}
      <aside className={cn(
        'fixed inset-y-0 left-0 z-50 flex w-[260px] flex-col border-r border-border bg-sidebar text-sidebar-foreground transition-transform lg:static lg:z-auto lg:translate-x-0',
        sidebarOpen ? 'translate-x-0' : '-translate-x-full'
      )}>
        {/* Brand */}
        <div className="flex items-center gap-3 border-b border-border px-5 py-[18px]">
          <div className="grid h-9 w-9 place-items-center rounded-[10px] bg-primary text-lg text-primary-foreground">🔧</div>
          <div>
            <div className="text-sm font-bold leading-tight">RepairDesk</div>
            <div className="text-[11px] text-muted-foreground">Repair Helpdesk</div>
          </div>
        </div>

        {/* Nav */}
        <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-3">
          {visibleNav.map(item => {
            const isActive = pathname === item.href
            const hasChildren = item.children && item.children.length > 0
            const isExpanded = expandedMenus.has(item.label)
            const Icon = ICON_MAP[item.icon]
            return (
              <div key={item.label}>
                <Link
                  href={hasChildren ? '#' : item.href}
                  onClick={(e) => {
                    if (hasChildren) { e.preventDefault(); toggleExpand(item.label) }
                    else setSidebarOpen(false)
                  }}
                  className={cn(
                    'flex items-center gap-3 rounded-[10px] px-3 py-2.5 text-[13px] transition-colors',
                    isActive
                      ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                      : 'text-sidebar-foreground hover:bg-muted'
                  )}
                >
                  {Icon && <Icon className="h-[18px] w-[18px] shrink-0 opacity-70" />}
                  <span className="flex-1">{item.label}</span>
                  {hasChildren && (
                    isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />
                  )}
                </Link>
                {hasChildren && isExpanded && (
                  <div className="mt-0.5 flex flex-col gap-0.5 pl-8">
                    {item.children!.map(child => {
                      const childActive = pathname === child.href
                      const ChildIcon = ICON_MAP[child.icon]
                      return (
                        <Link
                          key={child.href} href={child.href}
                          onClick={() => setSidebarOpen(false)}
                          className={cn(
                            'flex items-center gap-2 rounded-[10px] px-3 py-2 text-[13px] transition-colors',
                            childActive
                              ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                              : 'text-muted-foreground hover:bg-muted'
                          )}
                        >
                          {ChildIcon && <ChildIcon className="h-4 w-4" />}
                          {child.label}
                        </Link>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </nav>

        {/* Footer */}
        <div className="flex items-center gap-2.5 border-t border-border p-3">
          <Avatar name={profile.display_name} size="md" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium text-sidebar-foreground">{profile.display_name}</div>
            <div className="text-[11px] text-muted-foreground">{role && ROLE_LABELS[role]}</div>
          </div>
          <Link href="/profile" onClick={() => setSidebarOpen(false)}>
            <IconButton label="โปรไฟล์" className="h-8 w-8 border-0"><UserRound className="h-4 w-4" /></IconButton>
          </Link>
          <IconButton label="ออกจากระบบ" onClick={handleSignOut} className="h-8 w-8 border-0 text-destructive hover:bg-[color-mix(in_srgb,var(--destructive)_10%,transparent)]">
            <LogOut className="h-4 w-4" />
          </IconButton>
        </div>
      </aside>

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[60px] shrink-0 items-center gap-3 border-b border-border bg-background px-5">
          <IconButton label="เมนู" className="lg:hidden" onClick={() => setSidebarOpen(!sidebarOpen)}>
            {sidebarOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </IconButton>
          <Breadcrumbs />
          <div className="flex-1" />
          <IconButton label={theme === 'dark' ? 'สวิตช์ธีมสว่าง' : 'สวิตช์ธีมมืด'} onClick={toggleTheme}>
            {theme === 'dark' ? <Sun className="h-[18px] w-[18px] text-yellow-500" /> : <Moon className="h-[18px] w-[18px] text-muted-foreground" />}
          </IconButton>
          <Link href="/" className="relative">
            <IconButton label="การแจ้งเตือน">
              <Bell className="h-[18px] w-[18px] text-muted-foreground" />
              {notifCount > 0 && (
                <span className="absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-background bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground">
                  {notifCount > 9 ? '9+' : notifCount}
                </span>
              )}
            </IconButton>
          </Link>
        </header>

        <main className="flex-1 overflow-auto p-4 lg:p-6">
          {children}
        </main>
      </div>
    </div>
  )
}
