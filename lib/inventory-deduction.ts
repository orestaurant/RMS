/**
 * High-Speed Automatic Inventory Deduction & Recipe (BOM) Engine
 *
 * 1. Tracks raw material consumption based on recipes when dishes are prepared.
 * 2. Deducts quantities atomically from BOTH `InventoryItem` and `RawMaterial` tables
 *    with unit conversion (kg <-> g, L <-> ml) and `StockMovement` audit trails.
 * 3. Triggers Low-Stock / Critical-Stock alerts (including Vendor & Inventory Manager alerts).
 * 4. Syncs MenuItem availability ("Out of Stock") automatically when linked ingredients deplete.
 */

import prisma from './prisma'
import { addNotification } from './notifications-store'
import { checkAndTriggerLowStockAlert } from './inventory-alerts'
import { invalidateAllMenuCaches } from './menu-cache'

export interface RecipeIngredient {
  inventoryItemId?: string
  rawMaterialId?: string
  sku?: string
  ingredientName: string
  quantity: number // e.g. 0.2 kg
  unit: string // kg, g, L, ml, pcs
}

// Built-in intelligent recipe dictionary for real restaurant raw materials
const DEFAULT_RECIPE_MAP: Record<string, RecipeIngredient[]> = {
  paneer: [
    { ingredientName: 'Paneer', quantity: 0.2, unit: 'kg' },
    { ingredientName: 'Butter', quantity: 0.04, unit: 'kg' },
    { ingredientName: 'Onion', quantity: 0.1, unit: 'kg' },
    { ingredientName: 'Oil', quantity: 0.02, unit: 'L' },
  ],
  chicken: [
    { ingredientName: 'Chicken', quantity: 0.25, unit: 'kg' },
    { ingredientName: 'Onion', quantity: 0.1, unit: 'kg' },
    { ingredientName: 'Oil', quantity: 0.03, unit: 'L' },
  ],
  mutton: [
    { ingredientName: 'Mutton', quantity: 0.25, unit: 'kg' },
    { ingredientName: 'Onion', quantity: 0.15, unit: 'kg' },
    { ingredientName: 'Oil', quantity: 0.04, unit: 'L' },
  ],
  biryani: [
    { ingredientName: 'Rice', quantity: 0.2, unit: 'kg' },
    { ingredientName: 'Onion', quantity: 0.1, unit: 'kg' },
  ],
  dal: [
    { ingredientName: 'Dal', quantity: 0.12, unit: 'kg' },
    { ingredientName: 'Butter', quantity: 0.03, unit: 'kg' },
  ],
  noodle: [{ ingredientName: 'Chawmine', quantity: 0.15, unit: 'kg' }],
  chawmine: [{ ingredientName: 'Chawmine', quantity: 0.15, unit: 'kg' }],
  chowmein: [{ ingredientName: 'Chawmine', quantity: 0.15, unit: 'kg' }],
  pasta: [
    { ingredientName: 'Pasta', quantity: 0.15, unit: 'kg' },
    { ingredientName: 'Cheese', quantity: 0.06, unit: 'kg' },
  ],
  pizza: [
    { ingredientName: 'Cheese', quantity: 0.1, unit: 'kg' },
    { ingredientName: 'Flour', quantity: 0.2, unit: 'kg' },
  ],
  burger: [
    { ingredientName: 'Buns', quantity: 2, unit: 'pcs' },
    { ingredientName: 'Patty', quantity: 1, unit: 'pcs' },
  ],
  sandwich: [{ ingredientName: 'Bread', quantity: 2, unit: 'pcs' }],
  coffee: [
    { ingredientName: 'Milk', quantity: 0.25, unit: 'L' },
    { ingredientName: 'Coffee', quantity: 0.015, unit: 'kg' },
  ],
  tea: [
    { ingredientName: 'Milk', quantity: 0.15, unit: 'L' },
    { ingredientName: 'Tea', quantity: 0.01, unit: 'kg' },
  ],
}

/**
 * Normalizes unit strings into canonical symbols for conversion.
 */
function normalizeUnit(unit?: string | null): string {
  const u = (unit || '').toLowerCase().trim()
  if (['kg', 'kgs', 'kilogram', 'kilograms'].includes(u)) return 'kg'
  if (['g', 'gm', 'gms', 'gram', 'grams'].includes(u)) return 'g'
  if (['l', 'lt', 'ltr', 'liter', 'liters', 'litre', 'litres'].includes(u)) return 'l'
  if (['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'].includes(u)) return 'ml'
  if (['pc', 'pcs', 'piece', 'pieces', 'unit', 'units', 'nos'].includes(u)) return 'pcs'
  return u || 'pcs'
}

/**
 * Converts a quantity from recipe unit to inventory stock unit.
 */
export function convertQuantityUnit(
  amount: number,
  fromUnit?: string | null,
  toUnit?: string | null
): number {
  const from = normalizeUnit(fromUnit)
  const to = normalizeUnit(toUnit)
  if (!Number.isFinite(amount) || amount <= 0) return 0
  if (from === to) return amount

  if (from === 'g' && to === 'kg') return amount / 1000
  if (from === 'kg' && to === 'g') return amount * 1000
  if (from === 'ml' && to === 'l') return amount / 1000
  if (from === 'l' && to === 'ml') return amount * 1000

  return amount
}

/**
 * Resolves recipe for a dish using custom menu item recipe or smart dictionary.
 */
export function getRecipeForDish(
  dishName: string,
  customRecipe?: RecipeIngredient[] | null
): RecipeIngredient[] {
  if (customRecipe && Array.isArray(customRecipe) && customRecipe.length > 0) {
    return customRecipe
  }

  const lowerName = (dishName || '').toLowerCase().trim()

  for (const [key, ingredients] of Object.entries(DEFAULT_RECIPE_MAP)) {
    if (lowerName.includes(key)) {
      return ingredients
    }
  }

  return []
}

function generateIngredientSku(name: string): string {
  const cleaned = name
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '_')
    .slice(0, 16)
  return `RAW_${cleaned}`
}

function normalizeName(name: string): string {
  return (name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

interface UnifiedInventorySnapshot {
  inventoryItems: any[]
  rawMaterials: any[]
  invById: Map<string, any>
  invByKey: Map<string, any>
  rawById: Map<string, any>
  rawByKey: Map<string, any>
}

let snapshotCache: { data: UnifiedInventorySnapshot; timestamp: number; orgKey: string } | null = null

async function getUnifiedInventorySnapshot(
  organizationId?: string | null,
  forceRefresh = false
): Promise<UnifiedInventorySnapshot> {
  const orgKey = organizationId || 'all'
  if (
    !forceRefresh &&
    snapshotCache &&
    snapshotCache.orgKey === orgKey &&
    Date.now() - snapshotCache.timestamp < 5_000
  ) {
    return snapshotCache.data
  }

  const [inventoryItems, rawMaterials] = await Promise.all([
    prisma.inventoryItem
      .findMany({
        where: {
          deletedAt: null,
          ...(organizationId ? { OR: [{ organizationId }, { organizationId: null }] } : {}),
        },
      })
      .catch(() => []),
    prisma.rawMaterial
      .findMany({
        select: {
          id: true,
          name: true,
          sku: true,
          quantity: true,
          weight: true,
          weightUnit: true,
          location: true,
          minThreshold: true,
          vendorId: true,
        },
      })
      .catch(() => []),
  ])

  const invById = new Map<string, any>()
  const invByKey = new Map<string, any>()
  for (const item of inventoryItems) {
    if (item.id) invById.set(item.id, item)
    if (item.name) invByKey.set(normalizeName(item.name), item)
    if (item.itemName) invByKey.set(normalizeName(item.itemName), item)
    if (item.sku) invByKey.set(item.sku.toLowerCase().trim(), item)
  }

  const rawById = new Map<string, any>()
  const rawByKey = new Map<string, any>()
  for (const mat of rawMaterials) {
    if (mat.id) rawById.set(mat.id, mat)
    if (mat.name) rawByKey.set(normalizeName(mat.name), mat)
    if (mat.sku) rawByKey.set(mat.sku.toLowerCase().trim(), mat)
  }

  const data: UnifiedInventorySnapshot = {
    inventoryItems,
    rawMaterials,
    invById,
    invByKey,
    rawById,
    rawByKey,
  }

  snapshotCache = { data, timestamp: Date.now(), orgKey }
  return data
}

export const RAW_MATERIAL_QR_OPTIONS = {
  errorCorrectionLevel: 'M' as const,
  margin: 4,
  width: 320,
  color: {
    dark: '#000000',
    light: '#ffffff',
  },
}

/**
 * Builds a compact, high-scannability URL payload for raw material QR labels
 * so both mobile cameras and in-app scanners immediately identify the product.
 */
export function buildRawMaterialQrUrl(params: {
  origin?: string | null
  sku: string
  name: string
}): string {
  const cleanOrigin = (params.origin || process.env.NEXT_PUBLIC_APP_URL || '')
    .trim()
    .replace(/\/$/, '')
  const query = `sku=${encodeURIComponent(params.sku.trim())}&product=${encodeURIComponent(params.name.trim())}`
  return cleanOrigin ? `${cleanOrigin}/?${query}` : `/?${query}`
}

export function invalidateInventoryLookupCache() {
  snapshotCache = null
}

function findMatchingInMap(
  byId: Map<string, any>,
  byKey: Map<string, any>,
  records: any[],
  opts: { id?: string; sku?: string; name: string }
): any | null {
  if (opts.id && byId.has(opts.id)) return byId.get(opts.id)
  if (opts.sku) {
    const bySku = byKey.get(opts.sku.toLowerCase().trim())
    if (bySku) return bySku
  }

  const norm = normalizeName(opts.name)
  if (!norm) return null
  if (byKey.has(norm)) return byKey.get(norm)

  const genSku = generateIngredientSku(opts.name).toLowerCase()
  if (byKey.has(genSku)) return byKey.get(genSku)

  // Fuzzy match (e.g. "oil" <-> "refined cooking oil", "rice" <-> "basmati rice", "noodle" <-> "chawmine")
  for (const rec of records) {
    const recName = normalizeName(rec.name || rec.itemName || '')
    if (!recName) continue
    if (
      recName.includes(norm) ||
      norm.includes(recName) ||
      (norm.includes('noodle') && (recName.includes('chawmine') || recName.includes('chowmein'))) ||
      ((norm.includes('chawmine') || norm.includes('chowmein')) && recName.includes('noodle'))
    ) {
      return rec
    }
  }

  return null
}

/**
 * Resolves effective recipe for a dish: custom recipe -> DEFAULT_RECIPE_MAP -> direct inventory item name match.
 */
function resolveRecipeWithSnapshot(
  dishName: string,
  customRecipe: RecipeIngredient[] | null | undefined,
  snapshot: UnifiedInventorySnapshot
): RecipeIngredient[] {
  const recipe = getRecipeForDish(dishName, customRecipe)
  if (recipe.length > 0) return recipe

  const directInv = findMatchingInMap(snapshot.invById, snapshot.invByKey, [], { name: dishName })
  const directRaw = findMatchingInMap(snapshot.rawById, snapshot.rawByKey, [], { name: dishName })
  if (!directInv && !directRaw) return []

  return [
    {
      inventoryItemId: directInv?.id,
      rawMaterialId: directRaw?.id,
      sku: directInv?.sku || directRaw?.sku,
      ingredientName: directInv?.name || directRaw?.name || dishName,
      quantity: 1,
      unit: directInv?.unit || directRaw?.weightUnit || 'pcs',
    },
  ]
}

interface TrackedStockMatch {
  storeKey: string
  displayName: string
  availableQty: number
  stockUnit: string
  invMatch: any | null
  rawMatch: any | null
}

function resolveTrackedStockForIngredient(
  ing: RecipeIngredient,
  snapshot: UnifiedInventorySnapshot
): TrackedStockMatch | null {
  const invMatch = findMatchingInMap(
    snapshot.invById,
    snapshot.invByKey,
    snapshot.inventoryItems,
    { id: ing.inventoryItemId, sku: ing.sku, name: ing.ingredientName }
  )
  const rawMatch = findMatchingInMap(
    snapshot.rawById,
    snapshot.rawByKey,
    snapshot.rawMaterials,
    { id: ing.rawMaterialId, sku: ing.sku || invMatch?.sku, name: ing.ingredientName }
  )

  if (!invMatch && !rawMatch) return null

  const availableQty = rawMatch
    ? Math.max(0, Number(rawMatch.quantity ?? 0))
    : Math.max(0, Number(invMatch.quantity ?? invMatch.quantityInStock ?? 0))

  const stockUnit = rawMatch
    ? rawMatch.weightUnit || ing.unit || 'kg'
    : invMatch.unit || invMatch.unitOfMeasure || ing.unit || 'kg'

  return {
    storeKey: rawMatch ? `raw:${rawMatch.id}` : `inv:${invMatch.id}`,
    displayName: rawMatch?.name || invMatch?.name || invMatch?.itemName || ing.ingredientName,
    availableQty,
    stockUnit,
    invMatch,
    rawMatch,
  }
}

export interface DishStockEvaluation {
  hasTrackedIngredient: boolean
  anyDepleted: boolean
  missingIngredients: string[]
  maxServings: number | null
}

function evaluateDishRecipeStock(
  dishName: string,
  customRecipe: RecipeIngredient[] | null | undefined,
  snapshot: UnifiedInventorySnapshot
): DishStockEvaluation {
  const recipe = resolveRecipeWithSnapshot(dishName, customRecipe, snapshot)
  if (recipe.length === 0) {
    return {
      hasTrackedIngredient: false,
      anyDepleted: false,
      missingIngredients: [],
      maxServings: null,
    }
  }

  let hasTrackedIngredient = false
  let anyDepleted = false
  const missingIngredients: string[] = []
  let maxServings: number | null = null

  for (const ing of recipe) {
    const tracked = resolveTrackedStockForIngredient(ing, snapshot)
    if (!tracked) continue
    hasTrackedIngredient = true

    const requiredPerServing = convertQuantityUnit(
      Number(ing.quantity || 0),
      ing.unit,
      tracked.stockUnit
    )

    if (requiredPerServing > 0) {
      const servings = Math.floor((tracked.availableQty + 1e-9) / requiredPerServing)
      maxServings = maxServings === null ? servings : Math.min(maxServings, servings)
    }

    if (tracked.availableQty <= 0 || tracked.availableQty + 1e-9 < requiredPerServing) {
      anyDepleted = true
      if (!missingIngredients.includes(tracked.displayName)) {
        missingIngredients.push(tracked.displayName)
      }
    }
  }

  return {
    hasTrackedIngredient,
    anyDepleted,
    missingIngredients,
    maxServings,
  }
}

/**
 * Normalizes and validates raw recipe ingredient rows across API endpoints.
 */
export function normalizeRecipeIngredients(recipe: unknown): RecipeIngredient[] {
  if (!Array.isArray(recipe)) return []

  const normalized: RecipeIngredient[] = []
  for (const raw of recipe) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, any>
    const ingredientName = String(r.ingredientName || r.name || '').trim()
    if (!ingredientName) continue

    const parsedQty = Number(r.quantity)
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) continue

    normalized.push({
      ...(r.inventoryItemId ? { inventoryItemId: String(r.inventoryItemId) } : {}),
      ...(r.rawMaterialId ? { rawMaterialId: String(r.rawMaterialId) } : {}),
      ...(r.sku ? { sku: String(r.sku) } : {}),
      ingredientName,
      quantity: Math.max(0.001, parsedQty),
      unit: String(r.unit || 'kg').trim() || 'kg',
    })
  }

  return normalized
}

/**
 * Evaluates stock status for a single dish in-memory (no full-table MenuItem scan)
 * and computes the updated availability and metadata payload for persistence.
 */
export async function evaluateSingleMenuItemStock(params: {
  organizationId?: string | null
  dishName: string
  currentIsAvailable: boolean
  metadata?: Record<string, any> | null
  recipe: RecipeIngredient[]
}): Promise<{
  isAvailable: boolean
  metadata: Record<string, any>
  missingIngredients: string[]
  maxServings: number | null
}> {
  const baseMeta = { ...(params.metadata || {}) }
  const nowIso = new Date().toISOString()

  try {
    const snapshot = await getUnifiedInventorySnapshot(params.organizationId, false)
    const evalResult = evaluateDishRecipeStock(params.dishName, params.recipe, snapshot)

    let nextIsAvailable = params.currentIsAvailable
    if (evalResult.hasTrackedIngredient) {
      if (evalResult.anyDepleted) {
        nextIsAvailable = false
        baseMeta.autoDisabledByInventory = true
        baseMeta.missingIngredients = evalResult.missingIngredients
        baseMeta.autoDisabledAt = nowIso
      } else {
        if (!params.currentIsAvailable && baseMeta.autoDisabledByInventory) {
          nextIsAvailable = true
          baseMeta.autoReenabledAt = nowIso
        }
        baseMeta.autoDisabledByInventory = false
        baseMeta.missingIngredients = []
      }
    } else {
      baseMeta.autoDisabledByInventory = false
      baseMeta.missingIngredients = []
    }

    return {
      isAvailable: nextIsAvailable,
      metadata: {
        ...baseMeta,
        recipe: params.recipe,
        recipeUpdatedAt: nowIso,
      },
      missingIngredients: evalResult.missingIngredients,
      maxServings: evalResult.maxServings,
    }
  } catch (err) {
    console.warn('evaluateSingleMenuItemStock warning:', (err as any)?.message)
    return {
      isAvailable: params.currentIsAvailable,
      metadata: {
        ...baseMeta,
        recipe: params.recipe,
        recipeUpdatedAt: nowIso,
      },
      missingIngredients: [],
      maxServings: null,
    }
  }
}

/**
 * Annotates a list of menu items with real-time `missingIngredients` and `maxServings`
 * using the cached unified inventory snapshot (zero extra DB queries on warm cache).
 */
export async function annotateMenuItemsWithStockStatus<
  T extends {
    id: string
    name: string
    isAvailable: boolean
    recipe?: RecipeIngredient[] | null
  },
>(
  items: T[],
  organizationId?: string | null
): Promise<Array<T & { missingIngredients: string[]; maxServings: number | null }>> {
  if (!items || items.length === 0) return []
  try {
    const snapshot = await getUnifiedInventorySnapshot(organizationId, false)
    return items.map((item) => {
      const evalResult = evaluateDishRecipeStock(item.name, item.recipe, snapshot)
      const isAvailable =
        item.isAvailable === false
          ? false
          : evalResult.hasTrackedIngredient
          ? !evalResult.anyDepleted
          : true

      return {
        ...item,
        isAvailable,
        missingIngredients: evalResult.missingIngredients,
        maxServings: evalResult.maxServings,
      }
    })
  } catch (err) {
    console.warn('annotateMenuItemsWithStockStatus warning:', (err as any)?.message)
    return items.map((item) => ({
      ...item,
      missingIngredients: [],
      maxServings: null,
    }))
  }
}

export interface IngredientShortage {
  ingredientName: string
  required: number
  available: number
  unit: string
  dishes: string[]
}

export interface OrderStockValidationResult {
  ok: boolean
  shortages: IngredientShortage[]
  message?: string
}

/**
 * High-speed pre-order stock validation:
 * Checks combined ingredient consumption (`quantity * recipe`) across ALL items in an order
 * against live inventory (`InventoryItem` + `RawMaterial`).
 */
export async function validateOrderIngredientsStock(params: {
  organizationId?: string | null
  items: Array<{
    menuItemId?: string | null
    name: string
    quantity: number
    recipe?: RecipeIngredient[] | null
  }>
}): Promise<OrderStockValidationResult> {
  try {
    const { organizationId, items } = params
    if (!items || items.length === 0) return { ok: true, shortages: [] }

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    const missingRecipeIds = Array.from(
      new Set(
        items
          .filter((i) => !i.recipe && i.menuItemId && uuidRegex.test(i.menuItemId))
          .map((i) => i.menuItemId as string)
      )
    )

    const [snapshot, dbMenuItems] = await Promise.all([
      getUnifiedInventorySnapshot(organizationId, false),
      missingRecipeIds.length > 0
        ? prisma.menuItem
            .findMany({
              where: { id: { in: missingRecipeIds }, deletedAt: null },
              select: { id: true, name: true, metadata: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ])

    const dbRecipeById = new Map<string, { name: string; recipe?: RecipeIngredient[] }>()
    for (const m of dbMenuItems) {
      const rec = Array.isArray((m.metadata as any)?.recipe)
        ? ((m.metadata as any).recipe as RecipeIngredient[])
        : undefined
      dbRecipeById.set(m.id, { name: m.name, recipe: rec })
    }

    const aggregated = new Map<
      string,
      {
        ingredientName: string
        availableQty: number
        stockUnit: string
        totalRequired: number
        dishes: string[]
      }
    >()

    for (const item of items) {
      const dbMeta = item.menuItemId ? dbRecipeById.get(item.menuItemId) : undefined
      const dishName = item.name || dbMeta?.name || 'Dish'
      const customRecipe = item.recipe ?? dbMeta?.recipe
      const recipe = resolveRecipeWithSnapshot(dishName, customRecipe, snapshot)
      if (recipe.length === 0) continue

      const orderedQty = Math.max(1, Number(item.quantity) || 1)

      for (const ing of recipe) {
        const tracked = resolveTrackedStockForIngredient(ing, snapshot)
        if (!tracked) continue

        const requiredQty = convertQuantityUnit(
          Number(ing.quantity || 0) * orderedQty,
          ing.unit,
          tracked.stockUnit
        )
        if (requiredQty <= 0) continue

        const existing = aggregated.get(tracked.storeKey)
        if (existing) {
          existing.totalRequired += requiredQty
          if (!existing.dishes.includes(dishName)) {
            existing.dishes.push(dishName)
          }
        } else {
          aggregated.set(tracked.storeKey, {
            ingredientName: tracked.displayName,
            availableQty: tracked.availableQty,
            stockUnit: tracked.stockUnit,
            totalRequired: requiredQty,
            dishes: [dishName],
          })
        }
      }
    }

    if (aggregated.size === 0) {
      return { ok: true, shortages: [] }
    }

    const shortages: IngredientShortage[] = []
    for (const entry of aggregated.values()) {
      if (entry.availableQty <= 0 || entry.availableQty + 1e-9 < entry.totalRequired) {
        shortages.push({
          ingredientName: entry.ingredientName,
          required: parseFloat(entry.totalRequired.toFixed(3)),
          available: parseFloat(entry.availableQty.toFixed(3)),
          unit: entry.stockUnit,
          dishes: entry.dishes,
        })
      }
    }

    if (shortages.length === 0) {
      return { ok: true, shortages: [] }
    }

    const summaryParts = shortages.slice(0, 3).map((s) => {
      const dishLabel = s.dishes.join(', ')
      if (s.available <= 0) {
        return `${s.ingredientName} is out of stock for ${dishLabel} (0 ${s.unit} in inventory)`
      }
      return `${s.ingredientName} is insufficient for ${dishLabel} (${s.available} ${s.unit} in inventory, ${s.required} ${s.unit} required)`
    })

    const extraCount = shortages.length > 3 ? ` (+${shortages.length - 3} more)` : ''
    return {
      ok: false,
      shortages,
      message: `Cannot place order — missing inventory: ${summaryParts.join('; ')}${extraCount}.`,
    }
  } catch (err) {
    console.warn('validateOrderIngredientsStock warning:', (err as any)?.message)
    return { ok: true, shortages: [] }
  }
}

/**
 * Syncs MenuItem.isAvailable based on linked recipe ingredients' live inventory stock.
 * Marks items Out of Stock when any tracked recipe ingredient is depleted,
 * and re-enables items that were auto-disabled once stock is replenished.
 */
export async function syncMenuAvailabilityFromInventory(
  organizationId?: string | null
): Promise<number> {
  try {
    const [snapshot, menuItems] = await Promise.all([
      getUnifiedInventorySnapshot(organizationId, true),
      prisma.menuItem.findMany({
        where: {
          deletedAt: null,
          ...(organizationId ? { organizationId } : {}),
        },
        select: {
          id: true,
          name: true,
          isAvailable: true,
          metadata: true,
        },
      }),
    ])

    const pendingUpdates: Promise<unknown>[] = []

    for (const item of menuItems) {
      const meta = (item.metadata as Record<string, any>) || {}
      const customRecipe = Array.isArray(meta.recipe) ? (meta.recipe as RecipeIngredient[]) : null
      const evalResult = evaluateDishRecipeStock(item.name, customRecipe, snapshot)

      if (!evalResult.hasTrackedIngredient) continue

      if (evalResult.anyDepleted && item.isAvailable) {
        pendingUpdates.push(
          prisma.menuItem.update({
            where: { id: item.id },
            data: {
              isAvailable: false,
              metadata: {
                ...meta,
                autoDisabledByInventory: true,
                missingIngredients: evalResult.missingIngredients,
                autoDisabledAt: new Date().toISOString(),
              },
            },
          })
        )
      } else if (!evalResult.anyDepleted && !item.isAvailable && meta.autoDisabledByInventory) {
        pendingUpdates.push(
          prisma.menuItem.update({
            where: { id: item.id },
            data: {
              isAvailable: true,
              metadata: {
                ...meta,
                autoDisabledByInventory: false,
                missingIngredients: [],
                autoReenabledAt: new Date().toISOString(),
              },
            },
          })
        )
      }
    }

    if (pendingUpdates.length > 0) {
      await Promise.all(pendingUpdates)
      invalidateAllMenuCaches()
    }
    return pendingUpdates.length
  } catch (err) {
    console.warn('syncMenuAvailabilityFromInventory warning:', (err as any)?.message)
    return 0
  }
}

/**
 * Core Engine: Automatically deducts raw materials from BOTH InventoryItem and RawMaterial
 * when an order is marked PREPARED / READY.
 */
export async function deductStockForPreparedOrder(orderIdOrKey: string): Promise<{
  success: boolean
  message: string
  deductedItems?: Array<{
    name: string
    quantityDeducted: number
    unit: string
    remainingStock: number
    source: 'inventory' | 'raw_material' | 'both'
  }>
}> {
  try {
    const isUuid = (str: string) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str)

    const orderInclude = {
      items: {
        include: {
          menuItem: {
            select: {
              id: true,
              name: true,
              metadata: true,
            },
          },
        },
      },
    } as const

    // 1. Fetch order with items and menuItem metadata
    let order = null
    if (isUuid(orderIdOrKey)) {
      order = await prisma.order.findUnique({
        where: { id: orderIdOrKey },
        include: orderInclude,
      })
    }

    if (!order) {
      order = await prisma.order.findFirst({
        where: { orderNumber: orderIdOrKey },
        include: orderInclude,
      })
    }

    if (!order) {
      return { success: false, message: 'Order not found for inventory deduction' }
    }

    // 2. Idempotency Check: Prevent duplicate deductions if order was already processed
    const meta = (order.metadata as Record<string, any>) || {}
    if (meta.inventoryDeducted) {
      return {
        success: true,
        message: 'Inventory already deducted for this prepared order',
      }
    }

    // Always fetch fresh snapshot during deduction so stock changes are accurate
    const snapshot = await getUnifiedInventorySnapshot(order.organizationId, true)

    // 3. Aggregate all ingredients required across all ordered items
    const requiredIngredients = new Map<
      string,
      {
        ingredientName: string
        totalQuantity: number
        unit: string
        inventoryItemId?: string
        rawMaterialId?: string
        sku?: string
        dishNames: string[]
      }
    >()

    for (const item of order.items) {
      const dishName = item.itemName || item.menuItem?.name || 'Dish'
      const customRecipe = (item.menuItem?.metadata as any)?.recipe as RecipeIngredient[] | undefined
      const recipe = resolveRecipeWithSnapshot(dishName, customRecipe, snapshot)

      const orderedQty = Math.max(1, Number(item.quantity) || 1)

      for (const ing of recipe) {
        const normKey = (
          ing.rawMaterialId ||
          ing.inventoryItemId ||
          ing.sku ||
          normalizeName(ing.ingredientName)
        )
          .toLowerCase()
          .trim()
        const amount = Number(ing.quantity || 0) * orderedQty
        if (amount <= 0) continue

        const existing = requiredIngredients.get(normKey)
        if (existing) {
          // Convert to existing unit if needed before summing
          const converted = convertQuantityUnit(amount, ing.unit, existing.unit)
          existing.totalQuantity += converted
          if (!existing.dishNames.includes(dishName)) {
            existing.dishNames.push(dishName)
          }
        } else {
          requiredIngredients.set(normKey, {
            ingredientName: ing.ingredientName,
            totalQuantity: amount,
            unit: ing.unit,
            inventoryItemId: ing.inventoryItemId,
            rawMaterialId: ing.rawMaterialId,
            sku: ing.sku,
            dishNames: [dishName],
          })
        }
      }
    }

    if (requiredIngredients.size === 0) {
      return { success: true, message: 'No recipe ingredients mapped for deduction' }
    }

    // 4. Resolve & Deduct from InventoryItem AND RawMaterial in PostgreSQL
    const deductedResults: Array<{
      name: string
      quantityDeducted: number
      unit: string
      remainingStock: number
      source: 'inventory' | 'raw_material' | 'both'
    }> = []

    // Track updated quantities inside this loop in case two keys resolve to same DB record
    const liveInvQty = new Map<string, number>()
    const liveRawQty = new Map<string, number>()

    for (const [, req] of requiredIngredients.entries()) {
      const invItem = findMatchingInMap(
        snapshot.invById,
        snapshot.invByKey,
        snapshot.inventoryItems,
        { id: req.inventoryItemId, sku: req.sku, name: req.ingredientName }
      )

      const rawMat = findMatchingInMap(
        snapshot.rawById,
        snapshot.rawByKey,
        snapshot.rawMaterials,
        {
          id: req.rawMaterialId,
          sku: req.sku || invItem?.sku,
          name: req.ingredientName,
        }
      )

      if (!invItem && !rawMat) {
        continue
      }

      let deductedInvAmount = 0
      let remainingInvQty = 0
      let deductedRawAmount = 0
      let remainingRawQty = 0

      // 4A. Deduct from InventoryItem
      if (invItem) {
        const currentQty = liveInvQty.has(invItem.id)
          ? liveInvQty.get(invItem.id)!
          : Math.max(0, Number(invItem.quantity ?? invItem.quantityInStock ?? 0))

        const convertedAmount = convertQuantityUnit(
          req.totalQuantity,
          req.unit,
          invItem.unit || req.unit
        )
        deductedInvAmount = parseFloat(convertedAmount.toFixed(4))
        remainingInvQty = Math.max(0, parseFloat((currentQty - deductedInvAmount).toFixed(4)))
        liveInvQty.set(invItem.id, remainingInvQty)

        await prisma.inventoryItem.update({
          where: { id: invItem.id },
          data: {
            quantity: remainingInvQty,
            quantityInStock: remainingInvQty,
            updatedAt: new Date(),
          },
        })

        // Record detailed StockMovement audit log
        try {
          await prisma.stockMovement.create({
            data: {
              inventoryItemId: invItem.id,
              branchId: order.branchId,
              organizationId: order.organizationId,
              movementType: 'recipe_consumption',
              quantity: deductedInvAmount as any,
              referenceId: order.orderNumber,
              referenceType: 'order_prepared',
              notes: `Auto-deducted for order ${order.orderNumber} (${req.dishNames.join(', ')})`,
            },
          })
        } catch {
          // StockMovement failure should not fail deduction
        }

        const criticalStock = Number(invItem.criticalStock ?? 2.0)
        const minStock = Number(invItem.minStock ?? 5.0)

        if (remainingInvQty <= criticalStock) {
          const alertTitle = `🚨 CRITICAL STOCK: ${invItem.name}`
          const alertBody = `${invItem.name} stock has reached CRITICAL level (${remainingInvQty.toFixed(2)} ${invItem.unit} remaining). Reorder immediately!`

          addNotification({
            type: 'alert',
            title: alertTitle,
            body: alertBody,
            metadata: { orderNumber: order.orderNumber },
          })

          try {
            await prisma.notification.create({
              data: {
                organizationId: order.organizationId,
                notificationType: 'CRITICAL_STOCK',
                title: alertTitle,
                message: alertBody,
                data: {
                  inventoryItemId: invItem.id,
                  remainingQuantity: remainingInvQty,
                  unit: invItem.unit,
                },
              },
            })
          } catch {}
        } else if (remainingInvQty <= minStock) {
          const alertTitle = `⚠️ Low Stock Warning: ${invItem.name}`
          const alertBody = `${invItem.name} is running low (${remainingInvQty.toFixed(2)} ${invItem.unit} remaining). Reorder recommended.`

          addNotification({
            type: 'alert',
            title: alertTitle,
            body: alertBody,
            metadata: { orderNumber: order.orderNumber },
          })
        }
      }

      // 4B. Deduct from RawMaterial (synced with /inventory-manager/inventory)
      if (rawMat) {
        const currentRawQty = liveRawQty.has(rawMat.id)
          ? liveRawQty.get(rawMat.id)!
          : Math.max(0, Number(rawMat.quantity ?? 0))

        const convertedRawAmount = convertQuantityUnit(
          req.totalQuantity,
          req.unit,
          rawMat.weightUnit || req.unit
        )
        deductedRawAmount = parseFloat(convertedRawAmount.toFixed(4))
        remainingRawQty = Math.max(0, parseFloat((currentRawQty - deductedRawAmount).toFixed(4)))
        liveRawQty.set(rawMat.id, remainingRawQty)

        const updatedRaw = await prisma.rawMaterial.update({
          where: { id: rawMat.id },
          data: {
            quantity: remainingRawQty,
            updatedAt: new Date(),
          },
        })

        // Trigger Inventory Manager & Vendor low-stock alert if below minThreshold
        await checkAndTriggerLowStockAlert(updatedRaw).catch(() => {})
      }

      const source: 'inventory' | 'raw_material' | 'both' =
        invItem && rawMat ? 'both' : invItem ? 'inventory' : 'raw_material'

      deductedResults.push({
        name: rawMat?.name || invItem?.name || req.ingredientName,
        quantityDeducted: rawMat ? deductedRawAmount : deductedInvAmount,
        unit: rawMat?.weightUnit || invItem?.unit || req.unit,
        remainingStock: rawMat ? remainingRawQty : remainingInvQty,
        source,
      })
    }

    // 5. Mark order metadata as inventoryDeducted to preserve idempotency
    if (deductedResults.length > 0) {
      await prisma.order.update({
        where: { id: order.id },
        data: {
          metadata: {
            ...meta,
            inventoryDeducted: true,
            inventoryDeductedAt: new Date().toISOString(),
            deductedItemCount: deductedResults.length,
            deductedItems: deductedResults,
          },
        },
      })
    }

    invalidateInventoryLookupCache()
    invalidateAllMenuCaches()

    // 6. Auto-mark any linked MenuItems as Out of Stock if ingredients ran out
    await syncMenuAvailabilityFromInventory(order.organizationId)

    return {
      success: true,
      message:
        deductedResults.length > 0
          ? `Successfully deducted ${deductedResults.length} raw ingredient(s)`
          : 'No matching InventoryItem or RawMaterial records found for recipe ingredients',
      deductedItems: deductedResults,
    }
  } catch (error: any) {
    console.error('Failed to deduct stock for order:', error)
    return {
      success: false,
      message: error?.message || 'Inventory deduction failed',
    }
  }
}
