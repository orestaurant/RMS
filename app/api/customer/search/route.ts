import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'

export const dynamic = 'force-dynamic'
export const revalidate = 0

interface ExploreRestaurantDto {
  id: string
  name: string
  slug: string
  cuisineType: string | null
  address: string | null
  description: string | null
  logoUrl: string | null
  bannerUrl: string | null
  status: string
  dishCount: number
}

interface ExploreDishDto {
  id: string
  name: string
  description?: string
  categoryId?: string
  category: string
  price: number
  image?: string
  isVeg?: boolean
  isVegan?: boolean
  isSpicy?: boolean
  spiceLevel?: number
  isAvailable: boolean
  prepTime?: number
  allergens?: string
  orderCount: number
  restaurantId: string
  restaurantName?: string
  restaurantSlug?: string
}

const INVENTORY_EXCLUDE_FILTER = {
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
}

function isNonInventoryDish(categoryName?: string | null, description?: string | null): boolean {
  if ((categoryName || '').toLowerCase().trim() === 'inventory') return false
  if (description && /^sku:\s*[^\s|]+\s*\|/i.test(description)) return false
  return true
}

function cleanDishDescription(description?: string | null): string | undefined {
  if (!description) return undefined
  if (/sku:/i.test(description) || /in stock:/i.test(description)) {
    const cleaned = description
      .replace(/sku:\s*[^\s|]+\s*\|?\s*/gi, '')
      .replace(/in\s*stock:\s*[^|]+\s*\|?\s*/gi, '')
      .trim()
    return cleaned || undefined
  }
  return description
}

/**
 * Interleaves each restaurant's top-scoring dishes round-robin so every active
 * restaurant (even newly onboarded ones with 0 orders) gets fair visibility.
 */
function balanceDishesAcrossRestaurants(
  dishes: ExploreDishDto[],
  totalLimit: number,
  perRestaurantCap: number
): ExploreDishDto[] {
  const byRestaurant = new Map<string, ExploreDishDto[]>()
  for (const dish of dishes) {
    const bucket = byRestaurant.get(dish.restaurantId)
    if (bucket) {
      bucket.push(dish)
    } else {
      byRestaurant.set(dish.restaurantId, [dish])
    }
  }

  const queues = Array.from(byRestaurant.values())
  const result: ExploreDishDto[] = []
  let round = 0

  while (result.length < totalLimit && round < perRestaurantCap) {
    let addedInRound = false
    for (const queue of queues) {
      if (round < queue.length) {
        result.push(queue[round])
        addedInRound = true
        if (result.length >= totalLimit) break
      }
    }
    if (!addedInRound) break
    round += 1
  }

  return result
}

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams
    const query = (searchParams.get('q') || '').trim()
    const restaurantId = (searchParams.get('restaurantId') || '').trim()
    const dishId = (searchParams.get('dishId') || '').trim()
    const category = (searchParams.get('category') || 'all').trim()
    const dietary = (searchParams.get('dietary') || 'all').trim()
    const mode = (searchParams.get('mode') || 'all').trim() // 'explore' | 'restaurants' | 'all'
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1)
    const restLimit = Math.min(50, Math.max(1, parseInt(searchParams.get('limit') || '24', 10) || 24))
    const popularLimit = Math.min(36, Math.max(4, parseInt(searchParams.get('popularLimit') || '12', 10) || 12))

    const restaurantWhere: any = {
      status: 'active',
      deletedAt: null,
    }

    if (query) {
      restaurantWhere.OR = [
        { name: { contains: query, mode: 'insensitive' } },
        { cuisineType: { contains: query, mode: 'insensitive' } },
        { address: { contains: query, mode: 'insensitive' } },
      ]
    }

    if (mode === 'explore') {
      const skip = (page - 1) * restLimit

      const dishWhere: any = {
        deletedAt: null,
        isAvailable: true,
        restaurant: {
          status: 'active',
          deletedAt: null,
        },
        ...INVENTORY_EXCLUDE_FILTER,
      }

      if (restaurantId) {
        dishWhere.restaurantId = restaurantId
      }
      if (dietary === 'veg') {
        dishWhere.isVegetarian = true
      } else if (dietary === 'non-veg') {
        dishWhere.isVegetarian = false
      }
      if (category && category !== 'all' && category !== 'veg') {
        dishWhere.category = {
          is: {
            name: { equals: category, mode: 'insensitive' },
          },
        }
      }
      if (query) {
        dishWhere.AND = [
          {
            OR: [
              { name: { contains: query, mode: 'insensitive' } },
              { description: { contains: query, mode: 'insensitive' } },
              { category: { name: { contains: query, mode: 'insensitive' } } },
              { restaurant: { name: { contains: query, mode: 'insensitive' } } },
            ],
          },
        ]
      }

      const [totalRestaurants, restaurants, orderStats] = await Promise.all([
        prisma.restaurant.count({ where: restaurantWhere }),
        prisma.restaurant.findMany({
          where: restaurantWhere,
          select: {
            id: true,
            name: true,
            slug: true,
            cuisineType: true,
            address: true,
            description: true,
            logoUrl: true,
            bannerUrl: true,
            status: true,
            _count: {
              select: {
                menuItems: {
                  where: {
                    deletedAt: null,
                    isAvailable: true,
                    ...INVENTORY_EXCLUDE_FILTER,
                  },
                },
              },
            },
          },
          orderBy: { name: 'asc' },
          skip,
          take: restLimit,
        }),
        prisma.orderItem.groupBy({
          by: ['menuItemId'],
          where: {
            deletedAt: null,
            order: {
              deletedAt: null,
              status: { notIn: ['cancelled', 'CANCELLED'] as any[] },
            },
          },
          _sum: { quantity: true },
        }),
      ])

      if (!query && !restaurantId && restaurants.length > 0) {
        dishWhere.restaurantId = { in: restaurants.map((r) => r.id) }
      }

      const candidateDishes = await prisma.menuItem.findMany({
        where: dishWhere,
        select: {
          id: true,
          name: true,
          description: true,
          basePrice: true,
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
          restaurantId: true,
          categoryId: true,
          category: {
            select: { id: true, name: true },
          },
          restaurant: {
            select: { id: true, name: true, slug: true },
          },
        },
        orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
        take: Math.max(120, restaurants.length * 15),
      })

      const orderCountMap = new Map<string, number>()
      for (const stat of orderStats) {
        orderCountMap.set(stat.menuItemId, Number(stat._sum.quantity || 0))
      }

      const scoredDishes = candidateDishes
        .filter((d) => isNonInventoryDish(d.category?.name, d.description))
        .map((d) => {
          const orderCount = orderCountMap.get(d.id) || 0
          const meta = (d.metadata && typeof d.metadata === 'object' ? d.metadata : {}) as Record<string, any>
          const isFeatured = Boolean(meta.isFeatured || meta.featured || meta.popular)
          const score = orderCount * 10 + (isFeatured ? 50 : 0) + (d.imageUrl ? 5 : 0)
          const dto: ExploreDishDto = {
            id: d.id,
            name: d.name,
            description: cleanDishDescription(d.description),
            categoryId: d.categoryId ?? undefined,
            category: d.category?.name || 'Menu',
            price: Number(d.basePrice),
            image: d.imageUrl ?? undefined,
            isVeg: d.isVegetarian ?? undefined,
            isVegan: d.isVegan ?? undefined,
            isSpicy: d.isSpicy ?? undefined,
            spiceLevel: d.spiceLevel ?? undefined,
            isAvailable: d.isAvailable,
            prepTime: d.preparationTimeMinutes ?? undefined,
            allergens: d.allergens ?? undefined,
            orderCount,
            restaurantId: d.restaurantId,
            restaurantName: d.restaurant?.name || undefined,
            restaurantSlug: d.restaurant?.slug || undefined,
          }
          return { dto, score, displayOrder: d.displayOrder }
        })
        .sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score
          if (a.displayOrder !== b.displayOrder) return a.displayOrder - b.displayOrder
          return a.dto.name.localeCompare(b.dto.name)
        })
        .map((entry) => entry.dto)

      const perRestCap = restaurants.length > 0 ? Math.max(3, Math.ceil(popularLimit / restaurants.length)) : 4
      const popularDishes = query
        ? scoredDishes.slice(0, Math.max(popularLimit, 20))
        : balanceDishesAcrossRestaurants(scoredDishes, popularLimit, perRestCap)

      let selectedDish: ExploreDishDto | null = null
      if (dishId) {
        const alreadyInPopular = scoredDishes.find((d) => d.id === dishId)
        if (alreadyInPopular) {
          selectedDish = alreadyInPopular
        } else {
          const exactDish = await prisma.menuItem.findFirst({
            where: {
              id: dishId,
              deletedAt: null,
              restaurant: { status: 'active', deletedAt: null },
              ...INVENTORY_EXCLUDE_FILTER,
            },
            select: {
              id: true,
              name: true,
              description: true,
              basePrice: true,
              imageUrl: true,
              isVegetarian: true,
              isVegan: true,
              isSpicy: true,
              spiceLevel: true,
              isAvailable: true,
              preparationTimeMinutes: true,
              allergens: true,
              restaurantId: true,
              categoryId: true,
              category: { select: { id: true, name: true } },
              restaurant: { select: { id: true, name: true, slug: true } },
            },
          })
          if (exactDish && isNonInventoryDish(exactDish.category?.name, exactDish.description)) {
            selectedDish = {
              id: exactDish.id,
              name: exactDish.name,
              description: cleanDishDescription(exactDish.description),
              categoryId: exactDish.categoryId ?? undefined,
              category: exactDish.category?.name || 'Menu',
              price: Number(exactDish.basePrice),
              image: exactDish.imageUrl ?? undefined,
              isVeg: exactDish.isVegetarian ?? undefined,
              isVegan: exactDish.isVegan ?? undefined,
              isSpicy: exactDish.isSpicy ?? undefined,
              spiceLevel: exactDish.spiceLevel ?? undefined,
              isAvailable: exactDish.isAvailable,
              prepTime: exactDish.preparationTimeMinutes ?? undefined,
              allergens: exactDish.allergens ?? undefined,
              orderCount: orderCountMap.get(exactDish.id) || 0,
              restaurantId: exactDish.restaurantId,
              restaurantName: exactDish.restaurant?.name || undefined,
              restaurantSlug: exactDish.restaurant?.slug || undefined,
            }
          }
        }
      }

      const formattedRestaurants: ExploreRestaurantDto[] = restaurants.map((r) => ({
        id: r.id,
        name: r.name,
        slug: r.slug,
        cuisineType: r.cuisineType,
        address: r.address,
        description: r.description,
        logoUrl: r.logoUrl,
        bannerUrl: r.bannerUrl,
        status: r.status,
        dishCount: r._count.menuItems,
      }))

      return NextResponse.json({
        success: true,
        data: {
          restaurants: formattedRestaurants,
          popularDishes,
          dishes: popularDishes,
          selectedDish,
          meta: {
            page,
            limit: restLimit,
            totalRestaurants,
            hasMoreRestaurants: skip + restaurants.length < totalRestaurants,
          },
        },
      })
    }

    const restaurantsPromise = prisma.restaurant.findMany({
      where: restaurantWhere,
      select: {
        id: true,
        name: true,
        slug: true,
        cuisineType: true,
        address: true,
        logoUrl: true,
        status: true,
        _count: {
          select: {
            menuItems: {
              where: {
                deletedAt: null,
                isAvailable: true,
                ...INVENTORY_EXCLUDE_FILTER,
              },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
      take: mode === 'restaurants' ? 24 : 8,
    })

    if (mode === 'restaurants') {
      const restaurants = await restaurantsPromise
      return NextResponse.json({
        success: true,
        data: {
          restaurants: restaurants.map((r) => ({
            id: r.id,
            name: r.name,
            slug: r.slug,
            cuisineType: r.cuisineType,
            address: r.address,
            logoUrl: r.logoUrl,
            status: r.status,
            dishCount: r._count.menuItems,
          })),
          dishes: [],
        },
      })
    }

    const dishWhere: any = {
      deletedAt: null,
      isAvailable: true,
      restaurant: {
        status: 'active',
        deletedAt: null,
      },
      ...INVENTORY_EXCLUDE_FILTER,
    }

    if (restaurantId) {
      dishWhere.restaurantId = restaurantId
    }

    if (query) {
      dishWhere.AND = [
        {
          OR: [
            { name: { contains: query, mode: 'insensitive' } },
            { description: { contains: query, mode: 'insensitive' } },
            { restaurant: { name: { contains: query, mode: 'insensitive' } } },
          ],
        },
      ]
    }

    if (dietary === 'veg') {
      dishWhere.isVegetarian = true
    }

    if (category && category !== 'all' && category !== 'veg') {
      dishWhere.category = {
        is: {
          name: { equals: category, mode: 'insensitive' },
        },
      }
    }

    const dishesPromise = prisma.menuItem.findMany({
      where: dishWhere,
      select: {
        id: true,
        name: true,
        description: true,
        basePrice: true,
        imageUrl: true,
        isVegetarian: true,
        isVegan: true,
        isSpicy: true,
        isAvailable: true,
        preparationTimeMinutes: true,
        restaurantId: true,
        categoryId: true,
        category: {
          select: {
            id: true,
            name: true,
          },
        },
        restaurant: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
      },
      orderBy: { name: 'asc' },
      take: 15,
    })

    const [restaurants, dishes] = await Promise.all([restaurantsPromise, dishesPromise])

    return NextResponse.json({
      success: true,
      data: {
        restaurants: restaurants.map((r) => ({
          id: r.id,
          name: r.name,
          slug: r.slug,
          cuisineType: r.cuisineType,
          address: r.address,
          logoUrl: r.logoUrl,
          status: r.status,
          dishCount: r._count.menuItems,
        })),
        dishes: dishes
          .filter((d) => isNonInventoryDish(d.category?.name, d.description))
          .map((d) => ({
            id: d.id,
            name: d.name,
            description: cleanDishDescription(d.description),
            categoryId: d.categoryId ?? undefined,
            category: d.category?.name || 'Menu',
            price: Number(d.basePrice),
            image: d.imageUrl ?? undefined,
            isVeg: d.isVegetarian ?? undefined,
            isVegan: d.isVegan ?? undefined,
            isSpicy: d.isSpicy ?? undefined,
            isAvailable: d.isAvailable,
            prepTime: d.preparationTimeMinutes ?? undefined,
            restaurantId: d.restaurantId,
            restaurantName: d.restaurant?.name || undefined,
          })),
      },
    })
  } catch (error) {
    console.error('Error in GET /api/customer/search:', error)
    return NextResponse.json(
      { success: false, error: 'Failed to search restaurants and dishes' },
      { status: 500 }
    )
  }
}
