import type { Metadata } from 'next'
import { Noto_Sans_Thai, JetBrains_Mono } from 'next/font/google'
import './globals.css'
import { Toaster } from 'sonner'
import AppLayout from '@/components/layout/app-layout'
import { ThemeProvider } from '@/contexts/theme-context'
import { SLAInit } from '@/components/sla-init'
import { KeyboardShortcuts } from '@/components/keyboard-shortcuts'
import { AuthSessionProvider } from '@/components/providers/session-provider'

// This app is fully dynamic — every page reads auth/session from cookies via
// Auth.js. Opt out of static prerendering at the root so `next build` doesn't
// try to evaluate pages at build time (which fails when env vars aren't
// present in the build environment).
export const dynamic = 'force-dynamic'

const notoSansThai = Noto_Sans_Thai({
  subsets: ['thai', 'latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-noto-sans-thai',
  display: 'swap',
})

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['500'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'RepairDesk',
  description: 'RepairDesk - Computer Repair Helpdesk',
  manifest: '/manifest.json',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="th" className={`${notoSansThai.variable} ${jetbrainsMono.variable}`}>
      <head>
        <link rel="manifest" href="/manifest.json" />
        <meta name="theme-color" content="#2563eb" />
      </head>
      <body className={notoSansThai.className}>
        <ThemeProvider>
          <AuthSessionProvider>
            <SLAInit />
            <KeyboardShortcuts />
            <AppLayout>{children}</AppLayout>
            <Toaster position="top-right" richColors />
          </AuthSessionProvider>
        </ThemeProvider>
        {process.env.NODE_ENV === 'production' && (
          <script dangerouslySetInnerHTML={{ __html: `
            if ('serviceWorker' in navigator) {
              window.addEventListener('load', function () {
                navigator.serviceWorker.register('/sw.js').catch(function () {});
              });
            }
          `}} />
        )}
      </body>
    </html>
  )
}
