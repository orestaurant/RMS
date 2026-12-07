import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { authenticateAdmin, getRequestActor, resolveChefAssignedRestaurant } from '@/lib/admin-auth'
import {
  getCachedMenuItems,
  setCachedMenuItems,
  addCachedMenuItem,
  invalidateAllMenuCaches,
  parseMenuSources,
  type CachedMenuItem,
  type ParsedMenuItem,
  type UploadedMenuSource,
} from '@/lib/menu-cache'
import { getCachedBranchMeta, setCachedBranchMeta } from '@/lib/dashboard-cache'
import {
  annotateMenuItemsWithStockStatus,
  evaluateSingleMenuItemStock,
  getRecipeForDish,
  normalizeRecipeIngredients,
  type RecipeIngredient,
} from '@/lib/inventory-deduction'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const maxDuration = 120

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams
    const category = searchParams.get('category') || 'all'
    const search = searchParams.get('search') || ''
    const dietary = searchParams.get('dietary') || 'all'
    const onlyAvailable = searchParams.get('available') === 'true'
    const onlyPopular = searchParams.get('popular') === 'true'
    const branchId = searchParams.get('branchId')
    const explicitRestId = searchParams.get('restaurantId')
    const includeRecipe = searchParams.get('includeRecipe') === 'true'
    const pageParam = searchParams.get('page')
    const limitParam = searchParams.get('limit')
    let restaurantId = explicitRestId
    let chefRestaurantName: string | null = null

    const actor = await getRequestActor(request)
    if (actor?.isChef) {
      const assigned = await resolveChefAssignedRestaurant(actor.userId)
      if (assigned.restaurantId) {
        restaurantId = assigned.restaurantId
        chefRestaurantName = assigned.restaurantName
      }
    }

    // 1. High-speed in-memory cache check (< 1ms response time)
    let allItems: CachedMenuItem[] | null = getCachedMenuItems()
    let isHit = true

    if (!allItems) {
      isHit = false
      // 2. Fetch from DB using ultra-lean select query (Strictly exclude raw inventory/warehouse items, while safely handling NULL descriptions)
      const dbItems = await prisma.menuItem.findMany({
        where: {
          deletedAt: null,
          category: {
            name: { not: 'Inventory' },
          },
          OR: [
            { description: null },
            {
              NOT: {
                description: {
                  startsWith: 'SKU:',
                },
              },
            },
          ],
        },
        select: {
          id: true,
          name: true,
          description: true,
          categoryId: true,
          restaurantId: true,
          basePrice: true,
          costPrice: true,
          imageUrl: true,
          isVegetarian: true,
          isVegan: true,
          isSpicy: true,
          spiceLevel: true,
          isAvailable: true,
          preparationTimeMinutes: true,
          allergens: true,
          displayOrder: true,
          metadata: true,
          category: {
            select: {
              id: true,
              name: true,
            },
          },
          variants: {
            where: { deletedAt: null },
            select: {
              id: true,
              name: true,
              priceModifier: true,
            },
          },
        },
        orderBy: { displayOrder: 'asc' },
      })

      allItems = dbItems
        .filter(
          (item) =>
            (item.category?.name || '').toLowerCase().trim() !== 'inventory' &&
            (!item.description || !/^sku:\s*[^\s|]+\s*\|/i.test(item.description))
        )
        .map((item) => ({
          id: item.id,
          name: item.name,
          description: item.description || '',
          categoryId: item.categoryId,
          restaurantId: item.restaurantId,
          category: item.category?.name || 'Uncategorized',
          price: Number(item.basePrice),
          costPrice: item.costPrice ? Number(item.costPrice) : undefined,
          image: item.imageUrl || '',
          isVeg: item.isVegetarian,
          isVegan: item.isVegan,
          isSpicy: item.isSpicy,
          spiceLevel: item.spiceLevel || 0,
          isAvailable: item.isAvailable,
          prepTime: item.preparationTimeMinutes || 15,
          allergens: item.allergens || '',
          rating: 4.8,
          tags: item.isSpicy ? ['spicy'] : [],
          recipe: Array.isArray((item.metadata as any)?.recipe)
            ? ((item.metadata as any).recipe as RecipeIngredient[])
            : undefined,
          variants:
            item.variants?.map((v) => ({
              id: v.id,
              name: v.name,
              price: Number(v.priceModifier || 0),
            })) || [],
        }))

      setCachedMenuItems(allItems)
    }

    // Resolve branch to restaurantId if branchId provided (using cache if available)
    let organizationId: string | null = null
    if (branchId && !restaurantId) {
      const cachedBranch = getCachedBranchMeta(branchId)
      if (cachedBranch) {
        restaurantId = cachedBranch.restaurantId
        organizationId = cachedBranch.organizationId || null
      } else {
        const branch = await prisma.branch.findUnique({
          where: { id: branchId },
          select: { id: true, restaurantId: true, organizationId: true },
        })
        if (branch) {
          restaurantId = branch.restaurantId
          organizationId = branch.organizationId
          setCachedBranchMeta(branch)
        }
      }
    }

    // 3. Scope to requested restaurant/branch (or Chef's assigned restaurant) BEFORE stock annotation
    const scopedItems =
      restaurantId && (explicitRestId || branchId || actor?.isChef)
        ? allItems.filter((i) => i.restaurantId === restaurantId)
        : allItems

    // 4. In-memory live inventory annotation (<1ms on cached snapshot) & filtering
    const annotatedItems = await annotateMenuItemsWithStockStatus(scopedItems, organizationId)
    let filtered = annotatedItems.map(({ recipe, ...publicItem }) =>
      includeRecipe
        ? {
            ...publicItem,
            recipe: recipe && recipe.length > 0 ? recipe : getRecipeForDish(publicItem.name, null),
          }
        : publicItem
    )

    if (onlyAvailable) {
      filtered = filtered.filter((i) => i.isAvailable !== false)
    }

    if (dietary === 'veg') {
      filtered = filtered.filter((i) => Boolean(i.isVeg))
    } else if (dietary === 'non-veg') {
      filtered = filtered.filter((i) => !i.isVeg)
    }

    if (category && category !== 'all') {
      const catLower = category.toLowerCase()
      filtered = filtered.filter(
        (i) =>
          i.categoryId === category ||
          (i.category || '').toLowerCase() === catLower
      )
    }

    if (search.trim()) {
      const q = search.trim().toLowerCase()
      filtered = filtered
        .filter(
          (i) =>
            i.name.toLowerCase().includes(q) ||
            i.description.toLowerCase().includes(q) ||
            i.category.toLowerCase().includes(q)
        )
        .sort((a, b) => {
          const aName = a.name.toLowerCase()
          const bName = b.name.toLowerCase()
          const aScore = aName === q ? 0 : aName.startsWith(q) ? 1 : aName.includes(q) ? 2 : 3
          const bScore = bName === q ? 0 : bName.startsWith(q) ? 1 : bName.includes(q) ? 2 : 3
          return aScore - bScore
        })
    }

    if (onlyPopular) {
      const orderStats = await prisma.orderItem.groupBy({
        by: ['menuItemId'],
        where: {
          deletedAt: null,
          order: {
            deletedAt: null,
            status: { notIn: ['cancelled', 'CANCELLED'] as any[] },
            ...(restaurantId && (explicitRestId || branchId) ? { restaurantId } : {}),
          },
        },
        _sum: { quantity: true },
      })

      const orderCountMap = new Map<string, number>()
      for (const stat of orderStats) {
        orderCountMap.set(stat.menuItemId, Number(stat._sum.quantity || 0))
      }

      filtered = filtered
        .map((item) => ({
          ...item,
          orderCount: orderCountMap.get(item.id) || 0,
        }))
        .sort((a: any, b: any) => (b.orderCount || 0) - (a.orderCount || 0))
    }

    const total = filtered.length

    // 4. Pagination support (if requested)
    let responseData = filtered
    let pageNum: number | undefined
    let limitNum: number | undefined
    let totalPages: number | undefined

    if (pageParam || limitParam) {
      pageNum = Math.max(1, parseInt(pageParam || '1', 10))
      limitNum = Math.max(1, parseInt(limitParam || '10', 10))
      totalPages = Math.max(1, Math.ceil(total / limitNum))
      const startIndex = (pageNum - 1) * limitNum
      responseData = filtered.slice(startIndex, startIndex + limitNum)
    }

    return NextResponse.json(
      {
        success: true,
        data: responseData,
        meta: {
          total,
          ...(chefRestaurantName ? { restaurantId, restaurantName: chefRestaurantName } : {}),
          ...(pageNum ? { page: pageNum, limit: limitNum, totalPages } : {}),
        },
      },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'X-Menu-Cache': isHit ? 'HIT' : 'MISS',
        },
      }
    )
  } catch (error: any) {
    console.error('Error fetching menu items:', error)
    return NextResponse.json(
      { success: false, message: error?.message || 'Failed to fetch menu items' },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await getRequestActor(request)
    if (actor?.isChef) {
      return NextResponse.json(
        { success: false, message: 'Forbidden: Only Admin can add new menu items' },
        { status: 403 }
      )
    }

    const body = await request.json().catch(() => null)
    if (!body) {
      return NextResponse.json(
        { success: false, message: 'Invalid JSON request body' },
        { status: 400 }
      )
    }

    const {
      name,
      categoryId,
      category,
      restaurantId: requestedRestaurantId,
      restaurantName: requestedRestaurantName,
      price,
      basePrice,
      costPrice,
      description,
      isVeg,
      isVegetarian,
      isVegan,
      isSpicy,
      spiceLevel,
      prepTime,
      preparationTimeMinutes,
      imageUrl,
      image,
      isAvailable,
      recipe,
    } = body

    if (!name || typeof name !== 'string' || !name.trim()) {
      return NextResponse.json(
        { success: false, message: 'Item name is required' },
        { status: 400 }
      )
    }

    const itemPrice = price !== undefined ? price : basePrice
    if (itemPrice === undefined || isNaN(Number(itemPrice)) || Number(itemPrice) < 0) {
      return NextResponse.json(
        { success: false, message: 'Valid price is required' },
        { status: 400 }
      )
    }

    // Resolve target restaurant if restaurantId or restaurantName is provided
    let targetRestaurant: { id: string; organizationId: string; name: string } | null = null
    if (requestedRestaurantName && typeof requestedRestaurantName === 'string' && requestedRestaurantName.trim()) {
      const cleanRestName = requestedRestaurantName.trim()
      targetRestaurant = await prisma.restaurant.findFirst({
        where: {
          name: { equals: cleanRestName, mode: 'insensitive' },
          deletedAt: null,
        },
        select: { id: true, organizationId: true, name: true },
      })

      if (!targetRestaurant) {
        let org = await prisma.organization.findFirst({
          where: { deletedAt: null },
          select: { id: true },
        })
        if (!org) {
          const existingAnyOrg = await prisma.organization.findFirst({
            select: { id: true },
          })
          if (existingAnyOrg) {
            org = await prisma.organization.update({
              where: { id: existingAnyOrg.id },
              data: { deletedAt: null, status: 'active' },
              select: { id: true },
            })
          } else {
            const suffix = Date.now().toString(36).slice(-5)
            org = await prisma.organization.create({
              data: {
                name: 'RestoSphere Organization',
                slug: `restosphere-org-${suffix}`,
                email: `admin+${suffix}@restosphere.local`,
                status: 'active',
              },
              select: { id: true },
            })
          }
        }
        if (org) {
          const baseSlug =
            cleanRestName
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-+|-+$/g, '') || 'restaurant'
          const slugConflict = await prisma.restaurant.findFirst({
            where: { organizationId: org.id, slug: baseSlug },
            select: { id: true },
          })
          const uniqueSlug = slugConflict
            ? `${baseSlug}-${Date.now().toString(36).slice(-4)}`
            : baseSlug

          targetRestaurant = await prisma.restaurant.create({
            data: {
              organizationId: org.id,
              name: cleanRestName,
              slug: uniqueSlug,
              status: 'active',
            },
            select: { id: true, organizationId: true, name: true },
          })
        }
      }
    } else if (requestedRestaurantId && typeof requestedRestaurantId === 'string' && requestedRestaurantId.trim()) {
      targetRestaurant = await prisma.restaurant.findUnique({
        where: { id: requestedRestaurantId.trim() },
        select: { id: true, organizationId: true, name: true },
      })
    }

    // Resolve category by categoryId or category name
    let targetCat: { id: string; name: string; restaurantId: string; organizationId: string } | null = null
    if (categoryId && typeof categoryId === 'string') {
      targetCat = await prisma.menuCategory.findUnique({
        where: { id: categoryId },
        select: { id: true, name: true, restaurantId: true, organizationId: true },
      })
    }

    if (!targetCat && (category || categoryId)) {
      const searchCatName = String(category || categoryId).trim()
      targetCat = await prisma.menuCategory.findFirst({
        where: {
          name: { equals: searchCatName, mode: 'insensitive' },
          ...(targetRestaurant ? { restaurantId: targetRestaurant.id } : {}),
          deletedAt: null,
        },
        select: { id: true, name: true, restaurantId: true, organizationId: true },
      })
    }

    // If a specific restaurant was selected and the resolved category belongs to another restaurant,
    // find or create the same category name under targetRestaurant so MenuItem stays scoped to it.
    if (targetRestaurant && targetCat && targetCat.restaurantId !== targetRestaurant.id) {
      const existingRestCat = await prisma.menuCategory.findFirst({
        where: {
          restaurantId: targetRestaurant.id,
          name: { equals: targetCat.name, mode: 'insensitive' },
          deletedAt: null,
        },
        select: { id: true, name: true, restaurantId: true, organizationId: true },
      })
      if (existingRestCat) {
        targetCat = existingRestCat
      } else {
        targetCat = await prisma.menuCategory.create({
          data: {
            name: targetCat.name,
            restaurantId: targetRestaurant.id,
            organizationId: targetRestaurant.organizationId,
          },
          select: { id: true, name: true, restaurantId: true, organizationId: true },
        })
      }
    }

    if (!targetCat) {
      // Find default active category
      targetCat = await prisma.menuCategory.findFirst({
        where: {
          deletedAt: null,
          ...(targetRestaurant ? { restaurantId: targetRestaurant.id } : {}),
        },
        select: { id: true, name: true, restaurantId: true, organizationId: true },
      })
    }

    if (!targetCat) {
      // Create a default category under targetRestaurant or the first active restaurant
      const fallbackRest = targetRestaurant || (await prisma.restaurant.findFirst({
        select: { id: true, organizationId: true, name: true },
      }))
      if (fallbackRest) {
        targetCat = await prisma.menuCategory.create({
          data: {
            name: String(category || 'Main Course').trim(),
            restaurantId: fallbackRest.id,
            organizationId: fallbackRest.organizationId,
          },
          select: { id: true, name: true, restaurantId: true, organizationId: true },
        })
      }
    }

    if (!targetCat) {
      return NextResponse.json(
        { success: false, message: 'Could not resolve or create category for dish' },
        { status: 400 }
      )
    }

    const finalImageUrl = (imageUrl || image) ? String(imageUrl || image).trim() : null

    const normalizedRecipe = normalizeRecipeIngredients(recipe)
    if (normalizedRecipe.length === 0) {
      return NextResponse.json(
        {
          success: false,
          message: 'At least one raw material / inventory ingredient with a valid quantity is required.',
        },
        { status: 400 }
      )
    }

    const requestedAvailable = isAvailable !== undefined ? Boolean(isAvailable) : true
    const stockEval = await evaluateSingleMenuItemStock({
      organizationId: targetCat.organizationId,
      dishName: name.trim(),
      currentIsAvailable: requestedAvailable,
      metadata: {},
      recipe: normalizedRecipe,
    })

    const newItem = await prisma.menuItem.create({
      data: {
        name: name.trim(),
        categoryId: targetCat.id,
        restaurantId: targetCat.restaurantId,
        organizationId: targetCat.organizationId,
        basePrice: Number(itemPrice),
        costPrice: costPrice !== undefined && costPrice !== null ? Number(costPrice) : null,
        description: description ? String(description).trim() : null,
        isVegetarian: isVegetarian !== undefined ? Boolean(isVegetarian) : Boolean(isVeg),
        isVegan: Boolean(isVegan),
        isSpicy: Boolean(isSpicy),
        spiceLevel: spiceLevel ? Number(spiceLevel) : 0,
        preparationTimeMinutes: prepTime || preparationTimeMinutes ? Number(prepTime || preparationTimeMinutes) : 15,
        imageUrl: finalImageUrl,
        isAvailable: stockEval.isAvailable,
        metadata: stockEval.metadata,
      },
      include: {
        category: true,
      },
    })

    const formattedItem: CachedMenuItem = {
      id: newItem.id,
      name: newItem.name,
      description: newItem.description || '',
      categoryId: newItem.categoryId,
      restaurantId: newItem.restaurantId,
      category: newItem.category?.name || 'Uncategorized',
      price: Number(newItem.basePrice),
      costPrice: newItem.costPrice ? Number(newItem.costPrice) : undefined,
      image: newItem.imageUrl || '',
      isVeg: newItem.isVegetarian,
      isVegan: newItem.isVegan,
      isSpicy: newItem.isSpicy,
      spiceLevel: newItem.spiceLevel || 0,
      isAvailable: newItem.isAvailable,
      prepTime: newItem.preparationTimeMinutes || 15,
      rating: 4.8,
      tags: newItem.isSpicy ? ['spicy'] : [],
      recipe: normalizedRecipe,
      variants: [],
    }

    // Immediately cache newly added item so next GET call is 0ms HIT
    addCachedMenuItem(formattedItem)

    return NextResponse.json({
      success: true,
      message: 'Menu item created successfully',
      data: {
        ...formattedItem,
        missingIngredients: stockEval.missingIngredients,
        maxServings: stockEval.maxServings,
      },
    })
  } catch (error: any) {
    console.error('Error creating menu item:', error)
    return NextResponse.json(
      { success: false, message: error?.message || 'Failed to create menu item' },
      { status: 500 }
    )
  }
}

async function resolveTargetRestaurantForAdmin(params: {
  restaurantId?: string | null
  restaurantName?: string | null
  isSuperAdmin: boolean
  organizationId?: string | null
}): Promise<{
  restaurant: { id: string; organizationId: string; name: string } | null
  error?: { message: string; status: number }
}> {
  const cleanId = params.restaurantId?.trim() || ''
  const cleanName = params.restaurantName?.trim() || ''

  if (cleanId && cleanId !== '__new__') {
    const found = await prisma.restaurant.findFirst({
      where: { id: cleanId, deletedAt: null },
      select: { id: true, organizationId: true, name: true },
    })
    if (!found) {
      return { restaurant: null, error: { message: 'Selected restaurant not found', status: 404 } }
    }
    if (!params.isSuperAdmin && params.organizationId && found.organizationId !== params.organizationId) {
      return {
        restaurant: null,
        error: { message: 'Forbidden: You can only manage menus for your own restaurant organization', status: 403 },
      }
    }
    return { restaurant: found }
  }

  if (cleanName && params.isSuperAdmin) {
    const byName = await prisma.restaurant.findFirst({
      where: { name: { equals: cleanName, mode: 'insensitive' }, deletedAt: null },
      select: { id: true, organizationId: true, name: true },
    })
    if (byName) return { restaurant: byName }
  }

  // Fallback: Admin's own organization restaurant (or first active restaurant for Super Admin)
  const fallback = await prisma.restaurant.findFirst({
    where: {
      deletedAt: null,
      ...(!params.isSuperAdmin && params.organizationId ? { organizationId: params.organizationId } : {}),
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true, organizationId: true, name: true },
  })

  return { restaurant: fallback }
}

/**
 * PUT /api/menu/items
 * Menu Scan & Parse endpoint (Images, Camera captures, PDF, Word .docx, CSV, TXT, or raw text).
 * Persists a draft in `AiGeneratedMenu` for review before committing to catalog.
 */
export async function PUT(request: NextRequest) {
  try {
    const { auth, errorResponse } = await authenticateAdmin(request)
    if (!auth) {
      return NextResponse.json(
        { success: false, message: errorResponse?.message || 'Unauthorized' },
        { status: errorResponse?.status || 401 }
      )
    }

    const contentType = request.headers.get('content-type') || ''
    const sources: UploadedMenuSource[] = []
    let rawText = ''
    let requestedRestaurantId: string | null = null
    let requestedRestaurantName: string | null = null

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData()
      requestedRestaurantId = (formData.get('restaurantId') as string | null) || null
      requestedRestaurantName = (formData.get('restaurantName') as string | null) || null
      rawText = String(formData.get('rawText') || '')

      const fileEntries = [
        ...formData.getAll('files'),
        ...formData.getAll('file'),
      ]

      if (fileEntries.length > 10) {
        return NextResponse.json(
          { success: false, message: 'Maximum 10 files can be scanned in a single batch.' },
          { status: 400 }
        )
      }

      const MAX_BYTES = 15 * 1024 * 1024 // 15MB per file
      for (const entry of fileEntries) {
        if (!entry || typeof entry === 'string') continue
        if (entry.size > MAX_BYTES) {
          return NextResponse.json(
            { success: false, message: `File "${entry.name}" exceeds 15MB size limit.` },
            { status: 400 }
          )
        }
        const buf = Buffer.from(await entry.arrayBuffer())
        sources.push({
          name: entry.name || 'menu-upload',
          mimeType: entry.type || '',
          buffer: buf,
        })
      }
    } else {
      const body = await request.json().catch(() => null)
      if (!body) {
        return NextResponse.json(
          { success: false, message: 'Expected multipart/form-data or application/json' },
          { status: 400 }
        )
      }
      requestedRestaurantId = body.restaurantId || null
      requestedRestaurantName = body.restaurantName || null
      rawText = String(body.rawText || '')

      if (Array.isArray(body.images)) {
        for (let idx = 0; idx < Math.min(body.images.length, 10); idx++) {
          const item = body.images[idx]
          const dataUrl = typeof item === 'string' ? item : item?.dataUrl
          if (!dataUrl || typeof dataUrl !== 'string') continue
          const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/)
          if (!match) continue
          sources.push({
            name: (typeof item === 'object' && item?.name) || `camera_page_${idx + 1}.jpg`,
            mimeType: match[1],
            buffer: Buffer.from(match[2], 'base64'),
          })
        }
      }
    }

    if (sources.length === 0 && !rawText.trim()) {
      return NextResponse.json(
        { success: false, message: 'Please upload a menu photo/PDF/Word doc or paste menu text.' },
        { status: 400 }
      )
    }

    const resolved = await resolveTargetRestaurantForAdmin({
      restaurantId: requestedRestaurantId,
      restaurantName: requestedRestaurantName,
      isSuperAdmin: auth.isSuperAdmin,
      organizationId: auth.organizationId,
    })

    if (resolved.error) {
      return NextResponse.json(
        { success: false, message: resolved.error.message },
        { status: resolved.error.status }
      )
    }

    const parsed = await parseMenuSources({ files: sources, rawText })

    if (parsed.items.length === 0 && parsed.needsAiKey) {
      return NextResponse.json(
        {
          success: false,
          code: 'AI_VISION_KEY_REQUIRED',
          message: parsed.warnings[0] || 'Vision AI key required for image/scanned PDF OCR.',
          data: parsed,
        },
        { status: 422 }
      )
    }

    let draftId: string | null = null
    if (resolved.restaurant && parsed.items.length > 0) {
      const draft = await prisma.aiGeneratedMenu.create({
        data: {
          restaurantId: resolved.restaurant.id,
          organizationId: resolved.restaurant.organizationId,
          createdById: auth.userId,
          menuName: `Scanned Menu (${new Date().toLocaleDateString('en-IN')})`,
          totalCategories: parsed.categories.length,
          totalItems: parsed.items.length,
          menuData: {
            categories: parsed.categories,
            items: parsed.items,
            parserEngine: parsed.parserEngine,
          } as any,
          isApplied: false,
        },
        select: { id: true },
      })
      draftId = draft.id
    }

    return NextResponse.json({
      success: true,
      message:
        parsed.items.length > 0
          ? `Extracted ${parsed.items.length} items across ${parsed.categories.length} categories.`
          : 'No menu items could be extracted automatically.',
      data: {
        draftId,
        restaurantId: resolved.restaurant?.id || null,
        restaurantName: resolved.restaurant?.name || null,
        ...parsed,
      },
    })
  } catch (error: any) {
    console.error('Error scanning menu:', error)
    return NextResponse.json(
      { success: false, message: error?.message || 'Failed to scan and parse menu' },
      { status: 500 }
    )
  }
}

/**
 * PATCH /api/menu/items
 * Transactional Bulk Import of reviewed scanned menu items into MenuCategory, MenuItem & MenuItemVariant.
 */
export async function PATCH(request: NextRequest) {
  try {
    const { auth, errorResponse } = await authenticateAdmin(request)
    if (!auth) {
      return NextResponse.json(
        { success: false, message: errorResponse?.message || 'Unauthorized' },
        { status: errorResponse?.status || 401 }
      )
    }

    const body = await request.json().catch(() => null)
    if (!body || !Array.isArray(body.items) || body.items.length === 0) {
      return NextResponse.json(
        { success: false, message: 'At least one menu item is required to import.' },
        { status: 400 }
      )
    }

    if (body.items.length > 500) {
      return NextResponse.json(
        { success: false, message: 'Maximum 500 items can be imported per batch.' },
        { status: 400 }
      )
    }

    const resolved = await resolveTargetRestaurantForAdmin({
      restaurantId: body.restaurantId,
      restaurantName: body.restaurantName,
      isSuperAdmin: auth.isSuperAdmin,
      organizationId: auth.organizationId,
    })

    if (resolved.error) {
      return NextResponse.json(
        { success: false, message: resolved.error.message },
        { status: resolved.error.status }
      )
    }

    const targetRestaurant = resolved.restaurant
    if (!targetRestaurant) {
      return NextResponse.json(
        { success: false, message: 'No active restaurant found for import.' },
        { status: 400 }
      )
    }

    const duplicateMode: 'skip' | 'update' = body.duplicateMode === 'update' ? 'update' : 'skip'
    const draftId = typeof body.draftId === 'string' && body.draftId.trim() ? body.draftId.trim() : null

    // Sanitize incoming rows before opening transaction
    const cleanRows: ParsedMenuItem[] = []
    for (const raw of body.items) {
      const name = String(raw?.name || '').trim()
      const price = Number(raw?.price)
      if (!name || !Number.isFinite(price) || price <= 0) continue

      const variants = Array.isArray(raw?.variants)
        ? raw.variants
            .map((v: any) => ({
              name: String(v?.name || '').trim(),
              price: Number(v?.price),
            }))
            .filter((v: { name: string; price: number }) => v.name && Number.isFinite(v.price) && v.price >= 0)
        : []

      cleanRows.push({
        name: name.slice(0, 250),
        category: String(raw?.category || 'Main Course').trim().slice(0, 95) || 'Main Course',
        price,
        description: String(raw?.description || '').trim(),
        isVeg: raw?.isVeg !== undefined ? Boolean(raw.isVeg) : true,
        isSpicy: Boolean(raw?.isSpicy),
        prepTime:
          Number.isFinite(Number(raw?.prepTime)) && Number(raw.prepTime) > 0
            ? Math.round(Number(raw.prepTime))
            : 15,
        variants: variants.length > 0 ? variants : undefined,
      })
    }

    if (cleanRows.length === 0) {
      return NextResponse.json(
        { success: false, message: 'No valid menu items with name and positive price found.' },
        { status: 400 }
      )
    }

    const result = await prisma.$transaction(
      async (tx) => {
        const [existingCats, existingItems] = await Promise.all([
          tx.menuCategory.findMany({
            where: { restaurantId: targetRestaurant.id, deletedAt: null },
            select: { id: true, name: true, displayOrder: true },
          }),
          tx.menuItem.findMany({
            where: { restaurantId: targetRestaurant.id, deletedAt: null },
            select: { id: true, name: true, categoryId: true, displayOrder: true },
          }),
        ])

        const catMap = new Map<string, string>()
        let maxCatOrder = 0
        for (const c of existingCats) {
          catMap.set(c.name.trim().toLowerCase(), c.id)
          if (c.displayOrder > maxCatOrder) maxCatOrder = c.displayOrder
        }

        // 1. Create missing categories in one pass
        let categoriesCreatedCount = 0
        const uniqueCategoryNames = Array.from(new Set(cleanRows.map((r) => r.category)))
        for (const catName of uniqueCategoryNames) {
          const key = catName.toLowerCase()
          if (!catMap.has(key)) {
            maxCatOrder++
            const createdCat = await tx.menuCategory.create({
              data: {
                name: catName,
                restaurantId: targetRestaurant.id,
                organizationId: targetRestaurant.organizationId,
                displayOrder: maxCatOrder,
                isActive: true,
                status: 'active',
              },
              select: { id: true },
            })
            catMap.set(key, createdCat.id)
            categoriesCreatedCount++
          }
        }

        // 2. Index existing items for duplicate protection
        const existingItemMap = new Map<string, string>()
        let maxItemOrder = 0
        for (const item of existingItems) {
          existingItemMap.set(item.name.trim().toLowerCase(), item.id)
          if (item.displayOrder > maxItemOrder) maxItemOrder = item.displayOrder
        }

        let createdCount = 0
        let updatedCount = 0
        let skippedCount = 0

        for (const row of cleanRows) {
          const catId = catMap.get(row.category.toLowerCase())!
          const itemKey = row.name.toLowerCase()
          const existingId = existingItemMap.get(itemKey)
          const autoRecipe = getRecipeForDish(row.name, null)

          if (existingId) {
            if (duplicateMode === 'update') {
              await tx.menuItem.update({
                where: { id: existingId },
                data: {
                  categoryId: catId,
                  basePrice: row.price,
                  description: row.description || null,
                  isVegetarian: row.isVeg,
                  isSpicy: row.isSpicy,
                  preparationTimeMinutes: row.prepTime,
                },
              })
              updatedCount++
            } else {
              skippedCount++
            }
            continue
          }

          maxItemOrder++
          const createdItem = await tx.menuItem.create({
            data: {
              name: row.name,
              categoryId: catId,
              restaurantId: targetRestaurant.id,
              organizationId: targetRestaurant.organizationId,
              basePrice: row.price,
              description: row.description || null,
              isVegetarian: row.isVeg,
              isSpicy: row.isSpicy,
              preparationTimeMinutes: row.prepTime,
              isAvailable: true,
              displayOrder: maxItemOrder,
              metadata: (autoRecipe.length > 0 ? { recipe: autoRecipe, importedViaMenuScan: true } : { importedViaMenuScan: true }) as any,
            },
            select: { id: true },
          })

          if (row.variants && row.variants.length > 0) {
            await tx.menuItemVariant.createMany({
              data: row.variants.map((v, vIdx) => ({
                menuItemId: createdItem.id,
                organizationId: targetRestaurant.organizationId,
                name: v.name.slice(0, 95),
                priceModifier: Math.max(0, v.price - row.price),
                isDefault: vIdx === 0,
                displayOrder: vIdx,
              })),
            })
          }

          existingItemMap.set(itemKey, createdItem.id)
          createdCount++
        }

        if (draftId) {
          await tx.aiGeneratedMenu.updateMany({
            where: { id: draftId, restaurantId: targetRestaurant.id },
            data: { isApplied: true, appliedAt: new Date() },
          })
        }

        return {
          createdCount,
          updatedCount,
          skippedCount,
          categoriesCreatedCount,
        }
      },
      { timeout: 30_000 }
    )

    invalidateAllMenuCaches()

    return NextResponse.json({
      success: true,
      message: `Imported ${result.createdCount} dishes (${result.categoriesCreatedCount} new categories${result.skippedCount ? `, ${result.skippedCount} duplicates skipped` : ''}${result.updatedCount ? `, ${result.updatedCount} updated` : ''}).`,
      data: {
        ...result,
        restaurantId: targetRestaurant.id,
        restaurantName: targetRestaurant.name,
      },
    })
  } catch (error: any) {
    console.error('Error bulk-importing menu:', error)
    return NextResponse.json(
      { success: false, message: error?.message || 'Failed to import scanned menu' },
      { status: 500 }
    )
  }
}
