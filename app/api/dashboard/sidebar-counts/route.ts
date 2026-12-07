/**
 * GET /api/dashboard/sidebar-counts?branchId=<id>
 * Get sidebar badge counts from PostgreSQL via Prisma - High Performance Parallelized & Cached
 */

import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { startOfDay, endOfDay } from 'date-fns'
import type { SidebarCounts } from '@/types/dashboard'
import { successResponse, errorResponse, ApiResponse } from '@/api/utils/responses'
import {
  getCachedSidebarCounts,
  setCachedSidebarCounts,
  getCachedBranchMeta,
  setCachedBranchMeta,
} from '@/lib/dashboard-cache'
import { getCustomerSession } from '@/lib/customer-auth'
import { verifyJWT, getAdminTokenFromRequest } from '@/lib/auth'

const STAFF_ROLES = new Set([
  'SUPER_ADMIN',
  'SUPERADMIN',
  'ADMIN',
  'MANAGER',
  'RESTAURANT_OWNER',
  'BRANCH_MANAGER',
  'COUNTER_MANAGER',
  'WAITER',
  'CHEF',
  'CASHIER',
  'STAFF',
  'DJ',
  'VENDOR',
  'INVENTORY_MANAGER',
])

export async function GET(request: NextRequest): Promise<NextResponse<ApiResponse<SidebarCounts>>> {
  try {
    const url = new URL(request.url)
    const branchIdParam = url.searchParams.get('branchId')
    const queryCustomerId = url.searchParams.get('customerId') || url.searchParams.get('userId')
    const queryRole = (url.searchParams.get('role') || '').toUpperCase().trim()

    // Fast role detection — verify staff/admin JWT BEFORE customer cookie
    // so a leftover customer_session cookie never hides staff sidebar badge counts.
    let customerId: string | null = queryRole === 'CUSTOMER' && queryCustomerId ? queryCustomerId : null
    let isCustomer = queryRole === 'CUSTOMER'
    let staffUserId: string | null = null

    if (isCustomer) {
      if (!customerId) {
        const customerSession = await getCustomerSession(request)
        customerId = customerSession?.customerId || null
      }
    } else {
      const adminCookie = getAdminTokenFromRequest(request)
      if (adminCookie) {
        const payload = await verifyJWT(adminCookie)
        const roleUpper = String(payload?.role || '').toUpperCase().trim()
        if (payload?.userId) {
          if (STAFF_ROLES.has(roleUpper)) {
            isCustomer = false
            staffUserId = payload.userId
          } else {
            isCustomer = roleUpper === 'CUSTOMER'
            const cust = await prisma.customer.findFirst({
              where: {
                OR: [
                  { id: payload.userId },
                  ...(payload.email
                    ? [{ email: { equals: payload.email, mode: 'insensitive' as const } }]
                    : []),
                ],
              },
              select: { id: true },
            })
            if (cust) {
              customerId = cust.id
              isCustomer = true
            }
          }
        }
      }

      if (!staffUserId && !customerId && !isCustomer) {
        const customerSession = await getCustomerSession(request)
        if (customerSession?.customerId) {
          customerId = customerSession.customerId
          isCustomer = true
        } else if (customerSession?.role === 'CUSTOMER') {
          isCustomer = true
        }
      }
    }

    if (!staffUserId && !customerId && queryCustomerId) {
      customerId = queryCustomerId
      isCustomer = true
    }

    // Strict Customer counts isolation: only count active orders belonging to this customer
    if (isCustomer) {
      let customerLiveOrders = 0
      if (customerId && customerId !== 'customer') {
        customerLiveOrders = await prisma.order.count({
          where: {
            customerId: customerId,
            deletedAt: null,
            status: {
              in: ['pending', 'confirmed', 'preparing', 'ready', 'accepted', 'PENDING', 'PREPARING', 'READY', 'ACCEPTED'],
            },
          },
        }).catch(() => 0)
      }

      const customerCounts: SidebarCounts = {
        reservations: 0,
        liveOrders: customerLiveOrders,
        inventoryAlerts: 0,
        kitchenLive: customerLiveOrders > 0,
        posLive: false,
      }

      return NextResponse.json(
        successResponse(customerCounts, 'Customer sidebar counts retrieved')
      )
    }

    // 2. Resolve branch & organization (with in-memory branch meta cache)
    let branchId = branchIdParam
    let organizationId: string | null = null
    if (branchId) {
      const cachedBranch = getCachedBranchMeta(branchId)
      if (cachedBranch?.organizationId) {
        organizationId = cachedBranch.organizationId
      } else {
        const branchRow = await prisma.branch.findUnique({
          where: { id: branchId },
          select: { id: true, organizationId: true, restaurantId: true },
        }).catch(() => null)
        if (branchRow) {
          organizationId = branchRow.organizationId
          setCachedBranchMeta(branchRow)
        }
      }
    } else {
      const cachedBranch = getCachedBranchMeta(null)
      if (cachedBranch) {
        branchId = cachedBranch.id
        organizationId = cachedBranch.organizationId || null
      } else {
        const defaultBranch = await prisma.branch.findFirst({
          select: { id: true, organizationId: true, restaurantId: true },
        })
        if (defaultBranch) {
          branchId = defaultBranch.id
          organizationId = defaultBranch.organizationId
          setCachedBranchMeta(defaultBranch)
        }
      }
    }

    if (!organizationId && staffUserId) {
      const userRow = await prisma.user.findUnique({
        where: { id: staffUserId },
        select: { organizationId: true },
      }).catch(() => null)
      organizationId = userRow?.organizationId || null
    }

    const cacheKey = organizationId || branchIdParam || 'default'

    // 1. Ultra-fast in-memory cache hit (< 1ms)
    const cached = getCachedSidebarCounts(cacheKey)
    if (cached) {
      return NextResponse.json(
        successResponse(cached, 'Sidebar counts retrieved from cache'),
        {
          headers: {
            'X-Cache': 'HIT',
            'Cache-Control': 'private, max-age=5, stale-while-revalidate=10',
          },
        }
      )
    }

    const today = new Date()
    const localTodayStart = startOfDay(today)
    const utcTodayStart = new Date(today)
    utcTodayStart.setUTCHours(0, 0, 0, 0)
    const todayStart = localTodayStart < utcTodayStart ? localTodayStart : utcTodayStart
    const todayEnd = endOfDay(today)

    // 3. Ultra-fast concurrent batch execution via Promise.all
    const [reservationsCount, liveOrdersCount, lowStockCount, posSession, kitchenTickets] =
      await Promise.all([
        // 1. Reservations count
        prisma.reservation.count({
          where: {
            ...(branchId ? { branchId } : {}),
            reservationDate: {
              gte: todayStart,
              lte: todayEnd,
            },
            status: {
              in: ['pending', 'confirmed'],
            },
            deletedAt: null,
          },
        }).catch(() => 0),

        // 2. Live Orders count (organization-wide so cross-branch orders match Live Orders view)
        prisma.order.count({
          where: {
            ...(organizationId ? { organizationId } : branchId ? { branchId } : {}),
            deletedAt: null,
            status: {
              notIn: ['cancelled', 'CANCELLED', 'refunded'],
            },
            OR: [
              { createdAt: { gte: todayStart } },
              {
                status: {
                  in: ['pending', 'accepted', 'confirmed', 'preparing', 'ready', 'PENDING', 'ACCEPTED', 'PREPARING', 'READY'],
                },
              },
            ],
          },
        }).catch(() => 0),

        // 3. Inventory low stock count
        prisma.lowStockAlert.count({
          where: {
            alertStatus: 'active',
            ...(branchId ? { branchId } : {}),
          },
        }).catch(async () => {
          const items = await prisma.inventoryItem.findMany({
            select: { quantity: true, minStock: true },
            take: 200,
          }).catch(() => [])
          return items.filter((i) => Number(i.quantity) <= Number(i.minStock)).length
        }),

        // 4. POS open session
        prisma.cashRegisterSession.findFirst({
          where: {
            ...(branchId ? { cashRegister: { branchId } } : {}),
            status: 'open',
          },
          select: { id: true },
        }).catch(() => null),

        // 5. Kitchen active tickets
        prisma.kitchenTicket.count({
          where: {
            ...(branchId ? { branchId } : {}),
            status: {
              in: ['pending', 'preparing'],
            },
            deletedAt: null,
          },
        }).catch(() => 0),
      ])

    const counts: SidebarCounts = {
      reservations: reservationsCount,
      liveOrders: liveOrdersCount,
      inventoryAlerts: lowStockCount,
      posLive: !!posSession || liveOrdersCount > 0,
      kitchenLive: kitchenTickets > 0 || liveOrdersCount > 0,
    }

    // Save to in-memory cache
    setCachedSidebarCounts(cacheKey, counts)

    return NextResponse.json(
      successResponse(counts, 'Sidebar counts retrieved successfully'),
      {
        headers: {
          'X-Cache': 'MISS',
          'Cache-Control': 'private, max-age=5, stale-while-revalidate=10',
        },
      }
    )
  } catch (error: any) {
    console.error('Error fetching sidebar counts:', error)
    return NextResponse.json(
      errorResponse(error.message || 'Failed to retrieve sidebar badge counts', 'SIDEBAR_ERROR'),
      { status: 500 }
    )
  }
}
