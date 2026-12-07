import { NextRequest } from 'next/server'
import prisma from '@/lib/prisma'
import { verifyJWT, getAdminTokenFromRequest, normalizeRole } from '@/lib/auth'

export interface RequestActor {
  userId: string
  role: string
  isChef: boolean
}

const CHEF_RESTAURANT_TTL_MS = 30_000
const chefRestaurantCache = new Map<
  string,
  { restaurantId: string | null; restaurantName: string | null; expiresAt: number }
>()

/**
 * Extracts the authenticated staff/admin actor from the request JWT if present.
 */
export async function getRequestActor(request: NextRequest): Promise<RequestActor | null> {
  const token = getAdminTokenFromRequest(request)
  if (!token) return null
  const payload = await verifyJWT(token).catch(() => null)
  if (!payload?.userId) return null
  const role = normalizeRole(payload.role)
  return {
    userId: payload.userId,
    role,
    isChef: role === 'CHEF',
  }
}

/**
 * Resolves the restaurant assigned to a Chef (staffProfile -> organization -> first active restaurant)
 * with a short 30s in-memory cache for sub-millisecond API scoping.
 */
export async function resolveChefAssignedRestaurant(userId: string): Promise<{
  restaurantId: string | null
  restaurantName: string | null
}> {
  const cached = chefRestaurantCache.get(userId)
  if (cached && Date.now() < cached.expiresAt) {
    return { restaurantId: cached.restaurantId, restaurantName: cached.restaurantName }
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      staffProfile: {
        select: {
          restaurant: {
            select: { id: true, name: true },
          },
        },
      },
      organization: {
        select: {
          restaurants: {
            where: { deletedAt: null },
            orderBy: { createdAt: 'asc' },
            take: 1,
            select: { id: true, name: true },
          },
        },
      },
    },
  })

  let restaurant = user?.staffProfile?.restaurant || user?.organization?.restaurants?.[0] || null
  if (!restaurant) {
    restaurant = await prisma.restaurant.findFirst({
      where: { deletedAt: null, status: 'active' },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true },
    })
  }

  const result = {
    restaurantId: restaurant?.id || null,
    restaurantName: restaurant?.name || null,
  }
  chefRestaurantCache.set(userId, {
    ...result,
    expiresAt: Date.now() + CHEF_RESTAURANT_TTL_MS,
  })
  return result
}

export interface AdminAuthContext {
  userId: string
  email: string
  name: string
  role: string
  isSuperAdmin: boolean
  organizationId?: string | null
}

// In-memory cache for validated admin sessions (30s TTL)
// Drastically speeds up admin API endpoints by eliminating repeated DB roundtrips for session lookups
interface CachedAdminAuth {
  auth: AdminAuthContext
  expiresAt: number
}

const adminAuthCache = new Map<string, CachedAdminAuth>()

export function invalidateAdminAuthCache(userId?: string): void {
  if (userId) {
    adminAuthCache.delete(userId)
  } else {
    adminAuthCache.clear()
  }
}

export async function authenticateAdmin(
  request: NextRequest
): Promise<{ auth: AdminAuthContext | null; errorResponse?: { message: string; status: number } }> {
  try {
    const token = getAdminTokenFromRequest(request)
    const authHeader = request.headers.get('authorization')
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : null
    const sessionToken = token || bearerToken

    if (!sessionToken) {
      return {
        auth: null,
        errorResponse: { message: 'Unauthorized: Admin authentication session is required', status: 401 },
      }
    }

    const payload = await verifyJWT(sessionToken)
    if (!payload || !payload.userId) {
      return {
        auth: null,
        errorResponse: { message: 'Unauthorized: Invalid or expired session token', status: 401 },
      }
    }

    // Fast-path: Return cached authenticated admin context if still valid
    const cached = adminAuthCache.get(payload.userId)
    if (cached && Date.now() < cached.expiresAt) {
      return { auth: cached.auth }
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: {
        id: true,
        email: true,
        name: true,
        firstName: true,
        lastName: true,
        role: true,
        status: true,
        deletedAt: true,
        organizationId: true,
      },
    })

    if (!user || user.deletedAt) {
      adminAuthCache.delete(payload.userId)
      return {
        auth: null,
        errorResponse: { message: 'Unauthorized: Admin account not found or has been deactivated', status: 401 },
      }
    }

    const roleUpper = String(user.role).toUpperCase()
    const isSuperAdmin =
      roleUpper === 'SUPER_ADMIN' ||
      roleUpper === 'SUPERADMIN' ||
      user.role === 'super_admin'
    const isAdmin = roleUpper === 'ADMIN' || isSuperAdmin

    if (!isAdmin) {
      adminAuthCache.delete(payload.userId)
      return {
        auth: null,
        errorResponse: { message: 'Forbidden: Only administrators can access this resource', status: 403 },
      }
    }

    if (user.status !== 'active') {
      adminAuthCache.delete(payload.userId)
      return {
        auth: null,
        errorResponse: { message: 'Forbidden: Your admin account is currently inactive', status: 403 },
      }
    }

    const rawName = user.name || `${user.firstName || ''} ${user.lastName || ''}`.trim()
    const sanitizedName = isSuperAdmin && (!rawName || rawName.toLowerCase() === 'rajesh')
      ? 'Super Admin'
      : (rawName || (isSuperAdmin ? 'Super Admin' : 'Admin'))

    const authContext: AdminAuthContext = {
      userId: user.id,
      email: user.email,
      name: sanitizedName,
      role: user.role,
      isSuperAdmin,
      organizationId: user.organizationId,
    }

    // Store in cache for 30 seconds
    adminAuthCache.set(user.id, {
      auth: authContext,
      expiresAt: Date.now() + 30_000,
    })

    return { auth: authContext }
  } catch (error: any) {
    console.error('authenticateAdmin error:', error)
    return {
      auth: null,
      errorResponse: { message: 'Authentication error occurred', status: 500 },
    }
  }
}

