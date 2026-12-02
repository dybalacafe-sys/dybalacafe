'use client'

import { createContext, useContext, useEffect, useState, ReactNode } from 'react'
import { useRouter } from 'next/router'
import type { QueryClient } from '@tanstack/react-query'
import { Permissions, ModuleKey, ModulePermission, parsePermissions, can as canCheck, DEFAULT_PERMISSIONS } from './permissions'
import { usePosStore } from './stores/posStore'

export interface Outlet {
  id: number
  name: string
  code: string
  typeId: number
  posEnabled: boolean
  hasTables: boolean
  usesRecipes: boolean
  active: boolean
  type?: { id: number; name: string; code: string }
  terminals?: { id: number; name: string; active: boolean }[]
}

export interface AuthUser {
  userId: number
  name: string
  email: string
  role: string
  permissions: Permissions
}

export interface AuthContextType {
  user: AuthUser | null
  token: string | null
  outlets: Outlet[]
  selectedOutlet: Outlet | null
  setSelectedOutlet: (outlet: Outlet) => void
  refreshOutlets: () => Promise<void>
  login: (token: string, user: AuthUser) => Promise<void>
  logout: () => void
  loading: boolean
  sidebarCollapsed: boolean
  toggleSidebarCollapsed: () => void
  can: (module: ModuleKey, action: keyof ModulePermission) => boolean
}

export const AuthContext = createContext<AuthContextType>({
  user: null,
  token: null,
  outlets: [],
  selectedOutlet: null,
  setSelectedOutlet: () => {},
  refreshOutlets: async () => {},
  login: async () => {},
  logout: () => {},
  loading: true,
  sidebarCollapsed: false,
  toggleSidebarCollapsed: () => {},
  can: () => false,
})

function clearStoredAuth() {
  if (typeof window === 'undefined') return
  localStorage.removeItem('bms_token')
  localStorage.removeItem('bms_user')
  localStorage.removeItem('bms_outlet_id')
}

export function resetClientCaches(
  queryClient?: Pick<QueryClient, 'clear' | 'removeQueries' | 'invalidateQueries'>,
  mode: 'auth' | 'outlet' = 'auth'
) {
  usePosStore.getState().resetAll()
  if (!queryClient) return
  if (mode === 'auth') {
    queryClient.clear()
  } else {
    queryClient.removeQueries({ type: 'inactive' })
    queryClient.invalidateQueries()
  }
}

export function resolveSelectedOutlet(outlets: Outlet[], savedOutletId: string | null): Outlet | null {
  if (outlets.length === 0) return null
  if (savedOutletId) {
    const found = outlets.find((o) => o.id.toString() === savedOutletId)
    if (found) return found
  }
  return outlets[0]
}

export function AuthProvider({
  children,
  queryClient,
}: {
  children: ReactNode
  queryClient?: QueryClient
}) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [outlets, setOutlets] = useState<Outlet[]>([])
  const [selectedOutlet, setSelectedOutletState] = useState<Outlet | null>(null)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [loading, setLoading] = useState(true)
  const router = useRouter()

  const refreshOutlets = async (userToken = token) => {
    if (!userToken) return
    try {
      const res = await fetch('/api/outlets', {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userToken}`,
        },
        credentials: 'include',
      })
      if (!res.ok) {
        if (res.status === 401) {
          setOutlets([])
          setSelectedOutletState(null)
        }
        return
      }
      const data = await res.json()
      if (!Array.isArray(data)) {
        setOutlets([])
        setSelectedOutletState(null)
        return
      }
      setOutlets(data)

      const savedOutletId = localStorage.getItem('bms_outlet_id')
      const resolved = resolveSelectedOutlet(data, savedOutletId)
      setSelectedOutletState(resolved)
      if (resolved && resolved.id.toString() !== savedOutletId) {
        localStorage.setItem('bms_outlet_id', resolved.id.toString())
      }
    } catch (e) {
      console.error('Failed to load outlets', e)
    }
  }

  const setSelectedOutlet = (outlet: Outlet) => {
    const changed = selectedOutlet?.id !== outlet.id
    setSelectedOutletState(outlet)
    localStorage.setItem('bms_outlet_id', outlet.id.toString())
    if (changed) {
      resetClientCaches(queryClient, 'outlet')
    }
  }

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev
      if (typeof window !== 'undefined') {
        localStorage.setItem('bms_sidebar_collapsed', String(next))
      }
      return next
    })
  }

  useEffect(() => {
    let cancelled = false

    const initAuthAndConfig = async () => {
      // Load persisted UI settings/config first
      setSidebarCollapsed(localStorage.getItem('bms_sidebar_collapsed') === 'true')

      const savedToken = localStorage.getItem('bms_token')
      const savedUser = localStorage.getItem('bms_user')

      if (!savedToken) {
        if (!cancelled) setLoading(false)
        return
      }

      let fallbackUser: AuthUser | null = null
      if (savedUser) {
        try {
          const parsed = JSON.parse(savedUser)
          fallbackUser = {
            ...parsed,
            userId: parsed.userId ?? parsed.id,
            permissions: parsePermissions(parsed.permissions),
          }
        } catch {
          localStorage.removeItem('bms_user')
        }
      }

      try {
        // Verify auth session and load outlet/system config in parallel before unlocking UI
        const [meRes] = await Promise.all([
          fetch('/api/auth/me', {
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${savedToken}`,
            },
            credentials: 'include',
          }),
          refreshOutlets(savedToken),
        ])

        if (cancelled) return

        if (meRes.status === 401) {
          clearStoredAuth()
          resetClientCaches(queryClient, 'auth')
          fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {})
          setToken(null)
          setUser(null)
          setOutlets([])
          setSelectedOutletState(null)
          return
        }

        if (meRes.ok) {
          const meData = await meRes.json().catch(() => null)
          if (meData?.user) {
            const freshUser: AuthUser = {
              userId: meData.user.id ?? meData.user.userId,
              name: meData.user.name,
              email: meData.user.email,
              role: meData.user.role,
              permissions: parsePermissions(meData.user.permissions),
            }
            localStorage.setItem('bms_user', JSON.stringify(freshUser))
            setToken(savedToken)
            setUser(freshUser)
            return
          }
        }

        // Non-401 transient error: use cached user if available
        if (fallbackUser) {
          setToken(savedToken)
          setUser(fallbackUser)
        } else {
          clearStoredAuth()
          resetClientCaches(queryClient, 'auth')
          setToken(null)
          setUser(null)
        }
      } catch (err) {
        console.error('Auth initialization error:', err)
        if (!cancelled) {
          if (fallbackUser) {
            setToken(savedToken)
            setUser(fallbackUser)
          } else {
            clearStoredAuth()
            resetClientCaches(queryClient, 'auth')
            setToken(null)
            setUser(null)
          }
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    initAuthAndConfig()

    return () => {
      cancelled = true
    }
  }, [])

  const login = async (newToken: string, newUser: AuthUser) => {
    setLoading(true)
    try {
      // Clear previous user's caches, cart state, and outlet selection before loading the new session
      clearStoredAuth()
      resetClientCaches(queryClient, 'auth')
      const userWithPerms = { ...newUser, permissions: parsePermissions(newUser.permissions) }
      localStorage.setItem('bms_token', newToken)
      localStorage.setItem('bms_user', JSON.stringify(userWithPerms))
      await refreshOutlets(newToken)
      setToken(newToken)
      setUser(userWithPerms)
    } finally {
      setLoading(false)
    }
  }

  const logout = () => {
    clearStoredAuth()
    resetClientCaches(queryClient, 'auth')
    fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {})
    setToken(null)
    setUser(null)
    setOutlets([])
    setSelectedOutletState(null)
    router.push('/login')
  }

  const can = (module: ModuleKey, action: keyof ModulePermission): boolean => {
    if (!user) return false
    return canCheck(user.permissions ?? DEFAULT_PERMISSIONS, user.role, module, action)
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        outlets,
        selectedOutlet,
        setSelectedOutlet,
        refreshOutlets,
        login,
        logout,
        loading,
        sidebarCollapsed,
        toggleSidebarCollapsed,
        can,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)

export async function apiFetch(
  url: string,
  options: RequestInit = {},
  token?: string | null,
  outletId?: number | null
): Promise<unknown> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  }
  if (token) headers['Authorization'] = `Bearer ${token}`

  // Attach active outlet if available
  const activeOutletId =
    outletId ||
    (typeof window !== 'undefined' ? localStorage.getItem('bms_outlet_id') : null)
  if (activeOutletId) {
    headers['x-outlet-id'] = activeOutletId.toString()
  }

  const res = await fetch(url, { ...options, headers, credentials: 'include' })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error((data && typeof data === 'object' && 'error' in data ? String(data.error) : null) || `Request failed (HTTP ${res.status})`)
  return data
}
