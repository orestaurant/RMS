import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams
    const query = (searchParams.get('q') || '').trim()
    const restaurantId = (searchParams.get('restaurantId') || '').trim()
    const category = (searchParams.get('category') || 'all').trim()
    const dietary = (searchParams.get('dietary') || 'all').trim()
    const mode = (searchParams.get('mode') || 'all').trim() // 'restaurants' | 'all'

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
              },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
      take: mode === 'restaurants' ? 20 : 6,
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
    }

    if (restaurantId) {
      dishWhere.restaurantId = restaurantId
    }

    if (query) {
      dishWhere.OR = [
        { name: { contains: query, mode: 'insensitive' } },
        { description: { contains: query, mode: 'insensitive' } },
        { restaurant: { name: { contains: query, mode: 'insensitive' } } },
      ]
    }

    if (dietary === 'veg') {
      dishWhere.isVegetarian = true
    }

    if (category && category !== 'all' && category !== 'veg') {
      dishWhere.category = {
        name: { equals: category, mode: 'insensitive' },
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
        dishes: dishes.map((d) => ({
          id: d.id,
          name: d.name,
          description: d.description ?? undefined,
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
