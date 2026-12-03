/**
 * /api/tables
 * Get all tables, create new table, or update table status
 */

import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getMockAuthContext, extractAuthContext } from '@/api/middleware/auth'
import { extractTenantContext } from '@/api/middleware/tenant'
import { successResponse, errorResponse } from '@/api/utils/responses'
import { ValidationError } from '@/api/utils/errors'
import {
  invalidatePOSTablesCache,
  getTablesViewCache,
  setTablesViewCache,
} from '@/lib/pos-cache'
import {
  invalidateDashboardStatsCache,
  getCachedBranchMeta,
  setCachedBranchMeta,
} from '@/lib/dashboard-cache'
import { ACTIVE_ORDER_DB_STATUSES, getEffectiveTableStatus, normalizeTableLookupKey } from '@/lib/utils'

export const dynamic = 'force-dynamic'
export const revalidate = 0

interface WaitlistEntry {
  id: string
  ticketNumber: string
  restaurantId: string
  customerName: string
  customerPhone: string
  partySize: number
  preferredTable?: string
  status: 'waiting' | 'notified' | 'seated' | 'cancelled'
  createdAt: string
  offeredTableId?: string
  offeredTableNumber?: string
  notifiedAt?: string
}

interface TableTurnoverSlot {
  id: string
  capacity: number
  status: string
  remainingFreeMins: number
}

const DEFAULT_AVG_TURN_MINS = 30
const WAITLIST_CACHE_TTL_MS = 5_000
const waitlistCache = new Map<
  string,
  {
    entries: WaitlistEntry[]
    tables: TableTurnoverSlot[]
    avgTurnMinutes: number
    availableTables: number
    totalTables: number
    expiresAt: number
  }
>()

async function resolveWaitlistRestaurant(restaurantId?: string | null) {
  if (restaurantId && restaurantId.trim()) {
    return prisma.restaurant.findFirst({
      where: { id: restaurantId.trim(), deletedAt: null },
      select: { id: true, organizationId: true, metadata: true },
    })
  }
  return prisma.restaurant.findFirst({
    where: { deletedAt: null, status: 'active' },
    select: { id: true, organizationId: true, metadata: true },
    orderBy: { createdAt: 'asc' },
  })
}

async function computeRestaurantTurnoverSnapshot(restaurantId: string, organizationId?: string) {
  const now = Date.now()
  const sessionCutoff = new Date(now - 12 * 60 * 60 * 1000)

  const [rawTables, recentBilled] = await Promise.all([
    prisma.restaurantTable.findMany({
      where: {
        ...(organizationId ? { OR: [{ restaurantId }, { organizationId }] } : { restaurantId }),
        deletedAt: null,
      },
      select: {
        id: true,
        capacity: true,
        status: true,
        metadata: true,
        orders: {
          where: {
            deletedAt: null,
            isBilled: false,
            status: { in: [...ACTIVE_ORDER_DB_STATUSES] as any[] },
            paymentStatus: { notIn: ['refunded', 'cancelled'] as any[] },
            createdAt: { gte: sessionCutoff },
          },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { createdAt: true },
        },
      },
    }),
    prisma.order.findMany({
      where: {
        restaurantId,
        deletedAt: null,
        orderType: 'dine_in',
        isBilled: true,
        createdAt: { gte: sessionCutoff },
      },
      orderBy: { updatedAt: 'desc' },
      take: 20,
      select: { createdAt: true, updatedAt: true },
    }),
  ])

  // Compute average dining duration from today's billed dine-in orders (fallback 30 mins)
  let avgTurnMinutes = DEFAULT_AVG_TURN_MINS
  const durations = recentBilled
    .map((o) => (o.updatedAt.getTime() - o.createdAt.getTime()) / 60_000)
    .filter((mins) => mins >= 10 && mins <= 120)
  if (durations.length >= 3) {
    const avg = durations.reduce((acc, v) => acc + v, 0) / durations.length
    avgTurnMinutes = Math.max(20, Math.min(60, Math.round(avg / 5) * 5))
  }

  let availableTables = 0
  const tables: TableTurnoverSlot[] = rawTables.map((t, idx) => {
    const meta = (t.metadata as Record<string, any>) || {}
    const baseStatus = getEffectiveTableStatus(t.status, meta)
    const activeOrder = t.orders[0]
    const effectiveStatus = baseStatus === 'available' && activeOrder ? 'occupied' : baseStatus

    let remainingFreeMins = avgTurnMinutes
    if (effectiveStatus === 'available') {
      availableTables += 1
      remainingFreeMins = 0
    } else if (effectiveStatus === 'cleaning') {
      remainingFreeMins = 5
    } else if (activeOrder?.createdAt) {
      const elapsedMins = Math.max(0, (now - activeOrder.createdAt.getTime()) / 60_000)
      remainingFreeMins = Math.max(5, Math.round(avgTurnMinutes - elapsedMins))
    } else {
      // Stagger manually-occupied tables so simultaneous turnover isn't assumed
      const step = Math.max(5, Math.round(avgTurnMinutes / Math.max(1, rawTables.length)))
      remainingFreeMins = Math.max(5, avgTurnMinutes - ((idx * step) % avgTurnMinutes))
    }

    return {
      id: t.id,
      capacity: t.capacity || 4,
      status: effectiveStatus,
      remainingFreeMins,
    }
  })

  return {
    tables,
    avgTurnMinutes,
    availableTables,
    totalTables: tables.length,
  }
}

function buildWaitlistSummary(
  entries: WaitlistEntry[],
  snapshot: {
    tables: TableTurnoverSlot[]
    avgTurnMinutes: number
    availableTables: number
    totalTables: number
  },
  entryId?: string | null,
  partySizeFallback = 2
) {
  const queue = entries.filter((e) => e.status === 'waiting' || e.status === 'notified')
  const idx = entryId ? queue.findIndex((e) => e.id === entryId) : -1
  const entry = idx >= 0 ? queue[idx] : null
  const position = idx >= 0 ? idx + 1 : null

  if (entry?.status === 'notified') {
    return {
      entry,
      position,
      totalWaiting: queue.length,
      availableTables: snapshot.availableTables,
      totalTables: snapshot.totalTables,
      avgTurnMinutes: snapshot.avgTurnMinutes,
      estimatedWaitMinutes: 0,
      estimatedWaitMaxMinutes: 5,
      estimatedWaitLabel: 'Table ready now',
    }
  }

  const targetPartySize = entry?.partySize || partySizeFallback
  const targetAheadCount = idx >= 0 ? idx : queue.length
  const eligible = snapshot.tables.filter((t) => t.capacity >= targetPartySize)
  const pool = eligible.length > 0 ? eligible : snapshot.tables

  let minRaw = DEFAULT_AVG_TURN_MINS
  if (pool.length > 0) {
    // Min-slot simulation: each queued party takes the earliest-freeing table
    const nextFree = pool.map((t) => t.remainingFreeMins)
    for (let i = 0; i <= targetAheadCount; i++) {
      let minIdx = 0
      for (let j = 1; j < nextFree.length; j++) {
        if (nextFree[j] < nextFree[minIdx]) minIdx = j
      }
      if (i === targetAheadCount) {
        minRaw = nextFree[minIdx]
      } else {
        nextFree[minIdx] += snapshot.avgTurnMinutes
      }
    }
  } else {
    minRaw = (targetAheadCount + 1) * 10
  }

  const roundTo5 = (v: number) => Math.max(5, Math.round(v / 5) * 5)
  const estimatedWaitMinutes = minRaw <= 0 ? 0 : roundTo5(minRaw)
  const estimatedWaitMaxMinutes = Math.max(
    estimatedWaitMinutes + 15,
    roundTo5(minRaw + snapshot.avgTurnMinutes)
  )

  return {
    entry,
    position,
    totalWaiting: queue.length,
    availableTables: snapshot.availableTables,
    totalTables: snapshot.totalTables,
    avgTurnMinutes: snapshot.avgTurnMinutes,
    estimatedWaitMinutes,
    estimatedWaitMaxMinutes,
    estimatedWaitLabel: `${estimatedWaitMinutes}–${estimatedWaitMaxMinutes} minutes`,
  }
}

async function offerTableToNextWaitlistEntry(
  restaurantId: string | null | undefined,
  tableId: string,
  tableNumber: string,
  tableCapacity: number
) {
  if (!restaurantId) return
  try {
    const restaurant = await prisma.restaurant.findFirst({
      where: { id: restaurantId, deletedAt: null },
      select: { id: true, metadata: true },
    })
    if (!restaurant) return
    const meta = (restaurant.metadata as Record<string, any>) || {}
    const list: WaitlistEntry[] = Array.isArray(meta.waitlist) ? [...meta.waitlist] : []
    const freedKey = normalizeTableLookupKey(tableNumber)
    // Prefer an entry waiting specifically for this table, then capacity match, then oldest waiting
    let matchIdx = freedKey
      ? list.findIndex(
          (e) =>
            e.status === 'waiting' &&
            e.preferredTable &&
            normalizeTableLookupKey(e.preferredTable) === freedKey
        )
      : -1
    if (matchIdx < 0) {
      matchIdx = list.findIndex((e) => e.status === 'waiting' && e.partySize <= tableCapacity)
    }
    if (matchIdx < 0) matchIdx = list.findIndex((e) => e.status === 'waiting')
    if (matchIdx < 0) return

    list[matchIdx] = {
      ...list[matchIdx],
      status: 'notified',
      offeredTableId: tableId,
      offeredTableNumber: tableNumber,
      notifiedAt: new Date().toISOString(),
    }

    await prisma.restaurant.update({
      where: { id: restaurant.id },
      data: { metadata: { ...meta, waitlist: list } as any },
    })
    waitlistCache.delete(restaurant.id)
  } catch (err) {
    console.warn('Could not auto-offer freed table to waitlist:', err)
  }
}

export async function GET(request: NextRequest) {
  try {
    if (request.nextUrl.searchParams.get('waitlist') === '1') {
      const reqRestId = request.nextUrl.searchParams.get('restaurantId')
      const entryId = request.nextUrl.searchParams.get('entryId')
      const partySize = Math.max(1, Math.min(100, Math.floor(Number(request.nextUrl.searchParams.get('partySize')) || 2)))
      if (reqRestId) {
        const hit = waitlistCache.get(reqRestId)
        if (hit && hit.expiresAt > Date.now()) {
          return NextResponse.json(
            successResponse({
              restaurantId: reqRestId,
              ...buildWaitlistSummary(hit.entries, hit, entryId, partySize),
            })
          )
        }
      }
      const restaurant = await resolveWaitlistRestaurant(reqRestId)
      if (!restaurant) {
        return NextResponse.json(errorResponse('Restaurant not found', 'NOT_FOUND'), { status: 404 })
      }
      const meta = (restaurant.metadata as Record<string, any>) || {}
      const rawEntries: WaitlistEntry[] = Array.isArray(meta.waitlist) ? meta.waitlist : []
      const snapshot = await computeRestaurantTurnoverSnapshot(restaurant.id, restaurant.organizationId)
      waitlistCache.set(restaurant.id, {
        entries: rawEntries,
        ...snapshot,
        expiresAt: Date.now() + WAITLIST_CACHE_TTL_MS,
      })
      return NextResponse.json(
        successResponse({
          restaurantId: restaurant.id,
          ...buildWaitlistSummary(rawEntries, snapshot, entryId, partySize),
        })
      )
    }
    const requestedBranchId = request.nextUrl.searchParams.get('branchId')
    const requestedRestaurantId = request.nextUrl.searchParams.get('restaurantId')
    const isPublicAvailability = request.nextUrl.searchParams.get('public') === '1'
    const forceFresh = request.nextUrl.searchParams.get('fresh') === '1'
    const authContext = extractAuthContext(request)
    const tenantContext = extractTenantContext(authContext)

    let branchId = requestedBranchId || (authContext.userId ? tenantContext.branchId : '')
    let organizationId = tenantContext.organizationId

    if (requestedBranchId) {
      const cachedBranch = getCachedBranchMeta(requestedBranchId)
      if (cachedBranch && cachedBranch.id === requestedBranchId) {
        branchId = cachedBranch.id
        organizationId = cachedBranch.organizationId
      } else {
        const branch = await prisma.branch.findUnique({
          where: { id: requestedBranchId },
          select: { id: true, organizationId: true, restaurantId: true },
        })
        if (branch) {
          branchId = branch.id
          organizationId = branch.organizationId
          setCachedBranchMeta(branch)
        }
      }
    } else if (requestedRestaurantId) {
      const restBranch = await prisma.branch.findFirst({
        where: { restaurantId: requestedRestaurantId, deletedAt: null },
        orderBy: { isPrimary: 'desc' },
        select: { id: true, organizationId: true, restaurantId: true },
      })
      if (restBranch) {
        branchId = restBranch.id
        organizationId = restBranch.organizationId
      } else {
        const rest = await prisma.restaurant.findUnique({
          where: { id: requestedRestaurantId },
          select: { id: true, organizationId: true },
        })
        if (rest) {
          organizationId = rest.organizationId
        }
        branchId = ''
      }
    } else {
      const cachedBranch = getCachedBranchMeta(branchId || null)
      if (cachedBranch) {
        branchId = cachedBranch.id
        organizationId = cachedBranch.organizationId
      } else if (!branchId) {
        const primaryBranch = await prisma.branch.findFirst({
          where: { deletedAt: null },
          orderBy: { isPrimary: 'desc' },
          select: { id: true, organizationId: true, restaurantId: true },
        })
        if (primaryBranch) {
          branchId = primaryBranch.id
          organizationId = primaryBranch.organizationId
          setCachedBranchMeta(primaryBranch)
        } else {
          branchId = tenantContext.branchId
        }
      }
    }

    const cacheKey = `${isPublicAvailability ? 'pub' : 'staff'}:${organizationId}:${requestedRestaurantId || branchId}`
    const cachedTables = forceFresh ? null : getTablesViewCache(cacheKey, 4000)
    if (cachedTables) {
      return NextResponse.json(cachedTables, {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          'X-Tables-Cache': 'HIT',
        },
      })
    }

    const sessionCutoff = new Date(Date.now() - 12 * 60 * 60 * 1000)
    const queryTables = (where: any) =>
      prisma.restaurantTable.findMany({
        where,
        select: {
          id: true,
          restaurantId: true,
          tableNumber: true,
          capacity: true,
          section: true,
          status: true,
          metadata: true,
          xPosition: true,
          yPosition: true,
          orders: {
            where: {
              deletedAt: null,
              isBilled: false,
              status: { in: [...ACTIVE_ORDER_DB_STATUSES] as any[] },
              paymentStatus: { notIn: ['refunded', 'cancelled'] as any[] },
              createdAt: { gte: sessionCutoff },
            },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              id: true,
              orderNumber: true,
              status: true,
              createdAt: true,
            },
          },
          reservations: isPublicAvailability
            ? false
            : {
              where: {
                status: { in: ['confirmed', 'pending', 'checked_in'] },
              },
              orderBy: { reservationTime: 'asc' },
              take: 1,
              select: {
                id: true,
                guestName: true,
                numberOfGuests: true,
                reservationTime: true,
              },
            },
        },
        orderBy: [
          { section: 'asc' },
          { tableNumber: 'asc' },
        ],
      })

    const [rawTables, requestedBills] = await Promise.all([
      queryTables(
        requestedRestaurantId
          ? {
            OR: [
              { restaurantId: requestedRestaurantId },
              ...(branchId ? [{ branchId }] : []),
            ],
            deletedAt: null,
          }
          : {
            organizationId,
            branchId,
            deletedAt: null,
          }
      ),
      isPublicAvailability
        ? Promise.resolve([])
        : prisma.bill.findMany({
          where: {
            branchId,
            deletedAt: null,
            OR: [{ status: 'REQUESTED' }, { billStatus: 'requested' }],
          },
          select: {
            tableId: true,
            table: { select: { tableNumber: true } },
          },
          take: 50,
        }),
    ])

    let tables = rawTables

    // If a restaurant has no dedicated table floor configured yet (or only an auto-created single table),
    // fall back to the organization's / Admin-Waiter floor tables so customers see all live available tables.
    if (requestedRestaurantId && tables.length <= 1) {
      let fallbackTables = await queryTables({
        organizationId,
        deletedAt: null,
      })

      if (fallbackTables.length <= 1) {
        const primaryBranch = await prisma.branch.findFirst({
          where: { deletedAt: null },
          orderBy: { isPrimary: 'desc' },
          select: { id: true, organizationId: true },
        })
        const defaultBranchId = primaryBranch?.id || tenantContext.branchId
        if (defaultBranchId) {
          fallbackTables = await queryTables({
            branchId: defaultBranchId,
            deletedAt: null,
          })
        }
      }

      if (fallbackTables.length > tables.length) {
        const byKey = new Map<string, (typeof tables)[number]>()
        for (const ft of fallbackTables) {
          const key = normalizeTableLookupKey(ft.tableNumber) || ft.id
          if (!byKey.has(key)) byKey.set(key, ft)
        }
        for (const rt of tables) {
          const key = normalizeTableLookupKey(rt.tableNumber) || rt.id
          const existing = byKey.get(key)
          const rtMeta = (rt.metadata as Record<string, any>) || {}
          if (!existing || rt.orders.length > 0 || rtMeta.partyGroup) {
            byKey.set(key, rt)
          }
        }
        tables = Array.from(byKey.values())
      }
    }

    const requestedTableIds = new Set<string>()
    const requestedTableNumbers = new Set<string>()
    for (const b of requestedBills) {
      if (b.tableId) requestedTableIds.add(b.tableId)
      const num = String(b.table?.tableNumber || '').toLowerCase().trim().replace(/[^0-9]/g, '')
      if (num) requestedTableNumbers.add(num)
    }

    const formatted = tables.map((t) => {
      const activeOrder = t.orders[0]
      const activeRes = Array.isArray((t as any).reservations) ? (t as any).reservations[0] : undefined
      const meta = (t.metadata as Record<string, any>) || {}

      // Determine display status (customStatus e.g. cleaning or out_of_service, active unbilled order, else DB enum)
      const baseStatus = getEffectiveTableStatus(t.status, meta)
      const displayStatus =
        baseStatus === 'available' && activeOrder ? 'occupied' : baseStatus
      const isOccupied = displayStatus === 'occupied'

      if (isPublicAvailability) {
        return {
          id: t.id,
          restaurantId: t.restaurantId,
          number: parseInt(t.tableNumber) || t.tableNumber,
          tableNumber: t.tableNumber,
          capacity: t.capacity,
          section: (t.section || 'indoor').toLowerCase(),
          rawSection: t.section || 'Indoor',
          status: displayStatus,
        }
      }

      const cleanNum = String(t.tableNumber || '').toLowerCase().trim().replace(/[^0-9]/g, '')
      const billRequested =
        isOccupied &&
        (requestedTableIds.has(t.id) || (Boolean(cleanNum) && requestedTableNumbers.has(cleanNum)))

      return {
        id: t.id,
        number: parseInt(t.tableNumber) || t.tableNumber,
        tableNumber: t.tableNumber,
        capacity: t.capacity,
        section: (t.section || 'indoor').toLowerCase(),
        rawSection: t.section || 'Indoor',
        status: displayStatus,
        waiter: meta.waiter || undefined,
        waiterId: meta.waiterId || undefined,
        occupiedSince: isOccupied
          ? (activeOrder?.createdAt
            ? new Date(activeOrder.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
            : meta.occupiedSince || undefined)
          : undefined,
        guestCount: isOccupied ? (meta.guestCount || undefined) : undefined,
        order: (isOccupied && activeOrder) ? { id: activeOrder.orderNumber, status: activeOrder.status } : undefined,
        billRequested,
        activeReservation: activeRes
          ? {
            guestName: activeRes.guestName,
            guestCount: activeRes.numberOfGuests,
            time: new Date(activeRes.reservationTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }),
          }
          : undefined,
        x: t.xPosition ? Number(t.xPosition) : 0,
        y: t.yPosition ? Number(t.yPosition) : 0,
      }
    })

    // Sort numerically by tableNumber so T10 doesn't jump before T6
    formatted.sort((a, b) => {
      const numA = parseInt(String(a.tableNumber)) || 0
      const numB = parseInt(String(b.tableNumber)) || 0
      if (numA !== numB) return numA - numB
      return String(a.tableNumber).localeCompare(String(b.tableNumber))
    })

    const responsePayload = successResponse(formatted)
    setTablesViewCache(cacheKey, responsePayload)

    return NextResponse.json(responsePayload, {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        'X-Tables-Cache': 'MISS',
      },
    })
  } catch (error: any) {
    console.error('Error fetching tables:', error)
    return NextResponse.json(
      errorResponse(error.message, 'TABLES_ERROR'),
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()

    if (body?.waitlistAction === 'claim') {
      const entryId = String(body.entryId || '').trim()
      const reqRestId = typeof body.restaurantId === 'string' ? body.restaurantId : null
      if (!entryId) {
        return NextResponse.json(errorResponse('Waitlist entry ID is required', 'VALIDATION_ERROR'), { status: 400 })
      }
      const restaurant = await resolveWaitlistRestaurant(reqRestId)
      if (!restaurant) {
        return NextResponse.json(errorResponse('Restaurant not found', 'NOT_FOUND'), { status: 404 })
      }
      const meta = (restaurant.metadata as Record<string, any>) || {}
      const existingList: WaitlistEntry[] = Array.isArray(meta.waitlist) ? [...meta.waitlist] : []
      const updatedWaitlist = existingList.map((e) =>
        e.id === entryId ? { ...e, status: 'seated' as const } : e
      )
      const [, snapshot] = await Promise.all([
        prisma.restaurant.update({
          where: { id: restaurant.id },
          data: { metadata: { ...meta, waitlist: updatedWaitlist } as any },
        }),
        computeRestaurantTurnoverSnapshot(restaurant.id, restaurant.organizationId),
      ])
      waitlistCache.set(restaurant.id, {
        entries: updatedWaitlist,
        ...snapshot,
        expiresAt: Date.now() + WAITLIST_CACHE_TTL_MS,
      })
      return NextResponse.json(
        successResponse({ restaurantId: restaurant.id, ...buildWaitlistSummary(updatedWaitlist, snapshot, null) })
      )
    }

    if (body?.waitlistAction === 'join') {
      const customerName = String(body.customerName || '').trim().slice(0, 80)
      const customerPhone = String(body.customerPhone || '').trim().slice(0, 20)
      const partySize = Math.max(1, Math.min(100, Math.floor(Number(body.partySize) || 2)))
      const preferredTable = String(body.preferredTable || body.tableNumber || '').trim().slice(0, 40)
      const reqRestId = typeof body.restaurantId === 'string' ? body.restaurantId : null
      if (!customerName) {
        return NextResponse.json(errorResponse('Please enter your name to join the waitlist', 'VALIDATION_ERROR'), { status: 400 })
      }
      const restaurant = await resolveWaitlistRestaurant(reqRestId)
      if (!restaurant) {
        return NextResponse.json(errorResponse('Restaurant not found', 'NOT_FOUND'), { status: 404 })
      }
      const meta = (restaurant.metadata as Record<string, any>) || {}
      const existingList: WaitlistEntry[] = Array.isArray(meta.waitlist) ? [...meta.waitlist] : []
      const activeQueue = existingList.filter((e) => e.status === 'waiting' || e.status === 'notified')
      const duplicate = activeQueue.find(
        (e) =>
          (customerPhone && e.customerPhone && e.customerPhone === customerPhone) ||
          e.customerName.toLowerCase() === customerName.toLowerCase()
      )
      if (duplicate) {
        const snapshot = await computeRestaurantTurnoverSnapshot(restaurant.id, restaurant.organizationId)
        waitlistCache.set(restaurant.id, {
          entries: existingList,
          ...snapshot,
          expiresAt: Date.now() + WAITLIST_CACHE_TTL_MS,
        })
        return NextResponse.json(
          successResponse({
            restaurantId: restaurant.id,
            ...buildWaitlistSummary(existingList, snapshot, duplicate.id, duplicate.partySize),
          })
        )
      }
      const nextSeq = (Number(meta.waitlistSeq) || activeQueue.length) + 1
      const newEntry: WaitlistEntry = {
        id: `wl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        ticketNumber: `W-${100 + nextSeq}`,
        restaurantId: restaurant.id,
        customerName,
        customerPhone,
        partySize,
        ...(preferredTable ? { preferredTable } : {}),
        status: 'waiting',
        createdAt: new Date().toISOString(),
      }
      const updatedWaitlist = [...existingList.slice(-99), newEntry]
      const [, snapshot] = await Promise.all([
        prisma.restaurant.update({
          where: { id: restaurant.id },
          data: { metadata: { ...meta, waitlistSeq: nextSeq, waitlist: updatedWaitlist } as any },
        }),
        computeRestaurantTurnoverSnapshot(restaurant.id, restaurant.organizationId),
      ])
      waitlistCache.set(restaurant.id, {
        entries: updatedWaitlist,
        ...snapshot,
        expiresAt: Date.now() + WAITLIST_CACHE_TTL_MS,
      })
      return NextResponse.json(
        successResponse({
          restaurantId: restaurant.id,
          ...buildWaitlistSummary(updatedWaitlist, snapshot, newEntry.id, partySize),
        })
      )
    }

    const authContext = getMockAuthContext()
    const tenantContext = extractTenantContext(authContext)

    const { tableNumber, capacity, section, branchId } = body

    if (!tableNumber) {
      throw new ValidationError('Table number is required')
    }

    const activeBranchId = branchId || tenantContext.branchId || 'da3f7b7b-3e87-44cb-a69c-27b3e886922e'
    const cleanTableNumber = String(tableNumber).trim()

    const existing = await prisma.restaurantTable.findFirst({
      where: {
        branchId: activeBranchId,
        tableNumber: cleanTableNumber,
      },
    })

    if (existing) {
      if (existing.deletedAt) {
        const restored = await prisma.restaurantTable.update({
          where: { id: existing.id },
          data: {
            capacity: Number(capacity) || 4,
            section: section || 'Indoor',
            status: 'available',
            deletedAt: null,
            metadata: {},
          },
        })
        invalidatePOSTablesCache()
        return NextResponse.json(successResponse(restored, 'Table created successfully'), { status: 201 })
      }

      return NextResponse.json(
        errorResponse(`Table ${cleanTableNumber} already exists in this branch`, 'TABLE_EXISTS'),
        { status: 409 }
      )
    }

    const newTable = await prisma.restaurantTable.create({
      data: {
        tableNumber: cleanTableNumber,
        capacity: Number(capacity) || 4,
        section: section || 'Indoor',
        branchId: activeBranchId,
        restaurantId: tenantContext.restaurantId,
        organizationId: tenantContext.organizationId,
        status: 'available',
      },
    })

    invalidatePOSTablesCache()
    return NextResponse.json(successResponse(newTable, 'Table created successfully'), { status: 201 })
  } catch (error: any) {
    console.error('Error creating table:', error)
    if (error instanceof ValidationError) {
      return NextResponse.json(errorResponse(error.message, error.code), { status: 400 })
    }
    return NextResponse.json(errorResponse(error.message, 'TABLE_CREATE_ERROR'), { status: 500 })
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json()
    const { id, status, waiter, guestCount } = body

    if (!id) {
      throw new ValidationError('Table id is required')
    }

    let dbStatus: 'available' | 'occupied' | 'reserved' | 'maintenance' = 'available'
    let customStatus: string | undefined = undefined

    if (status === 'cleaning' || status === 'out_of_service') {
      dbStatus = 'maintenance'
      customStatus = status
    } else if (['available', 'occupied', 'reserved', 'maintenance'].includes(status)) {
      dbStatus = status as any
    }

    const currentTable = await prisma.restaurantTable.findUnique({
      where: { id },
      select: { metadata: true },
    })

    if (!currentTable) {
      return NextResponse.json(errorResponse('Table not found', 'NOT_FOUND'), { status: 404 })
    }

    const existingMeta = (currentTable?.metadata as Record<string, any>) || {}
    const updatedMeta: Record<string, any> = {
      ...existingMeta,
      ...(customStatus !== undefined ? { customStatus } : {}),
      ...(waiter !== undefined ? { waiter } : {}),
      ...(guestCount !== undefined ? { guestCount } : {}),
    }

    if (status === 'occupied') {
      delete updatedMeta.customStatus
      if (!updatedMeta.occupiedSince) {
        updatedMeta.occupiedSince = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
      }
    } else if (status === 'available') {
      delete updatedMeta.customStatus
      delete updatedMeta.occupiedSince
      delete updatedMeta.guestCount
      delete updatedMeta.waiter
      delete updatedMeta.waiterId

      // Close any active orders associated with this table
      await prisma.order.updateMany({
        where: {
          tableId: id,
          status: {
            in: [
              'pending',
              'PENDING',
              'accepted',
              'ACCEPTED',
              'confirmed',
              'preparing',
              'PREPARING',
              'ready',
              'READY',
              'served',
              'SERVED',
            ],
          },
        },
        data: {
          status: 'completed',
        },
      }).catch((err) => console.error('Error completing orders when freeing table:', err))
    } else if (status === 'reserved') {
      delete updatedMeta.customStatus
    }

    const updated = await prisma.restaurantTable.update({
      where: { id },
      data: {
        status: dbStatus,
        metadata: updatedMeta,
      },
    })

    if (status === 'available') {
      await offerTableToNextWaitlistEntry(
        updated.restaurantId,
        updated.id,
        updated.tableNumber,
        updated.capacity || 4
      )
    } else {
      waitlistCache.delete(updated.restaurantId)
    }

    invalidatePOSTablesCache()
    invalidateDashboardStatsCache(updated.branchId)
    return NextResponse.json(successResponse(updated, 'Table updated successfully'), {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    })
  } catch (error: any) {
    console.error('Error updating table:', error)
    if (error instanceof ValidationError) {
      return NextResponse.json(errorResponse(error.message, error.code), { status: 400 })
    }
    return NextResponse.json(errorResponse(error.message, 'TABLE_UPDATE_ERROR'), { status: 500 })
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    if (searchParams.get('waitlist') === '1') {
      const reqRestId = searchParams.get('restaurantId')
      const entryId = searchParams.get('entryId')
      if (!entryId) {
        return NextResponse.json(errorResponse('Waitlist entry ID is required', 'VALIDATION_ERROR'), { status: 400 })
      }
      const restaurant = await resolveWaitlistRestaurant(reqRestId)
      if (!restaurant) {
        return NextResponse.json(errorResponse('Restaurant not found', 'NOT_FOUND'), { status: 404 })
      }
      const meta = (restaurant.metadata as Record<string, any>) || {}
      const existingList: WaitlistEntry[] = Array.isArray(meta.waitlist) ? [...meta.waitlist] : []
      const updatedWaitlist = existingList.map((e) =>
        e.id === entryId ? { ...e, status: 'cancelled' as const } : e
      )
      const [, snapshot] = await Promise.all([
        prisma.restaurant.update({
          where: { id: restaurant.id },
          data: { metadata: { ...meta, waitlist: updatedWaitlist } as any },
        }),
        computeRestaurantTurnoverSnapshot(restaurant.id, restaurant.organizationId),
      ])
      waitlistCache.set(restaurant.id, {
        entries: updatedWaitlist,
        ...snapshot,
        expiresAt: Date.now() + WAITLIST_CACHE_TTL_MS,
      })
      return NextResponse.json(
        successResponse({ restaurantId: restaurant.id, ...buildWaitlistSummary(updatedWaitlist, snapshot, null) })
      )
    }

    let id = searchParams.get('id')
    if (!id) {
      const body = await request.json().catch(() => ({}))
      id = body?.id
    }

    if (!id) {
      throw new ValidationError('Table ID is required for deletion')
    }

    const table = await prisma.restaurantTable.findUnique({
      where: { id },
    })

    if (!table) {
      return NextResponse.json(errorResponse('Table not found', 'NOT_FOUND'), { status: 404 })
    }

    // Try hard delete first if no blocking foreign keys
    try {
      await prisma.restaurantTable.delete({
        where: { id },
      })
      invalidatePOSTablesCache()
      return NextResponse.json(successResponse(null, `Table ${table.tableNumber} deleted successfully`))
    } catch (dbErr: any) {
      console.warn('Permanent table delete prevented by foreign keys, performing soft delete:', dbErr.message)
      await prisma.restaurantTable.update({
        where: { id },
        data: {
          deletedAt: new Date(),
        },
      })
      invalidatePOSTablesCache()
      return NextResponse.json(successResponse(null, `Table ${table.tableNumber} deleted successfully`))
    }
  } catch (error: any) {
    console.error('Error deleting table:', error)
    if (error instanceof ValidationError) {
      return NextResponse.json(errorResponse(error.message, error.code), { status: 400 })
    }
    return NextResponse.json(errorResponse(error.message, 'TABLE_DELETE_ERROR'), { status: 500 })
  }
}
