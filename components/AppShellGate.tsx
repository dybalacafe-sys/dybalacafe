import { useEffect } from 'react'
import type { AppProps } from 'next/app'
import { useRouter } from 'next/router'
import { useAuth } from '@/lib/AuthContext'
import Layout from '@/components/Layout'
import { AppShellSkeleton, AuthCardSkeleton } from '@/components/Skeleton'

export const NO_LAYOUT_ROUTES = ['/login', '/setup']

export function AppShellGate({ Component, pageProps }: Pick<AppProps, 'Component' | 'pageProps'>) {
  const router = useRouter()
  const { user, token, loading, sidebarCollapsed } = useAuth()
  const isPublicRoute = NO_LAYOUT_ROUTES.includes(router.pathname)

  useEffect(() => {
    if (loading) return

    if (!isPublicRoute && (!user || !token)) {
      router.replace('/login')
    } else if (router.pathname === '/login' && user && token) {
      router.replace('/dashboard')
    }
  }, [loading, isPublicRoute, user, token, router])

  if (isPublicRoute) {
    if (loading || (router.pathname === '/login' && user && token)) {
      return <AuthCardSkeleton />
    }
    return <Component {...pageProps} />
  }

  if (loading || !user || !token) {
    return <AppShellSkeleton sidebarCollapsed={sidebarCollapsed} />
  }

  return (
    <Layout>
      <Component {...pageProps} />
    </Layout>
  )
}
