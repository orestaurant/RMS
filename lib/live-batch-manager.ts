/**
 * Live Batch Manager
 * Real-time 20-Second Order Add-on & Fair Batch Distribution System
 * Synchronizes Chef KDS, Customer Screen, and Waiter Screen using server timestamps.
 */

import prisma from '@/lib/prisma'
import {
  invalidateKDSCache,
  invalidateLiveOrdersCache,
  registerActiveLiveOrder,
  getRealTimeLiveOrders,
  updateFallbackOrder,
} from '@/lib/kds-utils'
import { invalidateDashboardStatsCache } from '@/lib/dashboard-cache'
import {
  notifyOrderPrepared,
  markOrderPreparedNotificationsRead,
} from '@/lib/notifications-store'
import { deductStockForPreparedOrder } from '@/lib/inventory-deduction'

export type BatchStatus =
  | 'PREPARING_LOCK_WINDOW' // 20s open grace window for live customer +1 add-ons
  | 'IN_KITCHEN_LOCKED'      // 20s expired: locked in kitchen, new orders go to next batch
  | 'READY'                  // Chef cooked batch: fair FIFO distribution executed
  | 'SERVED'                 // Waiter served all allocated portions

export interface BatchAllocation {
  id: string
  orderId?: string
  orderNumber: string
  tableNumber: string | number
  customerName?: string
  customerId?: string
  quantity: number
  isAddon: boolean
  createdAt: number
  status: 'cooking' | 'ready' | 'served'
}

export interface LiveBatch {
  id: string
  restaurantId?: string
  dishName: string
  menuItemId?: string
  station: string
  cuisine: string
  status: BatchStatus
  startedAt: number        // Server epoch ms
  timerExpiresAt: number   // Server epoch ms (startedAt + durationMs)
  durationMs: number       // Snapshot of configured window in ms when batch started
  totalQuantity: number
  leadTicketId: string
  leadOrderNumber: string
  leadTableNumber: string | number
  allocations: BatchAllocation[]
  distributionHistory?: Array<{
    allocationId: string
    orderNumber: string
    tableNumber: string | number
    customerName: string
    quantityAllocated: number
    distributedAt: number
  }>
  updatedAt: number
}

export const DEFAULT_LIVE_BATCH_WINDOW_SECONDS = 20
export const MIN_LIVE_BATCH_WINDOW_SECONDS = 5
export const MAX_LIVE_BATCH_WINDOW_SECONDS = 300
const WINDOW_CACHE_TTL_MS = 60_000

const globalForLiveBatches = globalThis as unknown as {
  __rms_live_batches__?: Map<string, LiveBatch>
  __rms_live_window_cache__?: Map<string, { seconds: number; expiresAt: number }>
  __rms_live_window_inflight__?: Map<string, Promise<number>>
}

const windowCache =
  globalForLiveBatches.__rms_live_window_cache__ ??
  (globalForLiveBatches.__rms_live_window_cache__ = new Map<
    string,
    { seconds: number; expiresAt: number }
  >())

const inflightWindowReads =
  globalForLiveBatches.__rms_live_window_inflight__ ??
  (globalForLiveBatches.__rms_live_window_inflight__ = new Map<string, Promise<number>>())

export function sanitizeLiveBatchWindowSeconds(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return DEFAULT_LIVE_BATCH_WINDOW_SECONDS
  return Math.min(
    MAX_LIVE_BATCH_WINDOW_SECONDS,
    Math.max(MIN_LIVE_BATCH_WINDOW_SECONDS, Math.round(num))
  )
}

export function setCachedLiveBatchWindowSeconds(seconds: number, restaurantId?: string | null) {
  const safe = sanitizeLiveBatchWindowSeconds(seconds)
  const expiresAt = Date.now() + WINDOW_CACHE_TTL_MS
  windowCache.set('default', { seconds: safe, expiresAt })
  if (restaurantId) {
    windowCache.set(restaurantId, { seconds: safe, expiresAt })
  }
}

export function invalidateLiveBatchWindowCache() {
  windowCache.clear()
  inflightWindowReads.clear()
}

function extractWindowSecondsFromSetupData(data: unknown): number | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const raw = (data as Record<string, unknown>).liveBatchWindowSeconds
  if (raw === undefined || raw === null) return null
  return sanitizeLiveBatchWindowSeconds(raw)
}

/**
 * Reads the configured live add-on batch window (in seconds) with a 60s in-memory cache
 * and in-flight deduplication for sub-millisecond hot-path reads during batch creation & polling.
 */
export async function getLiveBatchWindowSeconds(restaurantId?: string | null): Promise<number> {
  const cacheKey = restaurantId || 'default'
  const cached = windowCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.seconds
  }

  const inflight = inflightWindowReads.get(cacheKey)
  if (inflight) {
    return inflight
  }

  const readPromise = (async () => {
    try {
      if (restaurantId) {
        const settings = await prisma.restaurantSettings.findUnique({
          where: { restaurantId },
          select: { restaurantId: true, aiSetupData: true },
        })
        const extracted = extractWindowSecondsFromSetupData(settings?.aiSetupData)
        const resolved = extracted ?? DEFAULT_LIVE_BATCH_WINDOW_SECONDS
        const expiresAt = Date.now() + WINDOW_CACHE_TTL_MS
        windowCache.set(restaurantId, { seconds: resolved, expiresAt })
        if (extracted !== null) {
          windowCache.set('default', { seconds: resolved, expiresAt })
        }
        return resolved
      }

      // No restaurantId provided: prefer the most recently updated settings that explicitly
      // configured liveBatchWindowSeconds so multi-restaurant setups never fall back to an
      // unconfigured older restaurant.
      const recentSettings = await prisma.restaurantSettings.findMany({
        where: { deletedAt: null },
        orderBy: { updatedAt: 'desc' },
        take: 10,
        select: { restaurantId: true, aiSetupData: true },
      })

      let resolved = DEFAULT_LIVE_BATCH_WINDOW_SECONDS
      let matchedRestaurantId: string | null = null
      for (const s of recentSettings) {
        const extracted = extractWindowSecondsFromSetupData(s.aiSetupData)
        if (extracted !== null) {
          resolved = extracted
          matchedRestaurantId = s.restaurantId
          break
        }
      }

      setCachedLiveBatchWindowSeconds(resolved, matchedRestaurantId)
      return resolved
    } catch {
      return DEFAULT_LIVE_BATCH_WINDOW_SECONDS
    } finally {
      inflightWindowReads.delete(cacheKey)
    }
  })()

  inflightWindowReads.set(cacheKey, readPromise)
  return readPromise
}

/**
 * Persists the admin-configured live add-on batch window (in seconds) and updates cache immediately.
 */
export async function updateLiveBatchWindowSeconds(params: {
  seconds: number
  restaurantId?: string | null
  organizationId?: string | null
}): Promise<{ seconds: number; restaurantId: string }> {
  const sanitized = sanitizeLiveBatchWindowSeconds(params.seconds)

  const restaurant = params.restaurantId
    ? await prisma.restaurant.findFirst({
        where: { id: params.restaurantId, deletedAt: null },
        select: { id: true, organizationId: true },
      })
    : params.organizationId
    ? await prisma.restaurant.findFirst({
        where: { organizationId: params.organizationId, deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true, organizationId: true },
      })
    : await prisma.restaurant.findFirst({
        where: { deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true, organizationId: true },
      })

  if (!restaurant) {
    throw new Error('No active restaurant found for this account.')
  }

  const existing = await prisma.restaurantSettings.findUnique({
    where: { restaurantId: restaurant.id },
    select: { aiSetupData: true },
  })

  const prevData =
    existing?.aiSetupData &&
    typeof existing.aiSetupData === 'object' &&
    !Array.isArray(existing.aiSetupData)
      ? (existing.aiSetupData as Record<string, unknown>)
      : {}

  const updatedSetupData = {
    ...prevData,
    liveBatchWindowSeconds: sanitized,
    liveBatchWindowUpdatedAt: new Date().toISOString(),
  }

  await prisma.restaurantSettings.upsert({
    where: { restaurantId: restaurant.id },
    update: { aiSetupData: updatedSetupData },
    create: {
      restaurantId: restaurant.id,
      organizationId: restaurant.organizationId,
      aiSetupData: updatedSetupData,
    },
  })

  invalidateLiveBatchWindowCache()
  setCachedLiveBatchWindowSeconds(sanitized, restaurant.id)

  // Also sync any currently active / cooking batches for this restaurant so Admin's
  // adjustment reflects immediately on both KDS and Customer Live Tracker!
  const now = Date.now()
  const newDurationMs = sanitized * 1000
  for (const batch of liveBatches.values()) {
    if (batch.restaurantId && batch.restaurantId !== restaurant.id) continue
    if (batch.status === 'PREPARING_LOCK_WINDOW' || batch.status === 'IN_KITCHEN_LOCKED') {
      batch.durationMs = newDurationMs
      batch.timerExpiresAt = batch.startedAt + newDurationMs
      batch.status = now < batch.timerExpiresAt ? 'PREPARING_LOCK_WINDOW' : 'IN_KITCHEN_LOCKED'
      batch.updatedAt = now
    }
  }
  invalidateKDSCache()
  invalidateLiveOrdersCache()

  return { seconds: sanitized, restaurantId: restaurant.id }
}

// In-Memory store for active live batches (shared across Next.js route chunks via globalThis)
const liveBatches =
  globalForLiveBatches.__rms_live_batches__ ??
  (globalForLiveBatches.__rms_live_batches__ = new Map<string, LiveBatch>())

// Clean up old completed batches (older than 20 minutes)
function pruneOldBatches() {
  const cutoff = Date.now() - 20 * 60 * 1000
  for (const [id, batch] of liveBatches.entries()) {
    if ((batch.status === 'SERVED' || batch.status === 'READY') && batch.updatedAt < cutoff) {
      liveBatches.delete(id)
    }
  }
}

/**
 * Get all active live batches. Automatically transitions batches whose 20s timer
 * has passed from PREPARING_LOCK_WINDOW to IN_KITCHEN_LOCKED.
 */
export function getLiveBatches(): { serverTime: number; batches: LiveBatch[] } {
  const now = Date.now()
  pruneOldBatches()

  const result: LiveBatch[] = []
  for (const batch of liveBatches.values()) {
    // Check if 20-second grace window has elapsed
    if (batch.status === 'PREPARING_LOCK_WINDOW' && now >= batch.timerExpiresAt) {
      batch.status = 'IN_KITCHEN_LOCKED'
      batch.updatedAt = now
    }
    result.push(batch)
  }

  // Sort: active lock windows first, then locked/cooking, then ready
  result.sort((a, b) => {
    if (a.status === 'PREPARING_LOCK_WINDOW' && b.status !== 'PREPARING_LOCK_WINDOW') return -1
    if (b.status === 'PREPARING_LOCK_WINDOW' && a.status !== 'PREPARING_LOCK_WINDOW') return 1
    return b.updatedAt - a.updatedAt
  })

  return {
    serverTime: now,
    batches: result,
  }
}

export interface LiveBatchOrderSummary {
  id: string
  status: BatchStatus
  startedAt: number
  timerExpiresAt: number
  durationMs: number
  dishName: string
  totalQuantity: number
}

/**
 * Builds an O(1) lookup index from orderId / orderNumber / leadTicketId -> active LiveBatchSummary.
 */
export function buildLiveBatchOrderIndex(): {
  serverTime: number
  byOrderKey: Map<string, LiveBatchOrderSummary>
} {
  const { serverTime, batches } = getLiveBatches()
  const byOrderKey = new Map<string, LiveBatchOrderSummary>()

  for (const b of batches) {
    const summary: LiveBatchOrderSummary = {
      id: b.id,
      status: b.status,
      startedAt: b.startedAt,
      timerExpiresAt: b.timerExpiresAt,
      durationMs: b.durationMs || Math.max(1000, b.timerExpiresAt - b.startedAt),
      dishName: b.dishName,
      totalQuantity: b.totalQuantity,
    }
    const registerKey = (key?: string | null) => {
      if (!key) return
      const existing = byOrderKey.get(key)
      // Prefer active 20s lock window if an order spans multiple batches
      if (!existing || (summary.status === 'PREPARING_LOCK_WINDOW' && existing.status !== 'PREPARING_LOCK_WINDOW')) {
        byOrderKey.set(key, summary)
      }
    }
    registerKey(b.leadOrderNumber)
    registerKey(b.leadTicketId)
    for (const alloc of b.allocations) {
      registerKey(alloc.orderId)
      registerKey(alloc.orderNumber)
    }
  }

  return { serverTime, byOrderKey }
}

/**
 * Start or join a 20-second live batch for an order / dish on Chef KDS
 */
export async function startLiveBatch(params: {
  ticketId: string
  orderId?: string
  restaurantId?: string | null
  orderNumber: string
  tableNumber: string | number
  customerName?: string
  customerId?: string
  dishName: string
  menuItemId?: string
  quantity?: number
  station?: string
  cuisine?: string
}): Promise<LiveBatch> {
  const now = Date.now()
  const qty = Math.max(1, params.quantity || 1)
  const dishKey = params.dishName.trim().toLowerCase()

  // 0. Idempotency guard: if this exact order already started/joined a batch for this dish, return it
  for (const b of liveBatches.values()) {
    if (b.dishName.trim().toLowerCase() !== dishKey) continue
    if (b.status !== 'PREPARING_LOCK_WINDOW' && b.status !== 'IN_KITCHEN_LOCKED') continue
    const alreadyInBatch = b.allocations.some(
      (a) =>
        (params.orderId && a.orderId === params.orderId) ||
        (params.orderNumber && a.orderNumber === params.orderNumber)
    )
    if (alreadyInBatch) {
      return b
    }
  }

  // 1. Check if there is an existing batch for this dish currently in active 20s grace window
  let existingBatch: LiveBatch | null = null
  for (const b of liveBatches.values()) {
    if (
      b.dishName.trim().toLowerCase() === dishKey &&
      b.status === 'PREPARING_LOCK_WINDOW' &&
      now < b.timerExpiresAt
    ) {
      existingBatch = b
      break
    }
  }

  if (existingBatch) {
    // Merge into currently active 20-second batch
    existingBatch.totalQuantity += qty
    existingBatch.allocations.push({
      id: `alloc_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      orderId: params.orderId,
      orderNumber: params.orderNumber,
      tableNumber: params.tableNumber,
      customerName: params.customerName || 'Table Guest',
      customerId: params.customerId,
      quantity: qty,
      isAddon: false,
      createdAt: now,
      status: 'cooking',
    })
    existingBatch.updatedAt = now
    invalidateKDSCache()
    invalidateLiveOrdersCache()
    return existingBatch
  }

  // 2. Create fresh Live Batch using admin-configured window duration
  const windowSeconds = await getLiveBatchWindowSeconds(params.restaurantId)
  const durationMs = windowSeconds * 1000
  const batchId = `batch_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
  const timerExpiresAt = now + durationMs

  const newBatch: LiveBatch = {
    id: batchId,
    restaurantId: params.restaurantId || undefined,
    dishName: params.dishName,
    menuItemId: params.menuItemId,
    station: params.station || 'Main Kitchen',
    cuisine: params.cuisine || 'Chef Special',
    status: 'PREPARING_LOCK_WINDOW',
    startedAt: now,
    timerExpiresAt,
    durationMs,
    totalQuantity: qty,
    leadTicketId: params.ticketId,
    leadOrderNumber: params.orderNumber,
    leadTableNumber: params.tableNumber,
    allocations: [
      {
        id: `alloc_${now}_lead`,
        orderId: params.orderId,
        orderNumber: params.orderNumber,
        tableNumber: params.tableNumber,
        customerName: params.customerName || 'Table Guest',
        customerId: params.customerId,
        quantity: qty,
        isAddon: false,
        createdAt: now,
        status: 'cooking',
      },
    ],
    updatedAt: now,
  }

  liveBatches.set(batchId, newBatch)

  // Update order status in DB / live fallback queue non-blockingly
  try {
    if (params.orderId) {
      await prisma.order.update({
        where: { id: params.orderId },
        data: { status: 'PREPARING' as any },
      }).catch(() => {})
    }
    updateFallbackOrder(params.orderNumber, { status: 'cooking' })
  } catch (e) {
    console.warn('Status update during startLiveBatch:', e)
  }

  invalidateKDSCache()
  invalidateLiveOrdersCache()
  return newBatch
}

/**
 * Customer One-Tap +1 Add-on Handler
 * Validates strict 20-second timer (now <= timerExpiresAt).
 * If window has expired, returns LOCKED and routes to next queue.
 */
export async function addAddonToBatch(params: {
  batchId?: string
  dishName?: string
  tableNumber: string | number
  customerName?: string
  customerId?: string
  quantity?: number
  bypassLock?: boolean
}): Promise<{
  success: boolean
  batch?: LiveBatch
  allocation?: BatchAllocation
  reason?: string
  message: string
  newOrderNumber?: string
}> {
  const now = Date.now()
  const qty = Math.max(1, params.quantity || 1)

  // Find target batch
  let targetBatch: LiveBatch | null = null
  if (params.batchId && liveBatches.has(params.batchId)) {
    targetBatch = liveBatches.get(params.batchId)!
  } else if (params.dishName) {
    const dishKey = params.dishName.trim().toLowerCase()
    for (const b of liveBatches.values()) {
      if (b.dishName.trim().toLowerCase() === dishKey && (params.bypassLock || b.status === 'PREPARING_LOCK_WINDOW')) {
        targetBatch = b
        break
      }
    }
  }

  if (!targetBatch) {
    return {
      success: false,
      reason: 'NOT_FOUND',
      message: 'No active cooking batch found for this dish.',
    }
  }

  // 1. Strict Server Timestamp Check (Race-condition proof) — Skipped if bypassLock is active
  if (!params.bypassLock && (now > targetBatch.timerExpiresAt || targetBatch.status !== 'PREPARING_LOCK_WINDOW')) {
    targetBatch.status = 'IN_KITCHEN_LOCKED'
    targetBatch.updatedAt = now
    invalidateKDSCache()
    invalidateLiveOrdersCache()

    const batchSec = Math.max(1, Math.round((targetBatch.durationMs || 20_000) / 1000))
    return {
      success: false,
      reason: 'LOCKED',
      message: `The ${batchSec}-second live add-on window for this batch has closed. Your order is queued for the next batch.`,
    }
  }

  // 2. Increment active batch in real-time
  targetBatch.totalQuantity += qty
  const addonOrderNumber = `ADD-${Date.now().toString().slice(-5)}`
  const allocationId = `alloc_${now}_${Math.random().toString(36).substring(2, 6)}`

  const newAllocation: BatchAllocation = {
    id: allocationId,
    orderNumber: addonOrderNumber,
    tableNumber: params.tableNumber || targetBatch.leadTableNumber,
    customerName: params.customerName || 'Customer Add-on',
    customerId: params.customerId,
    quantity: qty,
    isAddon: true,
    createdAt: now,
    status: 'cooking',
  }

  targetBatch.allocations.push(newAllocation)
  targetBatch.updatedAt = now

  // 3. Register Add-on into Database & Live Queues so Waiter and KDS reflect it instantly
  try {
    let branch = await prisma.branch.findFirst({ select: { id: true, restaurantId: true, organizationId: true } })
    if (branch) {
      // Find menu item price if possible
      let menuItem = targetBatch.menuItemId
        ? await prisma.menuItem.findUnique({ where: { id: targetBatch.menuItemId }, select: { id: true, basePrice: true, name: true } })
        : await prisma.menuItem.findFirst({ where: { name: { contains: targetBatch.dishName, mode: 'insensitive' } }, select: { id: true, basePrice: true, name: true } })

      const unitPrice = menuItem ? Number(menuItem.basePrice) : 250
      const totalAmount = unitPrice * qty

      const createdOrder = await prisma.order.create({
        data: {
          branchId: branch.id,
          restaurantId: branch.restaurantId,
          organizationId: branch.organizationId,
          orderNumber: addonOrderNumber,
          source: 'LIVE_ADDON',
          orderType: 'dine_in',
          status: 'PREPARING' as any,
          totalAmount: totalAmount,
          total: totalAmount,
          subtotal: totalAmount,
          customerId: params.customerId || null,
          metadata: {
            tableNumber: String(params.tableNumber || targetBatch.leadTableNumber),
            customerName: params.customerName || 'Customer Add-on',
            isBatchAddon: true,
            batchId: targetBatch.id,
            dishName: targetBatch.dishName,
          },
          ...(menuItem
            ? {
                items: {
                  create: [
                    {
                      organizationId: branch.organizationId,
                      menuItemId: menuItem.id,
                      itemName: targetBatch.dishName,
                      basePrice: unitPrice,
                      quantity: qty,
                      itemTotal: totalAmount,
                    },
                  ],
                },
              }
            : {}),
        },
      })
      newAllocation.orderId = createdOrder.id
    }
  } catch (err) {
    console.warn('DB record creation for batch add-on:', err)
  }

  // Register in fallback live queue for instant KDS / Waiter UI response
  registerActiveLiveOrder({
    id: addonOrderNumber,
    tableNumber: String(params.tableNumber || targetBatch.leadTableNumber),
    source: 'qr_order',
    waiter: 'Live Add-on',
    customerName: params.customerName || 'Customer Add-on',
    status: 'cooking',
    priority: 'urgent',
    createdAt: new Date().toISOString(),
    items: [
      {
        id: `addon_item_${now}`,
        name: `${targetBatch.dishName} (+1 Live Add-on)`,
        quantity: qty,
        station: targetBatch.station,
        completed: false,
      },
    ],
  })

  invalidateKDSCache()
  invalidateLiveOrdersCache()

  return {
    success: true,
    batch: targetBatch,
    allocation: newAllocation,
    newOrderNumber: addonOrderNumber,
    message: `+${qty} ${targetBatch.dishName} successfully added to Chef's active cooking batch!`,
  }
}

/**
 * Mark Batch Ready (Chef finishes cooking).
 * FAIR BATCH DISTRIBUTION LOGIC:
 * Automatically divides and allocates the cooked batch to all customer/table orders in FIFO order.
 * Updates Database, Waiter Screen table split, and Customer Screen status to 'Prepared / Ready'.
 */
export async function markBatchReady(batchId: string): Promise<{
  success: boolean
  batch?: LiveBatch
  distributions?: Array<{
    allocationId: string
    orderNumber: string
    tableNumber: string | number
    customerName: string
    quantityAllocated: number
    distributedAt: number
  }>
  message: string
}> {
  const batch = liveBatches.get(batchId)
  if (!batch) {
    return { success: false, message: 'Batch not found' }
  }

  const now = Date.now()
  batch.status = 'READY'
  batch.updatedAt = now

  // Fair FIFO Distribution: sort allocations by timestamp
  const sortedAllocations = [...batch.allocations].sort((a, b) => a.createdAt - b.createdAt)

  const distributions: Array<{
    allocationId: string
    orderNumber: string
    tableNumber: string | number
    customerName: string
    quantityAllocated: number
    distributedAt: number
  }> = []

  for (const alloc of sortedAllocations) {
    alloc.status = 'ready'
    distributions.push({
      allocationId: alloc.id,
      orderNumber: alloc.orderNumber,
      tableNumber: alloc.tableNumber,
      customerName: alloc.customerName || 'Guest',
      quantityAllocated: alloc.quantity,
      distributedAt: now,
    })

    // Update DB Order status to READY & trigger automatic inventory deduction
    try {
      if (alloc.orderId) {
        await prisma.order.update({
          where: { id: alloc.orderId },
          data: { status: 'READY' as any, preparedAt: new Date() },
        }).catch(() => {})
        await deductStockForPreparedOrder(alloc.orderId).catch(() => {})
      } else if (alloc.orderNumber) {
        await prisma.order.updateMany({
          where: { orderNumber: alloc.orderNumber },
          data: { status: 'READY' as any, preparedAt: new Date() },
        }).catch(() => {})
        await deductStockForPreparedOrder(alloc.orderNumber).catch(() => {})
      }
    } catch (dbErr) {
      console.warn('DB update during fair distribution:', dbErr)
    }

    // Update in-memory fallback orders
    updateFallbackOrder(alloc.orderNumber, { status: 'ready' })

    await notifyOrderPrepared({
      orderId: alloc.orderId || null,
      orderNumber: alloc.orderNumber,
      tableNumber: String(alloc.tableNumber || 'Table'),
      customerName: alloc.customerName || 'Guest',
      customerId: alloc.customerId || null,
      itemsSummary: `${alloc.quantity}× ${batch.dishName}`,
    }).catch(() => {})
  }

  batch.distributionHistory = distributions

  // Invalidate all caches so Chef, Customer, and Waiter screens reflect "Ready / Prepared"
  invalidateKDSCache()
  invalidateLiveOrdersCache()

  return {
    success: true,
    batch,
    distributions,
    message: `Batch prepared! Fairly distributed ${batch.totalQuantity}x ${batch.dishName} across ${distributions.length} table(s).`,
  }
}

/**
 * Mark Batch Served (Waiter delivers food to table)
 */
export async function markBatchServed(batchId: string): Promise<{ success: boolean; message: string }> {
  const batch = liveBatches.get(batchId)
  if (!batch) return { success: false, message: 'Batch not found' }

  const now = Date.now()
  batch.status = 'SERVED'
  batch.updatedAt = now

  for (const alloc of batch.allocations) {
    alloc.status = 'served'
    try {
      if (alloc.orderId) {
        await prisma.order.update({
          where: { id: alloc.orderId },
          data: { status: 'SERVED' as any },
        }).catch(() => {})
      }
      updateFallbackOrder(alloc.orderNumber, { status: 'served' })
      await markOrderPreparedNotificationsRead(alloc.orderNumber).catch(() => {})
    } catch (e) {}
  }

  invalidateKDSCache()
  invalidateLiveOrdersCache()
  return { success: true, message: 'Batch marked served.' }
}
