/**
 * POST & GET /api/orders
 * Unified handler for Table QR Dine-In Ordering & POS Terminal Orders
 */

import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import {
  registerActiveLiveOrder,
  getKitchenStation,
  getRealTimeLiveOrders,
  invalidateKDSCache,
  invalidateLiveOrdersCache,
} from '@/lib/kds-utils'
import { Prisma } from '@prisma/client'
import {
  invalidateDashboardStatsCache,
  invalidateSidebarCountsCache,
  getCachedBranchMeta,
  setCachedBranchMeta,
} from '@/lib/dashboard-cache'
import { buildLiveBatchOrderIndex, getLiveBatchWindowSeconds } from '@/lib/live-batch-manager'
import { invalidatePOSTablesCache } from '@/lib/pos-cache'
import { getCustomerSession } from '@/lib/customer-auth'
import { verifyJWT, getAdminTokenFromRequest } from '@/lib/auth'
import { isCustomerFirstOrder } from '@/lib/customer-stats'
import { createPersistentNotification } from '@/lib/notifications-store'
import { normalizePhoneForStorage } from '@/lib/phone'
import { buildTableNumberVariants, getEffectiveTableStatus, formatUnavailableTableMessage } from '@/lib/utils'
import {
  resolveDineInTable,
  validateAndClaimDineInTable,
  markWaitlistEntryStatus,
  TableBookingConflictError,
  type ResolvedTableRecord,
} from '@/api/services/tables.service'
import { getMenuCacheVersion } from '@/lib/menu-cache'
import { validateOrderIngredientsStock, type RecipeIngredient } from '@/lib/inventory-deduction'

// High-speed in-memory cache to eliminate redundant Neon DB menu lookups (version-synced with menu-cache)
const inMemoryMenuItemCache = new Map<
  string,
  {
    id: string
    name: string
    basePrice: number
    isAvailable: boolean
    categoryName?: string
    recipe?: RecipeIngredient[]
    cacheVersion: number
    cachedAt: number
  }
>()
const MENU_ITEM_CACHE_TTL = 5 * 60 * 1000 // 5 minutes

/**
 * GET /api/orders
 * Query orders by tableNumber, status, or branchId
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const tableNumber = searchParams.get('table') || searchParams.get('tableNumber')
    const tableId = searchParams.get('tableId')
    const status = searchParams.get('status')
    const role = (searchParams.get('role') || '').toLowerCase().trim()
    const branchId = searchParams.get('branchId')
    const limit = parseInt(searchParams.get('limit') || '30')

    const where: any = { deletedAt: null }

    let tableVariants: string[] = []
    if (tableNumber) {
      tableVariants = buildTableNumberVariants(String(tableNumber))

      where.OR = [
        { table: { tableNumber: { in: tableVariants } } },
        ...(tableId ? [{ tableId }] : []),
        ...tableVariants.map((tv) => ({
          metadata: { path: ['tableNumber'], equals: tv },
        })),
      ]

      // For customer table queries: only show active unserved orders OR orders created during current dining session (last 12h)
      if (!role) {
        const sessionCutoff = new Date(Date.now() - 12 * 60 * 60 * 1000)
        where.AND = [
          {
            OR: [
              {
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
                  ],
                },
              },
              { createdAt: { gte: sessionCutoff } },
            ],
          },
        ]
      }
    } else if (tableId) {
      where.tableId = tableId
      if (!role) {
        const sessionCutoff = new Date(Date.now() - 12 * 60 * 60 * 1000)
        where.AND = [
          {
            OR: [
              {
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
                  ],
                },
              },
              { createdAt: { gte: sessionCutoff } },
            ],
          },
        ]
      }
    }

    // Role-based active queue filtering for Waiter and Chef dashboards
    if (role === 'waiter') {
      where.status = {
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
        ],
      }
    } else if (role === 'chef') {
      where.status = {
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
        ],
      }
    } else if (status) {
      where.status = status
    }

    if (branchId) {
      where.branchId = branchId
    }

    let orders: any[] = []
    try {
      orders = await prisma.order.findMany({
        where,
        include: {
          table: true,
          items: {
            include: {
              menuItem: true,
            },
          },
          kitchenTickets: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              startedAt: true,
              completedAt: true,
              estimatedCompletionTime: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: Math.min(limit, 50),
      })
    } catch (dbErr) {
      console.warn('Orders findMany DB error, using fallback:', dbErr)
    }

    const primaryRestaurantId = orders.find((o) => o.restaurantId)?.restaurantId || null
    const { serverTime, byOrderKey: liveBatchByOrderKey } = buildLiveBatchOrderIndex()
    const windowSeconds = await getLiveBatchWindowSeconds(primaryRestaurantId)

    let formatted = orders.map((o) => {
      const orderMeta = (o.metadata as Record<string, any>) || {}
      const latestTicket = o.kitchenTickets?.[0] || null
      const formattedItems = o.items.map((i: any) => ({
        id: i.id,
        menuItemId: i.menuItemId,
        name: i.itemName,
        price: Number(i.basePrice || 0),
        quantity: i.quantity,
        total: Number(i.itemTotal || (i.basePrice * i.quantity) || 0),
        prepTime: i.preparationTimeMinutes || i.menuItem?.preparationTimeMinutes || 15,
        notes: i.specialInstructions || null,
        specialInstructions: i.specialInstructions || null,
      }))

      const estimatedPrepMinutes = formattedItems.reduce(
        (maxMin: number, it: any) => Math.max(maxMin, Number(it.prepTime) || 15),
        15
      )
      const liveBatch =
        liveBatchByOrderKey.get(o.id) ||
        liveBatchByOrderKey.get(o.orderNumber) ||
        null

      const rawStatus = String(o.status || '').toLowerCase().trim()
      const isCookingStatus = ['preparing', 'cooking'].includes(rawStatus)
      const rawStartedAt =
        latestTicket?.startedAt ||
        (orderMeta.cookingStartedAt ? new Date(orderMeta.cookingStartedAt) : null) ||
        (liveBatch?.startedAt ? new Date(liveBatch.startedAt) : null) ||
        (isCookingStatus ? o.updatedAt : null)

      const cookingStartedAtIso = rawStartedAt ? new Date(rawStartedAt).toISOString() : null
      const estimatedCompletionTimeIso = latestTicket?.estimatedCompletionTime
        ? new Date(latestTicket.estimatedCompletionTime).toISOString()
        : rawStartedAt
        ? new Date(new Date(rawStartedAt).getTime() + estimatedPrepMinutes * 60_000).toISOString()
        : null

      return {
        id: o.id,
        orderNumber: o.orderNumber,
        tableId: o.tableId || null,
        tableNumber: o.table?.tableNumber || orderMeta.tableNumber || 'Unknown',
        partyGroupId: orderMeta.partyGroupId ?? null,
        partyMemberId: orderMeta.partyMemberId ?? null,
        partyMemberName: orderMeta.partyMemberName ?? null,
        orderType: o.orderType,
        status: o.status,
        paymentStatus: o.paymentStatus,
        totalAmount: Number(o.totalAmount || o.total || 0),
        createdAt: o.createdAt,
        preparedAt: o.preparedAt || latestTicket?.completedAt || null,
        estimatedPrepMinutes,
        cookingStartedAt: cookingStartedAtIso,
        estimatedCompletionTime: estimatedCompletionTimeIso,
        liveBatch,
        notes: o.notes || orderMeta.notes || null,
        isLocationLocked: Boolean(o.isLocationLocked ?? orderMeta.isLocationLocked),
        vehicleName: orderMeta.vehicleName ?? null,
        vehicleNumber: o.vehicleNumber ?? orderMeta.vehicleNumber ?? null,
        landmarkNote: o.landmarkNote ?? orderMeta.landmarkNote ?? null,
        customerLat: o.customerLat !== null && o.customerLat !== undefined ? Number(o.customerLat) : (orderMeta.customerLat !== undefined ? Number(orderMeta.customerLat) : null),
        customerLng: o.customerLng !== null && o.customerLng !== undefined ? Number(o.customerLng) : (orderMeta.customerLng !== undefined ? Number(orderMeta.customerLng) : null),
        locationAccuracy: o.locationAccuracy !== null && o.locationAccuracy !== undefined ? Number(o.locationAccuracy) : (orderMeta.locationAccuracy !== undefined ? Number(orderMeta.locationAccuracy) : null),
        locationCapturedAt: o.locationCapturedAt ?? orderMeta.locationCapturedAt ?? null,
        items: formattedItems,
      }
    })

    // If DB returned no orders for table, merge from in-memory fallback
    if (tableVariants.length > 0) {
      const liveFallbacks = getRealTimeLiveOrders().filter((lo: any) => {
        const tbl = String(lo.tableNumber || '').trim().toLowerCase()
        return tableVariants.some((tv) => tbl.includes(tv.toLowerCase()) || tv.toLowerCase().includes(tbl))
      })

      for (const fb of liveFallbacks) {
        if (!formatted.some((f) => f.id === fb.id || f.id === fb.fullId || f.orderNumber === fb.id)) {
          const fbItems = (fb.items || []).map((it: any) => ({
            id: it.id,
            menuItemId: it.id,
            name: it.name,
            price: it.price || 150,
            quantity: it.quantity,
            total: (it.price || 150) * it.quantity,
            prepTime: Number(it.prepTime) || 15,
            notes: it.notes || it.specialInstructions || null,
            specialInstructions: it.specialInstructions || it.notes || null,
          }))
          const fbPrepMins = fbItems.reduce(
            (maxMin: number, it: any) => Math.max(maxMin, Number(it.prepTime) || 15),
            15
          )
          const fbLiveBatch =
            liveBatchByOrderKey.get(fb.fullId || fb.id) ||
            liveBatchByOrderKey.get(fb.id) ||
            null
          const fbRawStart =
            fb.cookingStartedAt ||
            (fbLiveBatch?.startedAt ? new Date(fbLiveBatch.startedAt).toISOString() : null) ||
            (fb.status === 'cooking' || fb.status === 'preparing' ? fb.updatedAt || fb.createdAt : null)

          formatted.unshift({
            id: fb.fullId || fb.id,
            orderNumber: fb.id,
            tableId: fb.tableId || null,
            tableNumber: fb.tableNumber,
            partyGroupId: fb.partyGroupId || null,
            partyMemberId: fb.partyMemberId || null,
            partyMemberName: fb.partyMemberName || null,
            orderType: 'dine_in',
            status: fb.status === 'cooking' ? 'preparing' : fb.status === 'accepted' ? 'confirmed' : fb.status,
            paymentStatus: 'pending',
            totalAmount: (fb.items || []).reduce((s: number, it: any) => s + (it.price || 150) * it.quantity, 0),
            createdAt: fb.createdAt || new Date().toISOString(),
            preparedAt: fb.preparedAt || null,
            estimatedPrepMinutes: fbPrepMins,
            cookingStartedAt: fbRawStart ? new Date(fbRawStart).toISOString() : null,
            estimatedCompletionTime: fbRawStart
              ? new Date(new Date(fbRawStart).getTime() + fbPrepMins * 60_000).toISOString()
              : null,
            liveBatch: fbLiveBatch,
            notes: fb.specialNotes || fb.notes || null,
            isLocationLocked: Boolean(fb.isLocationLocked),
            vehicleName: fb.vehicleName || null,
            vehicleNumber: fb.vehicleNumber || null,
            landmarkNote: fb.landmarkNote || null,
            customerLat: fb.customerLat ?? null,
            customerLng: fb.customerLng ?? null,
            locationAccuracy: fb.locationAccuracy ?? null,
            locationCapturedAt: fb.locationCapturedAt ?? null,
            items: fbItems,
          })
        }
      }
    }

    return NextResponse.json({
      success: true,
      serverTime,
      windowSeconds,
      data: formatted,
    })
  } catch (error: any) {
    console.error('Error fetching orders:', error)
    return NextResponse.json(
      { success: false, message: error?.message || 'Failed to fetch orders' },
      { status: 500 }
    )
  }
}

/**
 * POST /api/orders
 * Place dine-in QR orders or POS orders with full validation
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null)
    if (!body) {
      return NextResponse.json(
        { success: false, message: 'Invalid JSON request body' },
        { status: 400 }
      )
    }

    const {
      tableNumber,
      tableId: providedTableId,
      items,
      totalAmount: clientTotalAmount,
      orderType = 'dine_in',
      notes = '',
      customerId = null,
      isLocationLocked = false,
      vehicleName = null,
      vehicleNumber = null,
      landmarkNote = null,
      customerLat = null,
      customerLng = null,
      locationAccuracy = null,
      locationCapturedAt = null,
    } = body

    // Determine caller identity: only verified staff POS requests can add orders to already occupied tables
    const adminSessionToken = getAdminTokenFromRequest(request)
    const [customerSession, staffSession] = await Promise.all([
      getCustomerSession(request),
      adminSessionToken ? verifyJWT(adminSessionToken) : Promise.resolve(null),
    ])
    const resolvedCustomerId = customerId || customerSession?.customerId || null
    const isAuthenticatedStaff = Boolean(
      staffSession?.userId && String(staffSession.role || '').toUpperCase() !== 'CUSTOMER'
    )
    const isStaffPosOrder =
      isAuthenticatedStaff && (body.source === 'TABLE_POS' || body.source === 'POS')

    const requestedStatus = body.status || body.requestedStatus || 'pending'

    const parsedLat = customerLat !== null && customerLat !== undefined && !isNaN(Number(customerLat)) ? Number(customerLat) : null
    const parsedLng = customerLng !== null && customerLng !== undefined && !isNaN(Number(customerLng)) ? Number(customerLng) : null
    const parsedAccuracy = locationAccuracy !== null && locationAccuracy !== undefined && !isNaN(Number(locationAccuracy)) ? Number(locationAccuracy) : null
    const parsedCapturedAt = locationCapturedAt ? new Date(locationCapturedAt) : (parsedLat !== null ? new Date() : null)
    const parsedVehicleName = vehicleName ? String(vehicleName).trim().slice(0, 80) : null
    const parsedVehicle = vehicleNumber ? String(vehicleNumber).trim().toUpperCase() : null
    const parsedLandmark = landmarkNote ? String(landmarkNote).trim() : null
    const parsedLocked = Boolean(isLocationLocked)
    const normalizedCustomerPhone = normalizePhoneForStorage(body.customerPhone)

    let branchId = body.branchId

    // 1. Validate Items array (Cart cannot be empty)
    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { success: false, message: 'Cart cannot be empty. Please select at least one item.' },
        { status: 400 }
      )
    }

    // 2. Validate Table Number for Dine-In
    const isDineIn = orderType === 'dine_in'
    const resolvedTableNumber = tableNumber !== undefined && tableNumber !== null && String(tableNumber).trim() !== ''
      ? String(tableNumber).trim()
      : null

    if (isDineIn && !resolvedTableNumber && !providedTableId) {
      return NextResponse.json(
        { success: false, message: 'Table number is required for dine-in orders' },
        { status: 400 }
      )
    }

    // 3. Resolve Branch, Restaurant, and Organization context (preferring explicit branchId or target table's branch)
    if (!branchId && providedTableId) {
      const targetTable = await prisma.restaurantTable.findUnique({
        where: { id: providedTableId },
        select: { branchId: true },
      }).catch(() => null)
      if (targetTable?.branchId) {
        branchId = targetTable.branchId
      }
    }

    let branch: any = getCachedBranchMeta(branchId)
    if (!branch || !branch.organizationId || !branch.restaurantId) {
      if (branchId) {
        branch = await prisma.branch.findUnique({
          where: { id: branchId },
          select: { id: true, organizationId: true, restaurantId: true, name: true },
        })
      }
      if (!branch || !branch.organizationId || !branch.restaurantId) {
        branch = await prisma.branch.findFirst({
          orderBy: { isPrimary: 'desc' },
          select: { id: true, organizationId: true, restaurantId: true, name: true },
        })
      }
      if (!branch) {
        const restaurant = await prisma.restaurant.findFirst()
        if (!restaurant) {
          return NextResponse.json(
            { success: false, message: 'No restaurant or branch configured in database' },
            { status: 500 }
          )
        }
        branch = await prisma.branch.create({
          data: {
            restaurantId: restaurant.id,
            organizationId: restaurant.organizationId,
            name: 'Main Branch',
            address: 'Main Dining Hall',
            isPrimary: true,
          },
          select: { id: true, organizationId: true, restaurantId: true, name: true },
        })
      }
      if (branch) {
        setCachedBranchMeta(branch)
      }
    }

    let organizationId = branch?.organizationId || branch?.restaurant?.organizationId
    let restaurantId = branch?.restaurantId || branch?.restaurant?.id
    branchId = branch?.id

    // Fallback safety: If either is still missing, resolve from DB
    if (!organizationId || !restaurantId) {
      if (branchId) {
        const fullBranch = await prisma.branch.findUnique({
          where: { id: branchId },
          select: { id: true, organizationId: true, restaurantId: true },
        })
        if (fullBranch) {
          organizationId = organizationId || fullBranch.organizationId
          restaurantId = restaurantId || fullBranch.restaurantId
        }
      }
      if (!restaurantId) {
        const firstRestaurant = await prisma.restaurant.findFirst({
          select: { id: true, organizationId: true },
        })
        if (firstRestaurant) {
          restaurantId = firstRestaurant.id
          organizationId = organizationId || firstRestaurant.organizationId
        }
      }
      if (!organizationId) {
        const firstOrg = await prisma.organization.findFirst({
          select: { id: true },
        })
        if (firstOrg) {
          organizationId = firstOrg.id
        }
      }
    }

    if (!organizationId || !restaurantId || !branchId) {
      return NextResponse.json(
        {
          success: false,
          message: 'Unable to resolve restaurant or organization context for order. Please check system setup.',
        },
        { status: 500 }
      )
    }

    // 4. Resolve Table (fresh DB check for occupancy) & 5. Fetch Menu Items concurrently
    let tableId: string | null = providedTableId || null
    let finalTableNumber = resolvedTableNumber || '1'

    const tablePromise: Promise<ResolvedTableRecord | null> = isDineIn
      ? resolveDineInTable(prisma, {
          branchId,
          tableId,
          tableNumber: resolvedTableNumber,
        })
      : Promise.resolve(null)

    // Helper regex to validate UUID format
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

    // Check memory cache for menu items (automatically busts when menu/inventory cache version changes)
    const rawIds = items.map((i: any) => i.menuItemId || i.id).filter(Boolean)
    const validUuidIds = rawIds.filter((id: string) => typeof id === 'string' && uuidRegex.test(id))
    const nowMs = Date.now()
    const currentMenuCacheVersion = getMenuCacheVersion()
    const uncachedItemIds = validUuidIds.filter((id: string) => {
      const cached = inMemoryMenuItemCache.get(id)
      return (
        !cached ||
        cached.cacheVersion !== currentMenuCacheVersion ||
        nowMs - cached.cachedAt > MENU_ITEM_CACHE_TTL
      )
    })

    const menuItemsPromise = uncachedItemIds.length > 0
      ? prisma.menuItem.findMany({
          where: {
            id: { in: uncachedItemIds },
            deletedAt: null,
          },
          select: {
            id: true,
            name: true,
            basePrice: true,
            isAvailable: true,
            metadata: true,
            category: { select: { name: true } },
          },
        })
      : Promise.resolve([])

    // Run table lookup & missing menu items lookup in parallel
    const [resolvedTableData, freshMenuItems] = await Promise.all([
      tablePromise,
      menuItemsPromise,
    ])

    // Update in-memory menu items cache
    if (freshMenuItems && Array.isArray(freshMenuItems)) {
      for (const m of freshMenuItems) {
        const metaRecipe = Array.isArray((m.metadata as any)?.recipe)
          ? ((m.metadata as any).recipe as RecipeIngredient[])
          : undefined
        inMemoryMenuItemCache.set(m.id, {
          id: m.id,
          name: m.name,
          basePrice: Number(m.basePrice),
          isAvailable: m.isAvailable !== false,
          categoryName: m.category?.name,
          recipe: metaRecipe,
          cacheVersion: currentMenuCacheVersion,
          cachedAt: nowMs,
        })
      }
    }

    let claimedTableRecord: ResolvedTableRecord | null = resolvedTableData
    const claimedPartyGroup = (claimedTableRecord?.metadata as any)?.partyGroup || null
    const claimedWaitlistMeta =
      (claimedTableRecord?.metadata as any)?.waitlistAssigned ||
      (claimedTableRecord?.metadata as any)?.seatedWaitlist ||
      null
    const isWaitlistAssignedOrder = Boolean(
      claimedWaitlistMeta &&
        ((resolvedCustomerId &&
          claimedWaitlistMeta.customerId &&
          String(resolvedCustomerId) === String(claimedWaitlistMeta.customerId)) ||
          (body.waitlistEntryId &&
            claimedWaitlistMeta.entryId &&
            String(body.waitlistEntryId) === String(claimedWaitlistMeta.entryId)) ||
          (body.guestSessionId &&
            claimedWaitlistMeta.guestSessionId &&
            String(body.guestSessionId) === String(claimedWaitlistMeta.guestSessionId)) ||
          (normalizedCustomerPhone &&
            claimedWaitlistMeta.customerPhone &&
            normalizedCustomerPhone === normalizePhoneForStorage(claimedWaitlistMeta.customerPhone)))
    )
    const isPartyGroupOrder = Boolean(
      claimedPartyGroup &&
        ((body.partyGroupId && String(body.partyGroupId) === String(claimedPartyGroup.id)) ||
          (body.partyMemberId &&
            (String(body.partyMemberId) === String(claimedPartyGroup.hostMemberId) ||
              (Array.isArray(claimedPartyGroup.members) &&
                claimedPartyGroup.members.some(
                  (m: any) => String(m.id) === String(body.partyMemberId)
                )))))
    )

    if (claimedTableRecord) {
      tableId = claimedTableRecord.id
      finalTableNumber = claimedTableRecord.tableNumber

      // Fast-fail for customer orders if table is already occupied or unavailable
      // (unless this order belongs to an active Party Group or the waitlist-assigned customer)
      if (isDineIn && !isStaffPosOrder) {
        const effectiveStatus = getEffectiveTableStatus(
          claimedTableRecord.status,
          claimedTableRecord.metadata
        )
        if (
          effectiveStatus !== 'available' &&
          !(isPartyGroupOrder && effectiveStatus === 'occupied') &&
          !(isWaitlistAssignedOrder && (effectiveStatus === 'reserved' || effectiveStatus === 'occupied'))
        ) {
          return NextResponse.json(
            {
              success: false,
              code: effectiveStatus === 'occupied' ? 'TABLE_OCCUPIED' : 'TABLE_UNAVAILABLE',
              tableStatus: effectiveStatus,
              tableNumber: claimedTableRecord.tableNumber,
              message: formatUnavailableTableMessage(
                claimedTableRecord.tableNumber,
                effectiveStatus
              ),
            },
            { status: 409 }
          )
        }
      }
    } else if (isDineIn) {
      const branchTableCount = await prisma.restaurantTable.count({
        where: { branchId, deletedAt: null },
      })

      // Reject unknown tables when the branch already has configured tables (prevents bypassing occupied checks)
      if (!isStaffPosOrder && branchTableCount > 0) {
        return NextResponse.json(
          {
            success: false,
            code: 'TABLE_NOT_FOUND',
            message: `Table "${resolvedTableNumber || providedTableId}" was not found. Please select an available table.`,
          },
          { status: 404 }
        )
      }

      if (resolvedTableNumber && !tableId) {
        try {
          const newTable = await prisma.restaurantTable.create({
            data: {
              branchId,
              restaurantId,
              organizationId,
              tableNumber: resolvedTableNumber,
              capacity: 4,
              section: 'dining',
              status: 'available',
            },
            select: { id: true, tableNumber: true, status: true, metadata: true },
          })
          claimedTableRecord = newTable
          tableId = newTable.id
          finalTableNumber = newTable.tableNumber
        } catch (tblErr) {
          console.warn('Could not create table record:', tblErr)
        }
      }
    }

    // Check item availability (manual toggle) AND live ingredient stock for requested quantities
    const stockCheckItems: Array<{
      menuItemId?: string | null
      name: string
      quantity: number
      recipe?: RecipeIngredient[] | null
    }> = []

    for (const reqItem of items) {
      const reqId = reqItem.menuItemId || reqItem.id
      const cached = reqId ? inMemoryMenuItemCache.get(reqId) : undefined
      if (cached && cached.isAvailable === false) {
        return NextResponse.json(
          {
            success: false,
            code: 'ITEM_OUT_OF_STOCK',
            message: `"${cached.name}" is currently out of stock and cannot be ordered.`,
          },
          { status: 400 }
        )
      }
      stockCheckItems.push({
        menuItemId: reqId && typeof reqId === 'string' && uuidRegex.test(reqId) ? reqId : null,
        name: reqItem.name || reqItem.itemName || cached?.name || 'Menu Item',
        quantity: Math.max(1, parseInt(reqItem.quantity || '1') || 1),
        recipe: cached?.recipe ?? null,
      })
    }

    const stockValidation = await validateOrderIngredientsStock({
      organizationId,
      items: stockCheckItems,
    })
    if (!stockValidation.ok) {
      return NextResponse.json(
        {
          success: false,
          code: 'INSUFFICIENT_INVENTORY',
          shortages: stockValidation.shortages,
          message:
            stockValidation.message ||
            'One or more required ingredients are out of stock in inventory.',
        },
        { status: 400 }
      )
    }

    // 6. Build Order Items data & calculate totals
    let calculatedSubtotal = 0
    const orderItemsCreateData: any[] = []

    for (const it of items) {
      const rawId = it.menuItemId || it.id
      const dbItem = rawId ? inMemoryMenuItemCache.get(rawId) : null
      const qty = Math.max(1, parseInt(it.quantity || '1') || 1)
      const name = it.name || it.itemName || dbItem?.name || 'Menu Item'
      const clientPrice = parseFloat(it.price || 0) || 0
      const dbPrice = dbItem ? Number(dbItem.basePrice) : 0
      const price = clientPrice > 0 ? clientPrice : dbPrice
      const itemTotal = price * qty

      calculatedSubtotal += itemTotal

      let resolvedMenuItemId = rawId && typeof rawId === 'string' && uuidRegex.test(rawId) ? rawId : null

      // If missing or non-UUID (e.g. VIP custom dish), find or create a valid MenuItem record
      if (!resolvedMenuItemId) {
        const existingItem = await prisma.menuItem.findFirst({
          where: {
            organizationId,
            name: { equals: name, mode: 'insensitive' },
            deletedAt: null,
          },
          select: { id: true },
        })

        if (existingItem) {
          resolvedMenuItemId = existingItem.id
        } else {
          try {
            // Find or create category for custom table items
            let defaultCat = await prisma.menuCategory.findFirst({
              where: { organizationId, deletedAt: null },
              select: { id: true },
            })
            if (!defaultCat) {
              defaultCat = await prisma.menuCategory.create({
                data: {
                  organizationId,
                  restaurantId,
                  name: 'Chef Specials',
                },
                select: { id: true },
              })
            }

            const newItem = await prisma.menuItem.create({
              data: {
                organizationId,
                restaurantId,
                categoryId: defaultCat.id,
                name,
                basePrice: price,
                isAvailable: true,
                isVegetarian: true,
                description: it.specialInstructions || it.notes || 'Table Custom Dish',
              },
              select: { id: true },
            })
            resolvedMenuItemId = newItem.id
          } catch (createErr) {
            console.warn('Could not create custom MenuItem, falling back to any existing MenuItem:', createErr)
            const anyItem = await prisma.menuItem.findFirst({
              where: { organizationId, deletedAt: null },
              select: { id: true },
            })
            resolvedMenuItemId = anyItem?.id || null
          }
        }
      }

      if (!resolvedMenuItemId) {
        return NextResponse.json(
          {
            success: false,
            message: `Could not resolve menu item for "${name}". Please ensure menu items are set up.`,
          },
          { status: 400 }
        )
      }

      orderItemsCreateData.push({
        organizationId,
        menuItemId: resolvedMenuItemId,
        variantId: it.variantId && uuidRegex.test(it.variantId) ? it.variantId : null,
        itemName: name,
        basePrice: price,
        quantity: qty,
        itemTotal,
        specialInstructions: it.specialInstructions || it.notes || null,
      })
    }

    // 6.5 Auto-link waiter/staff placed orders to active customer at this table
    let effectiveCustomerId = resolvedCustomerId
    if (!effectiveCustomerId && isDineIn && (tableId || finalTableNumber)) {
      try {
        const sessionCutoff = new Date(Date.now() - 12 * 60 * 60 * 1000)
        const cleanTableNum = String(finalTableNumber).trim()
        const activeTableOrder = await prisma.order.findFirst({
          where: {
            branchId,
            deletedAt: null,
            createdAt: { gte: sessionCutoff },
            customerId: { not: null },
            isBilled: false,
            status: {
              in: [
                'pending',
                'PENDING',
                'confirmed',
                'preparing',
                'PREPARING',
                'ready',
                'READY',
                'served',
                'SERVED',
                'ACCEPTED',
              ] as any[],
            },
            OR: [
              ...(tableId ? [{ tableId }] : []),
              { table: { tableNumber: cleanTableNum } },
              { metadata: { path: ['tableNumber'], equals: cleanTableNum } },
            ],
          },
          orderBy: { createdAt: 'desc' },
          select: { customerId: true },
        })

        if (activeTableOrder?.customerId) {
          effectiveCustomerId = activeTableOrder.customerId
        }
      } catch (err) {
        console.warn('Could not auto-link active customer for table order:', err)
      }
    }

    // Coupon and Discount handling (First-Time: 15% off, Existing: 10% off, Review: 1-time 10% off)
    const rawCouponCode = body.couponCode || body.coupon || null
    const couponCode = rawCouponCode ? String(rawCouponCode).trim().toUpperCase() : null
    let discountAmount = 0
    let discountPercentage = 0
    let discountReason: string | null = null

    if (couponCode) {
      if (couponCode === 'FIRST15') {
        const isFirstTime = effectiveCustomerId
          ? await isCustomerFirstOrder(effectiveCustomerId)
          : true

        if (isFirstTime) {
          discountPercentage = 15
          discountAmount = Math.round(calculatedSubtotal * 0.15 * 100) / 100
          discountReason = 'First-Time Customer Special (15% off) - FIRST15'
        } else if (calculatedSubtotal >= 1000) {
          discountPercentage = 10
          discountAmount = Math.round(calculatedSubtotal * 0.10 * 100) / 100
          discountReason = 'Existing Customer Discount (10% off on orders above ₹1,000)'
        }
      } else if (couponCode.startsWith('REVIEW10') || couponCode.includes('REVIEW')) {
        // Enforce 1 review discount per customer (check if already claimed)
        let reviewAlreadyClaimed = false
        try {
          const feedback = await prisma.customerFeedback.findFirst({
            where: {
              OR: [
                { discountCode: { equals: couponCode, mode: 'insensitive' } },
                ...(effectiveCustomerId ? [{ customerId: effectiveCustomerId }] : []),
              ],
              discountClaimed: true,
            },
          })
          if (feedback) {
            reviewAlreadyClaimed = true
          }
        } catch (err) {}

        if (!reviewAlreadyClaimed && calculatedSubtotal >= 300) {
          discountPercentage = 10
          discountAmount = Math.round(calculatedSubtotal * 0.10 * 100) / 100
          discountReason = `Review Discount (10% off) - ${couponCode}`
        }
      } else if (couponCode === 'EXISTING10' || couponCode === 'WELCOME10') {
        if (calculatedSubtotal >= 1000) {
          discountPercentage = 10
          discountAmount = Math.round(calculatedSubtotal * 0.10 * 100) / 100
          discountReason = `${couponCode} (10% off on orders above ₹1,000)`
        }
      } else if (body.discountAmount && Number(body.discountAmount) > 0) {
        discountAmount = Math.min(calculatedSubtotal, Number(body.discountAmount))
        discountPercentage = Number(body.discountPercentage) || 0
        discountReason = couponCode || 'Promotional Discount'
      }
    } else if (body.discountAmount && Number(body.discountAmount) > 0) {
      discountAmount = Math.min(calculatedSubtotal, Number(body.discountAmount))
      discountPercentage = Number(body.discountPercentage) || 0
      discountReason = body.discountReason || 'Manual Discount'
    }

    // 5% GST tax calculation on discounted subtotal
    const taxRate = 0.05
    const taxableSubtotal = Math.max(0, calculatedSubtotal - discountAmount)
    const taxAmount = Math.round(taxableSubtotal * taxRate * 100) / 100
    const finalTotal = Math.round((taxableSubtotal + taxAmount) * 100) / 100

    // 7. Generate Unique Order Number
    const now = new Date()
    const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '')
    const randomSuffix = Math.floor(1000 + Math.random() * 9000)
    const orderNumber = `ORD-${dateStr}-${randomSuffix}`

    // 8. Newly placed orders must start as 'pending' so they appear in KDS 'Incoming' queue
    const finalStatus = 'pending'

    // Enforce Party Group Hard Limit if active on table
    if (isDineIn && tableId && body.partyMemberId) {
      const tableWithParty = await prisma.restaurantTable.findUnique({
        where: { id: tableId },
        select: { metadata: true },
      })
      const partyGroup = (tableWithParty?.metadata as any)?.partyGroup
      if (
        partyGroup &&
        partyGroup.billingMode !== 'self_pay' &&
        partyGroup.limitType === 'hard' &&
        Number(partyGroup.perPersonLimit) > 0 &&
        body.partyMemberId !== partyGroup.hostMemberId
      ) {
        const limit = Number(partyGroup.perPersonLimit)
        const memberOrders = await prisma.order.findMany({
          where: {
            tableId,
            deletedAt: null,
            status: { notIn: ['cancelled', 'CANCELLED', 'refunded', 'completed'] },
            metadata: { path: ['partyMemberId'], equals: String(body.partyMemberId) },
          },
          select: { totalAmount: true },
        })
        const alreadySpent = memberOrders.reduce((s, o) => s + Number(o.totalAmount || 0), 0)
        if (alreadySpent + finalTotal > limit) {
          return NextResponse.json(
            {
              success: false,
              message: `Party limit of ₹${limit}/person reached (Spent: ₹${alreadySpent.toFixed(0)}, This order: ₹${finalTotal.toFixed(0)}). Ask ${partyGroup.hostName || 'Host'} to raise limit or switch to Self-Pay.`,
            },
            { status: 400 }
          )
        }
      }
    }

    // 9. Atomically claim table & persist Order in database
    const order = await prisma.$transaction(async (tx) => {
      if (isDineIn && claimedTableRecord) {
        await validateAndClaimDineInTable(tx, {
          table: claimedTableRecord,
          isStaffPosOrder,
          allowOccupiedPartyOrder: isPartyGroupOrder,
          allowWaitlistAssignedOrder: isWaitlistAssignedOrder,
        })
      }

      return tx.order.create({
        data: {
          organizationId,
          branchId,
          restaurantId,
          orderNumber,
          orderType: isDineIn ? 'dine_in' : 'takeaway',
          status: finalStatus as any,
          paymentStatus: 'pending',
          tableId,
          customerId: effectiveCustomerId,
          subtotal: new Prisma.Decimal(calculatedSubtotal),
          discountAmount: new Prisma.Decimal(discountAmount),
          discountPercentage: new Prisma.Decimal(discountPercentage),
          discountReason: discountReason,
          taxAmount: new Prisma.Decimal(taxAmount),
          totalAmount: new Prisma.Decimal(finalTotal),
          total: new Prisma.Decimal(finalTotal),
          notes: notes || null,
          source: body.source || 'QR_MENU',
          isLocationLocked: parsedLocked,
          vehicleNumber: parsedVehicle,
          landmarkNote: parsedLandmark,
          customerLat: parsedLat,
          customerLng: parsedLng,
          locationAccuracy: parsedAccuracy,
          locationCapturedAt: parsedCapturedAt,
          metadata: {
            tableNumber: finalTableNumber,
            customerName: body.customerName || (parsedVehicle ? `Car Guest (${parsedVehicleName ? `${parsedVehicleName} - ` : ''}${parsedVehicle})` : parsedVehicleName ? `Car Guest (${parsedVehicleName})` : 'Table Guest'),
            ...(normalizedCustomerPhone ? { customerPhone: normalizedCustomerPhone } : {}),
            placedVia: body.source === 'POS' ? 'POS_TERMINAL' : 'QR_SELF_ORDER',
            ...(body.partyGroupId ? { partyGroupId: String(body.partyGroupId) } : {}),
            ...(body.partyMemberId ? { partyMemberId: String(body.partyMemberId) } : {}),
            ...(body.partyMemberName ? { partyMemberName: String(body.partyMemberName).slice(0, 80) } : {}),
            subtotal: calculatedSubtotal,
            discountAmount,
            discountPercentage,
            discountReason,
            couponCode,
            taxAmount,
            isLocationLocked: parsedLocked,
            vehicleName: parsedVehicleName,
            vehicleNumber: parsedVehicle,
            landmarkNote: parsedLandmark,
            customerLat: parsedLat,
            customerLng: parsedLng,
            locationAccuracy: parsedAccuracy,
            locationCapturedAt: parsedCapturedAt ? parsedCapturedAt.toISOString() : null,
          },
          items: {
            create: orderItemsCreateData,
          },
        },
        select: {
          id: true,
          orderNumber: true,
          status: true,
          totalAmount: true,
          discountAmount: true,
          createdAt: true,
          isLocationLocked: true,
          vehicleNumber: true,
          landmarkNote: true,
          customerLat: true,
          customerLng: true,
          locationAccuracy: true,
          locationCapturedAt: true,
        },
      })
    })

    // Persist customer order stats & review coupon claim before returning so subsequent checks see updated state
    const postOrderUpdates: Promise<unknown>[] = []
    if (effectiveCustomerId) {
      postOrderUpdates.push(
        prisma.customer
          .update({
            where: { id: effectiveCustomerId },
            data: {
              totalOrders: { increment: 1 },
              totalSpent: { increment: finalTotal },
            },
          })
          .catch((e) => {
            console.warn('Could not increment customer order stats:', e)
          })
      )
    }

    // If review coupon code was used, mark it claimed in customerFeedback
    if (couponCode) {
      postOrderUpdates.push(
        prisma.customerFeedback
          .updateMany({
            where: { discountCode: { equals: couponCode, mode: 'insensitive' } },
            data: { discountClaimed: true },
          })
          .catch((e) => {
            console.warn('Could not mark review discount claimed:', e)
          })
      )
    }

    if (isDineIn && isWaitlistAssignedOrder && claimedTableRecord) {
      postOrderUpdates.push(
        markWaitlistEntryStatus({
          restaurantId: claimedWaitlistMeta?.restaurantId || restaurantId,
          organizationId,
          entryId: claimedWaitlistMeta?.entryId || body.waitlistEntryId || null,
          tableId: claimedTableRecord.id,
          customerId: resolvedCustomerId,
          guestSessionId: body.guestSessionId || null,
          nextStatus: 'seated',
        })
      )
    }

    if (postOrderUpdates.length > 0) {
      await Promise.allSettled(postOrderUpdates)
    }

    // Invalidate dashboard stats cache, sidebar counts cache, POS tables cache, KDS cache, and live orders cache immediately
    invalidateDashboardStatsCache(branchId)
    invalidateSidebarCountsCache()
    invalidatePOSTablesCache()
    invalidateKDSCache()
    invalidateLiveOrdersCache()

    // 10. Register immediately into KDS live queue for kitchen display
    try {
      registerActiveLiveOrder({
        id: order.orderNumber,
        fullId: order.id,
        tableNumber: parsedVehicle ? `🚗 ${parsedVehicle}` : parsedVehicleName ? `🚗 ${parsedVehicleName}` : `Table ${finalTableNumber}`,
        source: body.source === 'POS' ? 'pos' : 'qr_order',
        waiter: body.waiter || (body.source === 'POS' ? 'POS Staff' : 'QR Self-Order'),
        customerName: body.customerName || (parsedVehicle ? `Car (${parsedVehicleName ? `${parsedVehicleName} · ` : ''}${parsedVehicle})` : parsedVehicleName ? `Car (${parsedVehicleName})` : `Guest (${finalTableNumber})`),
        status: 'pending',
        priority: 'normal',
        createdAt: order.createdAt.toISOString(),
        specialNotes: notes || undefined,
        isLocationLocked: parsedLocked,
        vehicleName: parsedVehicleName,
        vehicleNumber: parsedVehicle,
        landmarkNote: parsedLandmark,
        customerLat: parsedLat,
        customerLng: parsedLng,
        locationAccuracy: parsedAccuracy,
        locationCapturedAt: parsedCapturedAt ? parsedCapturedAt.toISOString() : null,
        items: orderItemsCreateData.map((i: any) => {
          const dbItem = inMemoryMenuItemCache.get(i.menuItemId)
          return {
            id: i.menuItemId,
            name: i.itemName,
            quantity: i.quantity,
            station: getKitchenStation(
              i.itemName,
              dbItem?.categoryName
            ),
            completed: false,
          }
        }),
      })
    } catch (kdsErr) {
      console.warn('Could not register in KDS live queue:', kdsErr)
    }

    // 11. Dispatch real-time new order notification to Waiter & Staff bell (non-blocking)
    const notifTableLabel = parsedVehicle
      ? `🚗 ${parsedVehicleName ? `${parsedVehicleName} (${parsedVehicle})` : parsedVehicle}`
      : parsedVehicleName
      ? `🚗 ${parsedVehicleName}`
      : `Table ${finalTableNumber}`
    const notifItemsSummary = orderItemsCreateData
      .map((i: any) => `${i.quantity}× ${i.itemName}`)
      .join(', ')

    createPersistentNotification({
      type: 'new_order',
      title: `🛎️ New Order #${order.orderNumber} (${notifTableLabel})`,
      body: `${notifItemsSummary || 'New order received'} — ₹${finalTotal.toFixed(0)}`,
      customerId: effectiveCustomerId || null,
      organizationId: organizationId || null,
      metadata: {
        orderId: order.id,
        orderNumber: order.orderNumber,
        tableNumber: notifTableLabel,
        customerId: effectiveCustomerId || null,
        itemsSummary: notifItemsSummary,
      },
    }).catch((err) => console.warn('New order notification error:', err))

    return NextResponse.json(
      {
        success: true,
        message: 'Order sent to kitchen successfully!',
        data: {
          id: order.id,
          orderNumber: order.orderNumber,
          tableNumber: finalTableNumber,
          status: order.status,
          subtotal: calculatedSubtotal,
          taxAmount,
          totalAmount: finalTotal,
          itemsCount: orderItemsCreateData.length,
          createdAt: order.createdAt,
          isLocationLocked: order.isLocationLocked,
          vehicleName: parsedVehicleName,
          vehicleNumber: order.vehicleNumber,
          landmarkNote: order.landmarkNote,
          customerLat: order.customerLat,
          customerLng: order.customerLng,
          locationAccuracy: order.locationAccuracy,
          locationCapturedAt: order.locationCapturedAt,
        },
      },
      { status: 201 }
    )
  } catch (error: any) {
    if (error instanceof TableBookingConflictError) {
      return NextResponse.json(
        {
          success: false,
          code: error.code,
          tableStatus: error.tableStatus,
          tableNumber: error.tableNumber,
          message: error.message,
        },
        { status: error.statusCode }
      )
    }
    console.error('Error creating order:', error)
    return NextResponse.json(
      {
        success: false,
        message: error?.message || 'Failed to place order. Please try again.',
      },
      { status: 500 }
    )
  }
}
