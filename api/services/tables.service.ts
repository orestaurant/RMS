/**
 * Tables Service
 * Handles table-related queries
 */

import { Prisma, PrismaClient } from '@prisma/client'
import prisma from '@/lib/prisma'
import { TenantContext } from '@/api/middleware/tenant'
import { invalidatePOSTablesCache } from '@/lib/pos-cache'
import { invalidateDashboardStatsCache } from '@/lib/dashboard-cache'
import { createPersistentNotification } from '@/lib/notifications-store'
import {
  ACTIVE_ORDER_DB_STATUSES,
  buildTableNumberVariants,
  findMatchingTable,
  formatTableLabel,
  formatUnavailableTableMessage,
  getEffectiveTableStatus,
  normalizeTableLookupKey,
} from '@/lib/utils'

type DbClient = PrismaClient | Prisma.TransactionClient

export interface ResolvedTableRecord {
  id: string
  tableNumber: string
  status: string
  metadata: Prisma.JsonValue
}

export class TableBookingConflictError extends Error {
  readonly statusCode: number
  readonly code: string
  readonly tableStatus: string
  readonly tableNumber: string

  constructor(
    message: string,
    options: {
      statusCode?: number
      code?: string
      tableStatus: string
      tableNumber: string
    }
  ) {
    super(message)
    this.name = 'TableBookingConflictError'
    this.statusCode = options.statusCode ?? 409
    this.code = options.code ?? 'TABLE_OCCUPIED'
    this.tableStatus = options.tableStatus
    this.tableNumber = options.tableNumber
  }
}

/**
 * Resolves a RestaurantTable by ID or tableNumber (supporting variants like "6", "T6", "Table 6").
 */
export async function resolveDineInTable(
  db: DbClient,
  params: {
    branchId: string
    tableId?: string | null
    tableNumber?: string | null
  }
): Promise<ResolvedTableRecord | null> {
  const { branchId, tableId, tableNumber } = params

  if (tableId) {
    const byId = await db.restaurantTable.findFirst({
      where: { id: tableId, deletedAt: null },
      select: { id: true, tableNumber: true, status: true, metadata: true },
    })
    if (byId) return byId
  }

  const cleanTable = tableNumber ? String(tableNumber).trim() : ''
  if (!cleanTable) return null

  const variants = buildTableNumberVariants(cleanTable)
  if (variants.length === 0) return null

  const candidates = await db.restaurantTable.findMany({
    where: {
      branchId,
      deletedAt: null,
      OR: variants.map((variant) => ({
        tableNumber: { equals: variant, mode: 'insensitive' },
      })),
    },
    select: { id: true, tableNumber: true, status: true, metadata: true },
  })

  if (candidates.length === 0) return null
  return findMatchingTable(candidates, cleanTable, tableId) || candidates[0]
}

/**
 * Checks whether a table currently has any active unbilled order in the current dining session.
 */
export async function hasActiveTableOrder(db: DbClient, tableId: string): Promise<boolean> {
  const sessionCutoff = new Date(Date.now() - 12 * 60 * 60 * 1000)

  const existingActiveOrder = await db.order.findFirst({
    where: {
      tableId,
      deletedAt: null,
      createdAt: { gte: sessionCutoff },
      isBilled: false,
      status: { in: [...ACTIVE_ORDER_DB_STATUSES] as any[] },
      paymentStatus: { notIn: ['completed', 'refunded', 'cancelled'] },
      NOT: [
        { bill: { status: 'PAID' } },
        { bill: { paymentStatus: 'completed' } },
        { tableBill: { status: 'PAID' } },
        { tableBill: { paymentStatus: 'completed' } },
      ],
    },
    select: { id: true },
  })

  return Boolean(existingActiveOrder)
}

/**
 * Validates table availability and atomically transitions it from 'available' -> 'occupied'
 * inside the caller's Prisma transaction for customer dine-in orders.
 */
export async function validateAndClaimDineInTable(
  tx: Prisma.TransactionClient,
  params: {
    table: ResolvedTableRecord
    isStaffPosOrder: boolean
    allowOccupiedPartyOrder?: boolean
    allowWaitlistAssignedOrder?: boolean
  }
): Promise<void> {
  const {
    table,
    isStaffPosOrder,
    allowOccupiedPartyOrder = false,
    allowWaitlistAssignedOrder = false,
  } = params
  const existingMeta =
    table.metadata && typeof table.metadata === 'object'
      ? ({ ...(table.metadata as Record<string, any>) } as Record<string, any>)
      : {}
  const effectiveStatus = getEffectiveTableStatus(table.status, existingMeta)
  const occupiedSinceTime =
    existingMeta.occupiedSince ||
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })

  if (isStaffPosOrder) {
    if (effectiveStatus !== 'occupied') {
      delete existingMeta.customStatus
      delete existingMeta.waitlistAssigned
      delete existingMeta.seatedWaitlist
      await tx.restaurantTable.update({
        where: { id: table.id },
        data: {
          status: 'occupied',
          metadata: {
            ...existingMeta,
            occupiedSince: occupiedSinceTime,
          },
        },
      })
    }
    return
  }

  if (allowOccupiedPartyOrder && effectiveStatus === 'occupied') {
    return
  }

  if (allowWaitlistAssignedOrder && effectiveStatus === 'reserved') {
    delete existingMeta.customStatus
    delete existingMeta.waitlistAssigned
    delete existingMeta.seatedWaitlist
    const claimed = await tx.restaurantTable.updateMany({
      where: {
        id: table.id,
        deletedAt: null,
        status: 'reserved',
      },
      data: {
        status: 'occupied',
        metadata: {
          ...existingMeta,
          occupiedSince: occupiedSinceTime,
        },
      },
    })
    if (claimed.count > 0) {
      return
    }
  }

  if (allowWaitlistAssignedOrder && effectiveStatus === 'occupied') {
    const activeOrderExists = await hasActiveTableOrder(tx, table.id)
    if (!activeOrderExists) {
      delete existingMeta.seatedWaitlist
      delete existingMeta.waitlistAssigned
      await tx.restaurantTable
        .update({
          where: { id: table.id },
          data: { metadata: existingMeta },
        })
        .catch(() => {})
      return
    }
  }

  if (effectiveStatus !== 'available') {
    throw new TableBookingConflictError(
      formatUnavailableTableMessage(table.tableNumber, effectiveStatus),
      {
        statusCode: 409,
        code: effectiveStatus === 'occupied' ? 'TABLE_OCCUPIED' : 'TABLE_UNAVAILABLE',
        tableStatus: effectiveStatus,
        tableNumber: table.tableNumber,
      }
    )
  }

  const activeOrderExists = await hasActiveTableOrder(tx, table.id)
  if (activeOrderExists) {
    if (allowOccupiedPartyOrder) {
      await tx.restaurantTable
        .updateMany({
          where: { id: table.id, status: 'available', deletedAt: null },
          data: {
            status: 'occupied',
            metadata: {
              ...existingMeta,
              occupiedSince: occupiedSinceTime,
            },
          },
        })
        .catch(() => {})
      return
    }
    await tx.restaurantTable
      .updateMany({
        where: { id: table.id, status: 'available', deletedAt: null },
        data: {
          status: 'occupied',
          metadata: {
            ...existingMeta,
            occupiedSince: occupiedSinceTime,
          },
        },
      })
      .catch(() => {})

    throw new TableBookingConflictError(
      formatUnavailableTableMessage(table.tableNumber, 'occupied'),
      {
        statusCode: 409,
        code: 'TABLE_OCCUPIED',
        tableStatus: 'occupied',
        tableNumber: table.tableNumber,
      }
    )
  }

  delete existingMeta.customStatus
  const claimed = await tx.restaurantTable.updateMany({
    where: {
      id: table.id,
      deletedAt: null,
      status: 'available',
    },
    data: {
      status: 'occupied',
      metadata: {
        ...existingMeta,
        occupiedSince: occupiedSinceTime,
      },
    },
  })

  if (claimed.count === 0) {
    const latest = await tx.restaurantTable.findUnique({
      where: { id: table.id },
      select: { status: true, metadata: true },
    })
    const latestStatus = getEffectiveTableStatus(latest?.status, latest?.metadata)
    throw new TableBookingConflictError(
      formatUnavailableTableMessage(table.tableNumber, latestStatus),
      {
        statusCode: 409,
        code: latestStatus === 'occupied' ? 'TABLE_OCCUPIED' : 'TABLE_UNAVAILABLE',
        tableStatus: latestStatus,
        tableNumber: table.tableNumber,
      }
    )
  }
}

export interface TableInfo {
  id: string
  tableNumber: string
  capacity: number
  section: string | null
  status: string
  occupiedSince: Date | null
  guestCount: number | null
  waiterName: string | null
  x: number | null
  y: number | null
}

/**
 * Get all tables for a branch
 */
export const getTablesByBranch = async (
  branchId: string,
  tenantContext: TenantContext
): Promise<TableInfo[]> => {
  try {
    const tables = await prisma.restaurantTable.findMany({
      where: {
        organizationId: tenantContext.organizationId,
        branchId: branchId,
        deletedAt: null,
      },
      include: {
        reservations: {
          where: {
            status: {
              in: ['confirmed', 'checked_in'],
            },
            deletedAt: null,
          },
        },
        orders: {
          where: {
            status: {
              in: ['pending', 'confirmed', 'preparing', 'ready'],
            },
            deletedAt: null,
          },
          include: {
            createdBy: true,
          },
        },
      },
      orderBy: {
        tableNumber: 'asc',
      },
    })

    return tables.map((table) => {
      const isOccupied = table.status === 'occupied'
      const activeOrder = isOccupied ? table.orders[0] : null

      return {
        id: table.id,
        tableNumber: table.tableNumber,
        capacity: table.capacity,
        section: table.section,
        status: table.status,
        occupiedSince: isOccupied ? (activeOrder?.createdAt ?? null) : null,
        guestCount: isOccupied ? (activeOrder ? 4 : null) : null,
        waiterName: activeOrder?.createdBy?.firstName ?? null,
        x: table.xPosition ? Number(table.xPosition) : null,
        y: table.yPosition ? Number(table.yPosition) : null,
      }
    })
  } catch (error) {
    console.error('Error fetching tables:', error)
    throw error
  }
}

/**
 * Get table counts for dashboard
 */
export const getTableCounts = async (
  branchId: string,
  tenantContext: TenantContext
) => {
  try {
    const counts = await prisma.restaurantTable.groupBy({
      by: ['status'],
      where: {
        organizationId: tenantContext.organizationId,
        branchId: branchId,
        deletedAt: null,
      },
      _count: {
        id: true,
      },
    })

    const result = {
      available: 0,
      occupied: 0,
      reserved: 0,
      cleaning: 0,
      total: 0,
    }

    counts.forEach((count) => {
      if (count.status === 'available') result.available = count._count.id
      if (count.status === 'occupied') result.occupied = count._count.id
      if (count.status === 'reserved') result.reserved = count._count.id
      if ((count.status as string) === 'cleaning' || count.status === 'maintenance') result.cleaning = count._count.id
    })

    result.total =
      result.available + result.occupied + result.reserved + result.cleaning

    return result
  } catch (error) {
    console.error('Error fetching table counts:', error)
    throw error
  }
}

export interface WaitlistEntry {
  id: string
  ticketNumber: string
  restaurantId: string
  customerId?: string
  guestSessionId?: string
  customerName: string
  customerPhone: string
  partySize: number
  preferredTable?: string
  status: 'waiting' | 'notified' | 'assigned' | 'seated' | 'cancelled'
  createdAt: string
  offeredTableId?: string
  offeredTableNumber?: string
  assignedTableId?: string
  assignedTableNumber?: string
  autoAssigned?: boolean
  notificationMessage?: string
  notifiedAt?: string
  assignedAt?: string
}

export interface WaitlistAssignedMeta {
  entryId: string
  ticketNumber?: string
  restaurantId: string
  customerId?: string | null
  guestSessionId?: string | null
  customerName: string
  customerPhone?: string
  partySize: number
  assignedAt: string
}

export interface TableTurnoverSlot {
  id: string
  capacity: number
  status: string
  remainingFreeMins: number
}

export interface WaitlistAutoAssignmentResult {
  entry: WaitlistEntry
  restaurantId: string
  tableId: string
  tableNumber: string
  tableLabel: string
  notificationMessage: string
  waitlistAssigned: WaitlistAssignedMeta
}

const DEFAULT_AVG_TURN_MINS = 30
const TURNOVER_CACHE_TTL_MS = 5_000
const turnoverSnapshotCache = new Map<
  string,
  {
    tables: TableTurnoverSlot[]
    avgTurnMinutes: number
    availableTables: number
    totalTables: number
    expiresAt: number
  }
>()

export function invalidateTurnoverSnapshotCache(restaurantId?: string | null) {
  if (!restaurantId) {
    turnoverSnapshotCache.clear()
    return
  }
  turnoverSnapshotCache.delete(restaurantId)
}

export async function resolveWaitlistRestaurant(restaurantId?: string | null) {
  if (restaurantId && restaurantId.trim()) {
    return prisma.restaurant.findFirst({
      where: { id: restaurantId.trim(), deletedAt: null },
      select: { id: true, organizationId: true, metadata: true },
    })
  }
  const primaryBranch = await prisma.branch.findFirst({
    where: { deletedAt: null },
    orderBy: { isPrimary: 'desc' },
    select: { restaurantId: true },
  })
  if (primaryBranch?.restaurantId) {
    const primaryRest = await prisma.restaurant.findFirst({
      where: { id: primaryBranch.restaurantId, deletedAt: null, status: 'active' },
      select: { id: true, organizationId: true, metadata: true },
    })
    if (primaryRest) return primaryRest
  }
  return prisma.restaurant.findFirst({
    where: { deletedAt: null, status: 'active' },
    select: { id: true, organizationId: true, metadata: true },
    orderBy: { createdAt: 'asc' },
  })
}

export async function resolveWaitlistRestaurantForCaller(params: {
  restaurantId?: string | null
  entryId?: string | null
  customerId?: string | null
  guestSessionId?: string | null
}) {
  const { restaurantId, entryId, customerId, guestSessionId } = params
  const primary = await resolveWaitlistRestaurant(restaurantId)
  if (!primary) return null
  if (!entryId && !customerId && !guestSessionId) return primary

  const getActiveQueue = (metaVal: unknown): WaitlistEntry[] => {
    const meta = (metaVal as Record<string, any>) || {}
    const list: WaitlistEntry[] = Array.isArray(meta.waitlist) ? meta.waitlist : []
    return list.filter(
      (e) => e.status === 'waiting' || e.status === 'notified' || e.status === 'assigned'
    )
  }

  const primaryQueue = getActiveQueue(primary.metadata)
  if (findCallerWaitlistIndex(primaryQueue, { entryId, customerId, guestSessionId }) >= 0) {
    return primary
  }

  if (primary.organizationId) {
    const siblings = await prisma.restaurant.findMany({
      where: {
        organizationId: primary.organizationId,
        id: { not: primary.id },
        deletedAt: null,
      },
      select: { id: true, organizationId: true, metadata: true },
      orderBy: { createdAt: 'asc' },
    })
    for (const sibling of siblings) {
      const siblingQueue = getActiveQueue(sibling.metadata)
      if (findCallerWaitlistIndex(siblingQueue, { entryId, customerId, guestSessionId }) >= 0) {
        return sibling
      }
    }
  }

  return primary
}

async function computeRestaurantTurnoverSnapshot(
  restaurantId: string,
  organizationId?: string
) {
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

export async function getTurnoverSnapshotCached(
  restaurantId: string,
  organizationId?: string,
  forceFresh = false
) {
  if (!forceFresh) {
    const hit = turnoverSnapshotCache.get(restaurantId)
    if (hit && hit.expiresAt > Date.now()) {
      return {
        tables: hit.tables,
        avgTurnMinutes: hit.avgTurnMinutes,
        availableTables: hit.availableTables,
        totalTables: hit.totalTables,
      }
    }
  }
  const snapshot = await computeRestaurantTurnoverSnapshot(restaurantId, organizationId)
  turnoverSnapshotCache.set(restaurantId, {
    ...snapshot,
    expiresAt: Date.now() + TURNOVER_CACHE_TTL_MS,
  })
  return snapshot
}

function findCallerWaitlistIndex(
  queue: WaitlistEntry[],
  opts: {
    entryId?: string | null
    customerId?: string | null
    guestSessionId?: string | null
  }
): number {
  const { entryId, customerId, guestSessionId } = opts
  if (customerId) {
    if (entryId) {
      const byId = queue.findIndex((e) => e.id === entryId && e.customerId === customerId)
      if (byId >= 0) return byId
    }
    const byCustomer = queue.findIndex((e) => e.customerId === customerId)
    if (byCustomer >= 0) return byCustomer
    if (entryId) {
      const byGuestEntry = queue.findIndex((e) => e.id === entryId && !e.customerId)
      if (byGuestEntry >= 0) return byGuestEntry
    }
  }
  if (guestSessionId) {
    if (entryId) {
      const byId = queue.findIndex(
        (e) =>
          e.id === entryId &&
          !e.customerId &&
          (!e.guestSessionId || e.guestSessionId === guestSessionId)
      )
      if (byId >= 0) return byId
    }
    return queue.findIndex((e) => !e.customerId && e.guestSessionId === guestSessionId)
  }
  if (entryId) {
    return queue.findIndex((e) => e.id === entryId && !e.customerId)
  }
  return -1
}

function sanitizeWaitlistEntry(entry: WaitlistEntry | null) {
  if (!entry) return null
  const { guestSessionId: _guestSessionId, ...safe } = entry
  return safe
}

export function buildWaitlistSummary(
  entries: WaitlistEntry[],
  snapshot: {
    tables: TableTurnoverSlot[]
    avgTurnMinutes: number
    availableTables: number
    totalTables: number
  },
  lookup:
    | string
    | null
    | undefined
    | {
        entryId?: string | null
        customerId?: string | null
        guestSessionId?: string | null
      },
  partySizeFallback = 2
) {
  const queue = entries.filter(
    (e) => e.status === 'waiting' || e.status === 'notified' || e.status === 'assigned'
  )
  const lookupOpts = typeof lookup === 'string' || !lookup ? { entryId: lookup ?? null } : lookup
  const idx = findCallerWaitlistIndex(queue, lookupOpts)
  const entry = idx >= 0 ? queue[idx] : null
  const position = idx >= 0 ? idx + 1 : null

  if (entry?.status === 'notified' || entry?.status === 'assigned') {
    const assignedNumber = entry.assignedTableNumber || entry.offeredTableNumber
    const tableLabel = assignedNumber ? formatTableLabel(assignedNumber) : 'Table'
    const notificationMessage =
      entry.notificationMessage ||
      `Your table is now available! ${tableLabel} assigned to you.`

    return {
      entry: sanitizeWaitlistEntry({
        ...entry,
        notificationMessage,
      }),
      position,
      totalWaiting: queue.length,
      availableTables: snapshot.availableTables,
      totalTables: snapshot.totalTables,
      avgTurnMinutes: snapshot.avgTurnMinutes,
      estimatedWaitMinutes: 0,
      estimatedWaitMaxMinutes: 0,
      estimatedWaitLabel: `${tableLabel} assigned to you`,
    }
  }

  const targetPartySize = entry?.partySize || partySizeFallback
  const targetAheadCount = idx >= 0 ? idx : queue.length
  const eligible = snapshot.tables.filter((t) => t.capacity >= targetPartySize)
  const pool = eligible.length > 0 ? eligible : snapshot.tables

  let minRaw = DEFAULT_AVG_TURN_MINS
  if (pool.length > 0) {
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
    entry: sanitizeWaitlistEntry(entry),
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

export async function markWaitlistEntryStatus(params: {
  restaurantId?: string | null
  organizationId?: string | null
  entryId?: string | null
  tableId?: string | null
  customerId?: string | null
  guestSessionId?: string | null
  nextStatus: 'seated' | 'cancelled'
}) {
  const {
    restaurantId,
    organizationId,
    entryId,
    tableId,
    customerId,
    guestSessionId,
    nextStatus,
  } = params
  if (!entryId && !tableId && !customerId && !guestSessionId) return false

  try {
    const restaurants = await prisma.restaurant.findMany({
      where: {
        deletedAt: null,
        ...(restaurantId
          ? organizationId
            ? { OR: [{ id: restaurantId }, { organizationId }] }
            : { id: restaurantId }
          : organizationId
          ? { organizationId }
          : {}),
      },
      select: { id: true, metadata: true },
    })

    let updatedAny = false
    for (const rest of restaurants) {
      const meta = (rest.metadata as Record<string, any>) || {}
      const list: WaitlistEntry[] = Array.isArray(meta.waitlist) ? [...meta.waitlist] : []
      if (list.length === 0) continue

      let changed = false
      const nextList = list.map((e) => {
        if (e.status === 'seated' || e.status === 'cancelled') return e
        const matches =
          (entryId && e.id === entryId) ||
          (tableId && (e.assignedTableId === tableId || e.offeredTableId === tableId)) ||
          (customerId &&
            e.customerId === customerId &&
            (e.status === 'assigned' || e.status === 'notified')) ||
          (guestSessionId &&
            e.guestSessionId === guestSessionId &&
            (e.status === 'assigned' || e.status === 'notified'))
        if (!matches) return e
        changed = true
        return { ...e, status: nextStatus }
      })

      if (changed) {
        await prisma.restaurant.update({
          where: { id: rest.id },
          data: { metadata: { ...meta, waitlist: nextList } as any },
        })
        turnoverSnapshotCache.delete(rest.id)
        updatedAny = true
      }
    }
    return updatedAny
  } catch (err) {
    console.warn('Could not update waitlist entry status:', err)
    return false
  }
}

/**
 * Automatically checks the waitlist when a table becomes available, assigns the table
 * to the matching waiting customer (prioritizing customers waiting specifically for this table),
 * reserves the table atomically so others cannot take it, and creates a customer notification.
 */
export async function assignFreedTableToWaitlist(freedTable: {
  tableId: string
  tableNumber: string
  capacity?: number
  restaurantId?: string | null
  organizationId?: string | null
  branchId?: string | null
}): Promise<WaitlistAutoAssignmentResult | null> {
  const { tableId, tableNumber, capacity = 4, restaurantId, organizationId, branchId } = freedTable
  const freedKey = normalizeTableLookupKey(tableNumber)
  const tableLabel = formatTableLabel(tableNumber)
  const notificationMessage = `Your table is now available! ${tableLabel} assigned to you.`

  try {
    const result = await prisma.$transaction(async (tx) => {
      const freshTable = await tx.restaurantTable.findFirst({
        where: { id: tableId, deletedAt: null },
        select: {
          id: true,
          status: true,
          metadata: true,
          restaurantId: true,
          organizationId: true,
          branchId: true,
          capacity: true,
          tableNumber: true,
        },
      })
      if (!freshTable) return null
      const freshMeta = (freshTable.metadata as Record<string, any>) || {}
      if (getEffectiveTableStatus(freshTable.status, freshMeta) !== 'available') {
        return null
      }

      const targetOrgId = organizationId || freshTable.organizationId
      const targetRestId = restaurantId || freshTable.restaurantId
      const effectiveCapacity = freshTable.capacity || capacity || 4

      const candidateRestaurants = await tx.restaurant.findMany({
        where: {
          deletedAt: null,
          ...(targetOrgId
            ? { organizationId: targetOrgId }
            : targetRestId
            ? { id: targetRestId }
            : {}),
        },
        select: { id: true, metadata: true },
        orderBy: { createdAt: 'asc' },
      })

      candidateRestaurants.sort((a, b) => {
        if (a.id === targetRestId) return -1
        if (b.id === targetRestId) return 1
        return 0
      })

      type CandidatePick = {
        restaurant: (typeof candidateRestaurants)[number]
        meta: Record<string, any>
        list: WaitlistEntry[]
        matchIdx: number
      }

      const parsedRests = candidateRestaurants.map((r) => {
        const meta = (r.metadata as Record<string, any>) || {}
        const list: WaitlistEntry[] = Array.isArray(meta.waitlist) ? [...meta.waitlist] : []
        return { restaurant: r, meta, list }
      })

      let pick: CandidatePick | null = null

      // Priority 1: Customer waiting specifically for THIS freed table
      if (freedKey) {
        for (const item of parsedRests) {
          const idx = item.list.findIndex(
            (e) =>
              e.status === 'waiting' &&
              Boolean(e.preferredTable?.trim()) &&
              normalizeTableLookupKey(e.preferredTable) === freedKey
          )
          if (idx >= 0) {
            pick = { ...item, matchIdx: idx }
            break
          }
        }
      }

      // Priority 2: General waitlist (no specific preferredTable) matching party capacity
      if (!pick) {
        for (const item of parsedRests) {
          const idx = item.list.findIndex(
            (e) =>
              e.status === 'waiting' &&
              !e.preferredTable?.trim() &&
              e.partySize <= effectiveCapacity
          )
          if (idx >= 0) {
            pick = { ...item, matchIdx: idx }
            break
          }
        }
      }

      // Priority 3: Any oldest general waitlist entry (no specific preferredTable)
      if (!pick) {
        for (const item of parsedRests) {
          const idx = item.list.findIndex(
            (e) => e.status === 'waiting' && !e.preferredTable?.trim()
          )
          if (idx >= 0) {
            pick = { ...item, matchIdx: idx }
            break
          }
        }
      }

      if (!pick) return null

      const matchedEntry = pick.list[pick.matchIdx]
      const nowIso = new Date().toISOString()

      const waitlistAssigned: WaitlistAssignedMeta = {
        entryId: matchedEntry.id,
        ticketNumber: matchedEntry.ticketNumber,
        restaurantId: pick.restaurant.id,
        customerId: matchedEntry.customerId || null,
        guestSessionId: matchedEntry.guestSessionId || null,
        customerName: matchedEntry.customerName,
        customerPhone: matchedEntry.customerPhone || '',
        partySize: matchedEntry.partySize,
        assignedAt: nowIso,
      }

      const nextTableMeta = { ...freshMeta }
      delete nextTableMeta.customStatus
      delete nextTableMeta.occupiedSince
      delete nextTableMeta.waiter
      delete nextTableMeta.waiterId
      delete nextTableMeta.seatedWaitlist
      nextTableMeta.guestCount = matchedEntry.partySize
      nextTableMeta.waitlistAssigned = waitlistAssigned

      const claimed = await tx.restaurantTable.updateMany({
        where: {
          id: freshTable.id,
          deletedAt: null,
          status: 'available',
        },
        data: {
          status: 'reserved',
          metadata: nextTableMeta as any,
        },
      })

      if (claimed.count === 0) {
        return null
      }

      const updatedEntry: WaitlistEntry = {
        ...matchedEntry,
        status: 'assigned',
        offeredTableId: freshTable.id,
        offeredTableNumber: freshTable.tableNumber,
        assignedTableId: freshTable.id,
        assignedTableNumber: freshTable.tableNumber,
        autoAssigned: true,
        notificationMessage,
        notifiedAt: nowIso,
        assignedAt: nowIso,
      }

      pick.list[pick.matchIdx] = updatedEntry

      await tx.restaurant.update({
        where: { id: pick.restaurant.id },
        data: {
          metadata: {
            ...pick.meta,
            waitlist: pick.list,
          } as any,
        },
      })

      return {
        entry: updatedEntry,
        restaurantId: pick.restaurant.id,
        organizationId: freshTable.organizationId,
        branchId: freshTable.branchId,
        tableId: freshTable.id,
        tableNumber: freshTable.tableNumber,
        tableLabel,
        notificationMessage,
        waitlistAssigned,
      }
    })

    if (!result) return null

    turnoverSnapshotCache.delete(result.restaurantId)
    invalidatePOSTablesCache()
    if (result.branchId || branchId) {
      invalidateDashboardStatsCache(result.branchId || branchId || undefined)
    }

    await createPersistentNotification({
      type: 'alert',
      title: `Table Available — ${result.tableLabel} Assigned!`,
      body: result.notificationMessage,
      customerId: result.entry.customerId || null,
      organizationId: result.organizationId || organizationId || null,
      metadata: {
        tableNumber: result.tableNumber,
        customerId: result.entry.customerId || null,
        actionUrl: `/menu?table=${encodeURIComponent(result.tableNumber)}`,
        waitlistEntryId: result.entry.id,
        tableId: result.tableId,
        customerOnly: true,
      } as any,
    }).catch(() => {})

    return {
      entry: result.entry,
      restaurantId: result.restaurantId,
      tableId: result.tableId,
      tableNumber: result.tableNumber,
      tableLabel: result.tableLabel,
      notificationMessage: result.notificationMessage,
      waitlistAssigned: result.waitlistAssigned,
    }
  } catch (err) {
    console.warn('Could not auto-assign freed table to waitlist:', err)
    return null
  }
}
