/**
 * /api/tables
 * Get all tables, create new table, or update table status
 */

import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getMockAuthContext, extractAuthContext } from '@/api/middleware/auth'
import { extractTenantContext } from '@/api/middleware/tenant'
import { getCustomerSession } from '@/lib/customer-auth'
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
import {
  type WaitlistEntry,
  assignFreedTableToWaitlist,
  buildWaitlistSummary,
  getTurnoverSnapshotCached,
  invalidateTurnoverSnapshotCache,
  markWaitlistEntryStatus,
  resolveWaitlistRestaurant,
  resolveWaitlistRestaurantForCaller,
} from '@/api/services/tables.service'

type PublicAssignmentOwner = {
  entryId?: string
  customerId?: string
  guestSessionId?: string
}

function attachPublicAssignmentFlags(
  payload: any,
  ownersByTableId: Record<string, PublicAssignmentOwner> | undefined,
  caller: {
    customerId?: string | null
    entryId?: string | null
    guestSessionId?: string | null
  }
) {
  if (!payload || !Array.isArray(payload.data) || !ownersByTableId) return payload
  const { customerId, entryId, guestSessionId } = caller
  if (!customerId && !entryId && !guestSessionId) return payload

  let anyMatched = false
  const mapped = payload.data.map((row: any) => {
    const owner = ownersByTableId[row.id]
    if (!owner) return row
    const isMatch = Boolean(
      (customerId && owner.customerId && String(customerId) === String(owner.customerId)) ||
        (entryId && owner.entryId && String(entryId) === String(owner.entryId)) ||
        (guestSessionId && owner.guestSessionId && String(guestSessionId) === String(owner.guestSessionId))
    )
    if (!isMatch) return row
    anyMatched = true
    return {
      ...row,
      assignedToMe: true,
      ...(owner.entryId ? { assignedEntryId: owner.entryId } : {}),
    }
  })

  return anyMatched ? { ...payload, data: mapped } : payload
}

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET(request: NextRequest) {
  try {
    if (request.nextUrl.searchParams.get('waitlist') === '1') {
      const reqRestId = request.nextUrl.searchParams.get('restaurantId')
      const entryId = request.nextUrl.searchParams.get('entryId')
      const guestSessionId = request.nextUrl.searchParams.get('guestSessionId')
      const forceFresh = request.nextUrl.searchParams.get('fresh') === '1'
      const partySize = Math.max(1, Math.min(100, Math.floor(Number(request.nextUrl.searchParams.get('partySize')) || 2)))
      const customerSession = await getCustomerSession(request).catch(() => null)
      const restaurant = await resolveWaitlistRestaurantForCaller({
        restaurantId: reqRestId,
        entryId,
        customerId: customerSession?.customerId || null,
        guestSessionId,
      })
      if (!restaurant) {
        return NextResponse.json(errorResponse('Restaurant not found', 'NOT_FOUND'), { status: 404 })
      }
      const meta = (restaurant.metadata as Record<string, any>) || {}
      const rawEntries: WaitlistEntry[] = Array.isArray(meta.waitlist) ? meta.waitlist : []
      const snapshot = await getTurnoverSnapshotCached(
        restaurant.id,
        restaurant.organizationId,
        forceFresh
      )
      return NextResponse.json(
        successResponse({
          restaurantId: restaurant.id,
          ...buildWaitlistSummary(
            rawEntries,
            snapshot,
            {
              entryId,
              customerId: customerSession?.customerId || null,
              guestSessionId,
            },
            partySize
          ),
        }),
        {
          headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          },
        }
      )
    }
    const requestedBranchId = request.nextUrl.searchParams.get('branchId')
    const requestedRestaurantId = request.nextUrl.searchParams.get('restaurantId')
    const isPublicAvailability = request.nextUrl.searchParams.get('public') === '1'
    const forceFresh = request.nextUrl.searchParams.get('fresh') === '1'
    const publicEntryId = isPublicAvailability ? request.nextUrl.searchParams.get('entryId') : null
    const publicGuestSessionId = isPublicAvailability ? request.nextUrl.searchParams.get('guestSessionId') : null
    const customerSession = isPublicAvailability
      ? await getCustomerSession(request).catch(() => null)
      : null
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
    const cachedEntry = forceFresh ? null : getTablesViewCache<any>(cacheKey, 4000)
    if (cachedEntry) {
      const basePayload = isPublicAvailability && cachedEntry.payload ? cachedEntry.payload : cachedEntry
      const finalPayload = isPublicAvailability
        ? attachPublicAssignmentFlags(basePayload, cachedEntry.ownersByTableId, {
            customerId: customerSession?.customerId || null,
            entryId: publicEntryId,
            guestSessionId: publicGuestSessionId,
          })
        : basePayload
      return NextResponse.json(finalPayload, {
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

    const ownersByTableId: Record<string, PublicAssignmentOwner> = {}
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
        const ownerMeta =
          displayStatus === 'reserved' && meta.waitlistAssigned
            ? meta.waitlistAssigned
            : displayStatus === 'occupied' && !activeOrder && meta.seatedWaitlist
              ? meta.seatedWaitlist
              : null
        if (ownerMeta) {
          ownersByTableId[t.id] = {
            entryId: ownerMeta.entryId ? String(ownerMeta.entryId) : undefined,
            customerId: ownerMeta.customerId ? String(ownerMeta.customerId) : undefined,
            guestSessionId: ownerMeta.guestSessionId ? String(ownerMeta.guestSessionId) : undefined,
          }
        }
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
          : displayStatus === 'reserved' && meta.waitlistAssigned
          ? {
            guestName: `${meta.waitlistAssigned.customerName || 'Waitlist Guest'}${meta.waitlistAssigned.ticketNumber ? ` (Waitlist ${meta.waitlistAssigned.ticketNumber})` : ''}`,
            guestCount: meta.waitlistAssigned.partySize || t.capacity || 2,
            time: meta.waitlistAssigned.assignedAt
              ? new Date(meta.waitlistAssigned.assignedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
              : undefined,
          }
          : undefined,
        ...(displayStatus === 'reserved' && meta.waitlistAssigned
          ? { waitlistAssigned: meta.waitlistAssigned }
          : {}),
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
    if (isPublicAvailability) {
      setTablesViewCache(cacheKey, { payload: responsePayload, ownersByTableId })
    } else {
      setTablesViewCache(cacheKey, responsePayload)
    }

    const finalPayload = isPublicAvailability
      ? attachPublicAssignmentFlags(responsePayload, ownersByTableId, {
          customerId: customerSession?.customerId || null,
          entryId: publicEntryId,
          guestSessionId: publicGuestSessionId,
        })
      : responsePayload

    return NextResponse.json(finalPayload, {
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
      const [customerSession, restaurant] = await Promise.all([
        getCustomerSession(request),
        resolveWaitlistRestaurant(reqRestId),
      ])
      if (!restaurant) {
        return NextResponse.json(errorResponse('Restaurant not found', 'NOT_FOUND'), { status: 404 })
      }
      const updatedWaitlist = await prisma.$transaction(async (tx) => {
        const freshRest = await tx.restaurant.findUnique({
          where: { id: restaurant.id },
          select: { metadata: true },
        })
        const meta = (freshRest?.metadata as Record<string, any>) || {}
        const existingList: WaitlistEntry[] = Array.isArray(meta.waitlist) ? [...meta.waitlist] : []
        const target = existingList.find((e) => e.id === entryId)
        if (target?.customerId && target.customerId !== customerSession?.customerId) {
          throw new ValidationError('Cannot claim another customer waitlist entry')
        }
        const nextStatus = body?.seatNow ? ('seated' as const) : ('assigned' as const)
        const nextList = existingList.map((e) =>
          e.id === entryId ? { ...e, status: nextStatus, autoAssigned: true } : e
        )
        await tx.restaurant.update({
          where: { id: restaurant.id },
          data: { metadata: { ...meta, waitlist: nextList } as any },
        })
        const targetTableId = target?.assignedTableId || target?.offeredTableId
        if (target && !body?.seatNow && targetTableId) {
          const tbl = await tx.restaurantTable.findUnique({
            where: { id: targetTableId },
            select: { id: true, status: true, metadata: true },
          })
          if (tbl && tbl.status === 'available') {
            const tblMeta = (tbl.metadata as Record<string, any>) || {}
            await tx.restaurantTable.updateMany({
              where: { id: tbl.id, status: 'available', deletedAt: null },
              data: {
                status: 'reserved',
                metadata: {
                  ...tblMeta,
                  guestCount: target.partySize,
                  waitlistAssigned: {
                    entryId: target.id,
                    ticketNumber: target.ticketNumber,
                    restaurantId: restaurant.id,
                    customerId: target.customerId || null,
                    guestSessionId: target.guestSessionId || null,
                    customerName: target.customerName,
                    customerPhone: target.customerPhone || '',
                    partySize: target.partySize,
                    assignedAt: new Date().toISOString(),
                  },
                } as any,
              },
            })
            invalidatePOSTablesCache()
          }
        }
        return nextList
      })
      const snapshot = await getTurnoverSnapshotCached(restaurant.id, restaurant.organizationId, true)
      return NextResponse.json(
        successResponse({
          restaurantId: restaurant.id,
          ...buildWaitlistSummary(updatedWaitlist, snapshot, {
            customerId: customerSession?.customerId || null,
          }),
        })
      )
    }

    if (body?.waitlistAction === 'join') {
      const customerName = String(body.customerName || '').trim().slice(0, 80)
      const customerPhone = String(body.customerPhone || '').trim().slice(0, 20)
      const partySize = Math.max(1, Math.min(100, Math.floor(Number(body.partySize) || 2)))
      const preferredTable = String(body.preferredTable || body.tableNumber || '').trim().slice(0, 40)
      const guestSessionId =
        typeof body.guestSessionId === 'string' ? body.guestSessionId.trim().slice(0, 64) : ''
      const reqRestId = typeof body.restaurantId === 'string' ? body.restaurantId : null
      if (!customerName) {
        return NextResponse.json(errorResponse('Please enter your name to join the waitlist', 'VALIDATION_ERROR'), { status: 400 })
      }
      const [customerSession, restaurant] = await Promise.all([
        getCustomerSession(request),
        resolveWaitlistRestaurant(reqRestId),
      ])
      if (!restaurant) {
        return NextResponse.json(errorResponse('Restaurant not found', 'NOT_FOUND'), { status: 404 })
      }
      const sessionCustomerId = customerSession?.customerId || null

      const { list: updatedWaitlist, targetEntry } = await prisma.$transaction(async (tx) => {
        const freshRest = await tx.restaurant.findUnique({
          where: { id: restaurant.id },
          select: { metadata: true },
        })
        const meta = (freshRest?.metadata as Record<string, any>) || {}
        const existingList: WaitlistEntry[] = Array.isArray(meta.waitlist) ? [...meta.waitlist] : []
        const activeQueue = existingList.filter(
          (e) => e.status === 'waiting' || e.status === 'notified' || e.status === 'assigned'
        )

        // Scope duplicate detection strictly to the same authenticated customer account
        // (or same anonymous guest session/phone) so 2 different accounts never collide.
        let duplicate: WaitlistEntry | undefined
        if (sessionCustomerId) {
          duplicate = activeQueue.find((e) => e.customerId === sessionCustomerId)
        } else if (guestSessionId) {
          duplicate = activeQueue.find(
            (e) =>
              !e.customerId &&
              (e.guestSessionId === guestSessionId ||
                (customerPhone && e.customerPhone && e.customerPhone === customerPhone))
          )
        } else if (customerPhone) {
          duplicate = activeQueue.find(
            (e) => !e.customerId && e.customerPhone && e.customerPhone === customerPhone
          )
        }

        if (duplicate) {
          return { list: existingList, targetEntry: duplicate }
        }

        const nextSeq = Math.max(Number(meta.waitlistSeq) || 0, activeQueue.length) + 1
        const newEntry: WaitlistEntry = {
          id: `wl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          ticketNumber: `W-${100 + nextSeq}`,
          restaurantId: restaurant.id,
          ...(sessionCustomerId ? { customerId: sessionCustomerId } : {}),
          ...(!sessionCustomerId && guestSessionId ? { guestSessionId } : {}),
          customerName,
          customerPhone,
          partySize,
          ...(preferredTable ? { preferredTable } : {}),
          status: 'waiting',
          createdAt: new Date().toISOString(),
        }
        const inactiveHistory = existingList.filter(
          (e) => e.status !== 'waiting' && e.status !== 'notified' && e.status !== 'assigned'
        )
        const nextList = [...inactiveHistory.slice(-50), ...activeQueue, newEntry]
        await tx.restaurant.update({
          where: { id: restaurant.id },
          data: { metadata: { ...meta, waitlistSeq: nextSeq, waitlist: nextList } as any },
        })
        return { list: nextList, targetEntry: newEntry }
      })

      const snapshot = await getTurnoverSnapshotCached(restaurant.id, restaurant.organizationId, true)
      return NextResponse.json(
        successResponse({
          restaurantId: restaurant.id,
          ...buildWaitlistSummary(
            updatedWaitlist,
            snapshot,
            {
              entryId: targetEntry.id,
              customerId: sessionCustomerId,
              guestSessionId: sessionCustomerId ? null : guestSessionId || null,
            },
            targetEntry.partySize
          ),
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
      if (existingMeta.waitlistAssigned) {
        updatedMeta.seatedWaitlist = existingMeta.waitlistAssigned
        if (!updatedMeta.guestCount && existingMeta.waitlistAssigned.partySize) {
          updatedMeta.guestCount = existingMeta.waitlistAssigned.partySize
        }
        delete updatedMeta.waitlistAssigned
      }
      if (!updatedMeta.occupiedSince) {
        updatedMeta.occupiedSince = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
      }
    } else if (status === 'available') {
      delete updatedMeta.customStatus
      delete updatedMeta.occupiedSince
      delete updatedMeta.guestCount
      delete updatedMeta.waiter
      delete updatedMeta.waiterId
      delete updatedMeta.waitlistAssigned
      delete updatedMeta.seatedWaitlist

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

    let waitlistAssignment: Awaited<ReturnType<typeof assignFreedTableToWaitlist>> = null

    if (status === 'occupied' && existingMeta.waitlistAssigned?.entryId) {
      await markWaitlistEntryStatus({
        restaurantId: existingMeta.waitlistAssigned.restaurantId || updated.restaurantId,
        organizationId: updated.organizationId,
        entryId: existingMeta.waitlistAssigned.entryId,
        tableId: updated.id,
        nextStatus: 'seated',
      })
    } else if (status === 'available') {
      if (existingMeta.waitlistAssigned?.entryId) {
        await markWaitlistEntryStatus({
          restaurantId: existingMeta.waitlistAssigned.restaurantId || updated.restaurantId,
          organizationId: updated.organizationId,
          entryId: existingMeta.waitlistAssigned.entryId,
          tableId: updated.id,
          nextStatus: 'cancelled',
        })
      }
      waitlistAssignment = await assignFreedTableToWaitlist({
        tableId: updated.id,
        tableNumber: updated.tableNumber,
        capacity: updated.capacity || 4,
        restaurantId: updated.restaurantId,
        organizationId: updated.organizationId,
        branchId: updated.branchId,
      })
    } else {
      invalidateTurnoverSnapshotCache(updated.restaurantId)
    }

    invalidatePOSTablesCache()
    invalidateDashboardStatsCache(updated.branchId)

    const responseTable = waitlistAssignment
      ? await prisma.restaurantTable.findUnique({ where: { id: updated.id } }) || updated
      : updated

    return NextResponse.json(
      successResponse(
        {
          ...responseTable,
          ...(waitlistAssignment ? { waitlistAssigned: waitlistAssignment } : {}),
        },
        waitlistAssignment
          ? `Table ${updated.tableNumber} is now available and auto-assigned to ${waitlistAssignment.entry.customerName}`
          : 'Table updated successfully'
      ),
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
      }
    )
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
      const customerSession = await getCustomerSession(request).catch(() => null)
      const restaurant = await resolveWaitlistRestaurantForCaller({
        restaurantId: reqRestId,
        entryId,
        customerId: customerSession?.customerId || null,
      })
      if (!restaurant) {
        return NextResponse.json(errorResponse('Restaurant not found', 'NOT_FOUND'), { status: 404 })
      }
      const { updatedWaitlist, releasedTable } = await prisma.$transaction(async (tx) => {
        const freshRest = await tx.restaurant.findUnique({
          where: { id: restaurant.id },
          select: { metadata: true },
        })
        const meta = (freshRest?.metadata as Record<string, any>) || {}
        const existingList: WaitlistEntry[] = Array.isArray(meta.waitlist) ? [...meta.waitlist] : []
        const target = existingList.find((e) => e.id === entryId)
        if (target?.customerId && target.customerId !== customerSession?.customerId) {
          throw new ValidationError('Cannot remove another customer waitlist entry')
        }
        const nextList = existingList.map((e) =>
          e.id === entryId ? { ...e, status: 'cancelled' as const } : e
        )
        await tx.restaurant.update({
          where: { id: restaurant.id },
          data: { metadata: { ...meta, waitlist: nextList } as any },
        })

        let freedTbl: {
          id: string
          tableNumber: string
          capacity: number
          restaurantId: string
          organizationId: string
          branchId: string
        } | null = null
        const targetTableId = target?.assignedTableId || target?.offeredTableId
        if (target && (target.status === 'assigned' || target.status === 'notified') && targetTableId) {
          const tbl = await tx.restaurantTable.findUnique({
            where: { id: targetTableId },
            select: {
              id: true,
              tableNumber: true,
              capacity: true,
              restaurantId: true,
              organizationId: true,
              branchId: true,
              status: true,
              metadata: true,
            },
          })
          const tblMeta = (tbl?.metadata as Record<string, any>) || {}
          if (tbl && tbl.status === 'reserved' && tblMeta.waitlistAssigned?.entryId === target.id) {
            const cleanMeta = { ...tblMeta }
            delete cleanMeta.waitlistAssigned
            delete cleanMeta.guestCount
            await tx.restaurantTable.update({
              where: { id: tbl.id },
              data: { status: 'available', metadata: cleanMeta as any },
            })
            freedTbl = {
              id: tbl.id,
              tableNumber: tbl.tableNumber,
              capacity: tbl.capacity,
              restaurantId: tbl.restaurantId,
              organizationId: tbl.organizationId,
              branchId: tbl.branchId,
            }
          }
        }
        return { updatedWaitlist: nextList, releasedTable: freedTbl }
      })
      if (releasedTable) {
        await assignFreedTableToWaitlist({
          tableId: releasedTable.id,
          tableNumber: releasedTable.tableNumber,
          capacity: releasedTable.capacity,
          restaurantId: releasedTable.restaurantId,
          organizationId: releasedTable.organizationId,
          branchId: releasedTable.branchId,
        })
        invalidatePOSTablesCache()
      }
      const snapshot = await getTurnoverSnapshotCached(restaurant.id, restaurant.organizationId, true)
      return NextResponse.json(
        successResponse({
          restaurantId: restaurant.id,
          ...buildWaitlistSummary(updatedWaitlist, snapshot, {
            customerId: customerSession?.customerId || null,
          }),
        })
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
