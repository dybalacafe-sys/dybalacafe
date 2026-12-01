import { useEffect, useState } from 'react'
import type { AppProps } from 'next/app'
import Head from 'next/head'
import { useRouter } from 'next/router'
import { Inter, JetBrains_Mono } from 'next/font/google'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider } from '@/lib/AuthContext'
import { AppShellGate } from '@/components/AppShellGate'
import { Toaster } from 'react-hot-toast'
import '@/styles/globals.css'

const inter = Inter({ subsets: ['latin'], display: 'swap' })
const jetbrainsMono = JetBrains_Mono({ subsets: ['latin'], display: 'swap' })

const PAGE_TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/pos': 'POS',
  '/table-orders': 'Tables',
  '/orders': 'Orders',
  '/inventory': 'Inventory',
  '/expenses': 'Expenses & Vendors',
  '/customers': 'Customers & Credit',
  '/reports': 'Reports',
  '/users': 'Users',
  '/login': 'Login',
  '/setup': 'Setup',
}

export default function App({ Component, pageProps }: AppProps) {
  const router = useRouter()
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      })
  )

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {})
    }
  }, [])

  const pageTitle = PAGE_TITLES[router.pathname]
  const fullTitle = pageTitle ? `${pageTitle} | Dybala BMS` : 'Dybala BMS'

  return (
    <QueryClientProvider client={queryClient}>
      <Head>
        <title>{fullTitle}</title>
        <link rel="manifest" href="/manifest.json" />
        <meta name="theme-color" content="#2563eb" />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <style>{`:root {
          --font-inter: ${inter.style.fontFamily};
          --font-jetbrains-mono: ${jetbrainsMono.style.fontFamily};
        }`}</style>
      </Head>
      <AuthProvider queryClient={queryClient}>
        <AppShellGate Component={Component} pageProps={pageProps} />
        <Toaster position="top-right" />
      </AuthProvider>
    </QueryClientProvider>
  )
}
