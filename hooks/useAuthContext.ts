/**
 * Hook to fetch and cache current user auth context
 * Instant 0ms initial render with SWR background revalidation
 */

import { useEffect, useState, useCallback } from 'react'

export interface AuthContext {
  id: string
  name: string
  email: string
  role: string
  organizationId: string
  restaurantId: string
  branchId: string
  restaurantName: string
  branchName: string
}

export interface UseAuthContextReturn {
  auth: AuthContext | null
  loading: boolean
  error: string | null
  refetch: () => Promise<void>
}

// Client-side in-memory singleton cache (per window/tab)
let memoryAuthCache: AuthContext | null = null
let inFlightAuthPromise: Promise<AuthContext | null> | null = null
let lastAuthFetchAt = 0
const AUTH_FRESH_WINDOW_MS = 5000

const AUTH_CONTEXT_KEY = 'rms_auth_context'
const WINDOW_TOKEN_KEY = 'rms_window_token'
const WINDOW_SESSION_TYPE_KEY = 'rms_window_session_type'

function getInitialAuth(): AuthContext | null {
  if (memoryAuthCache) return memoryAuthCache
  if (typeof window !== 'undefined') {
    try {
      // Strictly use sessionStorage (per-window isolated) — never read shared localStorage
      const stored = sessionStorage.getItem(AUTH_CONTEXT_KEY)
      if (stored) {
        const parsed = JSON.parse(stored)
        memoryAuthCache = parsed
        return parsed
      }
    } catch {
      // Ignore storage errors
    }
  }
  return null
}

export function seedAuthCache(
  auth: Partial<AuthContext> & { id: string; email: string; role: string },
  token?: string,
  sessionType?: 'staff' | 'customer'
) {
  const fullAuth: AuthContext = {
    id: auth.id,
    name: auth.name || 'Admin',
    email: auth.email,
    role: auth.role,
    organizationId: auth.organizationId || '',
    restaurantId: auth.restaurantId || '089c77df-cd5e-4233-b6f1-b35f17631e5b',
    branchId: auth.branchId || 'da3f7b7b-3e87-44cb-a69c-27b3e886922e',
    restaurantName: auth.restaurantName || 'RestoSphere',
    branchName: auth.branchName || 'Mumbai Central',
  }
  memoryAuthCache = fullAuth
  lastAuthFetchAt = Date.now()
  inFlightAuthPromise = null
  if (typeof window !== 'undefined') {
    try {
      sessionStorage.setItem(AUTH_CONTEXT_KEY, JSON.stringify(fullAuth))
      if (token) {
        sessionStorage.setItem(WINDOW_TOKEN_KEY, token)
        const resolvedType =
          sessionType || (String(auth.role).toUpperCase() === 'CUSTOMER' ? 'customer' : 'staff')
        sessionStorage.setItem(WINDOW_SESSION_TYPE_KEY, resolvedType)
      }
    } catch {
      // Ignore
    }
  }
}

export function clearAuthCache() {
  memoryAuthCache = null
  inFlightAuthPromise = null
  lastAuthFetchAt = 0
  if (typeof window !== 'undefined') {
    try {
      sessionStorage.removeItem(AUTH_CONTEXT_KEY)
      sessionStorage.removeItem(WINDOW_TOKEN_KEY)
      sessionStorage.removeItem(WINDOW_SESSION_TYPE_KEY)
      localStorage.removeItem(AUTH_CONTEXT_KEY)
    } catch {
      // Ignore
    }
  }
}

async function fetchSharedAuthContext(force = false): Promise<AuthContext | null> {
  if (!force && memoryAuthCache && Date.now() - lastAuthFetchAt < AUTH_FRESH_WINDOW_MS) {
    return memoryAuthCache
  }
  if (!force && inFlightAuthPromise) {
    return inFlightAuthPromise
  }

  inFlightAuthPromise = (async () => {
    try {
      const response = await fetch('/api/auth/me', { cache: 'no-store' })
      const data = await response.json()

      if (!response.ok || !data.success) {
        throw new Error(data.error || data.message || 'Failed to fetch auth context')
      }

      if (data.data) {
        memoryAuthCache = data.data
        lastAuthFetchAt = Date.now()
        if (typeof window !== 'undefined') {
          try {
            sessionStorage.setItem(AUTH_CONTEXT_KEY, JSON.stringify(data.data))
          } catch {
            // Ignore
          }
        }
        return data.data as AuthContext
      }
      return null
    } finally {
      inFlightAuthPromise = null
    }
  })()

  return inFlightAuthPromise
}

export function useAuthContext(): UseAuthContextReturn {
  const initial = getInitialAuth()
  const [auth, setAuth] = useState<AuthContext | null>(initial)
  // If we already have cached auth, do not show loading screen (0ms paint!)
  const [loading, setLoading] = useState(!initial)
  const [error, setError] = useState<string | null>(null)

  const runFetch = useCallback(async (force: boolean) => {
    try {
      if (!memoryAuthCache) {
        setLoading(true)
      }
      setError(null)
      const result = await fetchSharedAuthContext(force)
      if (result) {
        setAuth(result)
      }
    } catch (err: any) {
      setError(err.message || 'Failed to fetch auth context')
      if (!memoryAuthCache) {
        setAuth(null)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  const refetch = useCallback(() => runFetch(true), [runFetch])

  useEffect(() => {
    runFetch(false)
  }, [runFetch])

  return { auth, loading, error, refetch }
}
