import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { authenticateAdmin } from '@/lib/admin-auth'

export const dynamic = 'force-dynamic'
export const revalidate = 0

let restaurantsListCache: { data: any[]; expiresAt: number } | null = null
const RESTAURANTS_CACHE_TTL_MS = 30_000

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function toSlug(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return base || 'restaurant'
}

export async function GET(request: NextRequest) {
  try {
    const id = request.nextUrl.searchParams.get('id')
    const scoped = request.nextUrl.searchParams.get('scoped') === 'true'
    const includeInactive = request.nextUrl.searchParams.get('includeInactive') === 'true'
    let adminOrgFilter: string | null = null
    let isSuperAdminViewer = false

    if (scoped || includeInactive) {
      const { auth } = await authenticateAdmin(request)
      if (auth) {
        isSuperAdminViewer = auth.isSuperAdmin
        if (!auth.isSuperAdmin && auth.organizationId) {
          adminOrgFilter = auth.organizationId
        }
      }
    }
    if (id) {
      // Super Admin directory view: return both active & inactive restaurants with contact/owner details
    if (includeInactive && isSuperAdminViewer) {
      const allRestaurants = await prisma.restaurant.findMany({
        where: { deletedAt: null },
        select: {
          id: true,
          name: true,
          slug: true,
          cuisineType: true,
          address: true,
          phone: true,
          email: true,
          logoUrl: true,
          status: true,
          organizationId: true,
          metadata: true,
          createdAt: true,
          _count: {
            select: {
              menuItems: {
                where: {
                  deletedAt: null,
                  category: { name: { not: 'Inventory' } },
                },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      })

      return NextResponse.json({
        success: true,
        data: allRestaurants.map((r) => {
          const meta = (r.metadata && typeof r.metadata === 'object' ? r.metadata : {}) as Record<string, any>
          return {
            id: r.id,
            name: r.name,
            slug: r.slug,
            cuisineType: r.cuisineType,
            address: r.address,
            phone: r.phone,
            email: r.email,
            logoUrl: r.logoUrl,
            status: r.status,
            organizationId: r.organizationId,
            ownerName: typeof meta.ownerName === 'string' ? meta.ownerName : null,
            ownerEmail: typeof meta.ownerEmail === 'string' ? meta.ownerEmail : null,
            dishCount: r._count.menuItems,
            createdAt: r.createdAt,
          }
        }),
      })
    }

    if (restaurantsListCache && restaurantsListCache.expiresAt > Date.now()) {
        const cachedRest = restaurantsListCache.data.find((r) => r.id === id) || null
        return NextResponse.json(
          {
            success: true,
            data: cachedRest,
          },
          {
            headers: { 'X-Restaurants-Cache': 'HIT' },
          }
        )
      }

      const restaurant = await prisma.restaurant.findFirst({
        where: {
          id,
          deletedAt: null,
          status: 'active',
        },
        select: {
          id: true,
          name: true,
          slug: true,
          cuisineType: true,
          address: true,
          logoUrl: true,
          status: true,
          organizationId: true,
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
      })

      return NextResponse.json({
        success: true,
        data: restaurant
          ? {
              ...restaurant,
              dishCount: restaurant._count.menuItems,
            }
          : null,
      })
    }

    // Super Admin directory view: return both active & inactive restaurants with contact/owner details
    if (includeInactive && isSuperAdminViewer) {
      const allRestaurants = await prisma.restaurant.findMany({
        where: { deletedAt: null },
        select: {
          id: true,
          name: true,
          slug: true,
          cuisineType: true,
          address: true,
          phone: true,
          email: true,
          logoUrl: true,
          status: true,
          organizationId: true,
          metadata: true,
          createdAt: true,
          _count: {
            select: {
              menuItems: {
                where: {
                  deletedAt: null,
                  category: { name: { not: 'Inventory' } },
                },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      })

      return NextResponse.json({
        success: true,
        data: allRestaurants.map((r) => {
          const meta = (r.metadata && typeof r.metadata === 'object' ? r.metadata : {}) as Record<string, any>
          return {
            id: r.id,
            name: r.name,
            slug: r.slug,
            cuisineType: r.cuisineType,
            address: r.address,
            phone: r.phone,
            email: r.email,
            logoUrl: r.logoUrl,
            status: r.status,
            organizationId: r.organizationId,
            ownerName: typeof meta.ownerName === 'string' ? meta.ownerName : null,
            ownerEmail: typeof meta.ownerEmail === 'string' ? meta.ownerEmail : null,
            dishCount: r._count.menuItems,
            createdAt: r.createdAt,
          }
        }),
      })
    }

    if (restaurantsListCache && restaurantsListCache.expiresAt > Date.now()) {
      const cachedData = adminOrgFilter
        ? restaurantsListCache.data.filter((r) => r.organizationId === adminOrgFilter)
        : restaurantsListCache.data
      return NextResponse.json(
        {
          success: true,
          data: cachedData,
        },
        {
          headers: { 'X-Restaurants-Cache': 'HIT' },
        }
      )
    }

    const restaurants = await prisma.restaurant.findMany({
      where: {
        deletedAt: null,
        status: 'active',
      },
      select: {
        id: true,
        name: true,
        slug: true,
        cuisineType: true,
        address: true,
        logoUrl: true,
        status: true,
        organizationId: true,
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
    })

    const formatted = restaurants.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      cuisineType: r.cuisineType,
      address: r.address,
      logoUrl: r.logoUrl,
      status: r.status,
      organizationId: r.organizationId,
      dishCount: r._count.menuItems,
    }))

    restaurantsListCache = {
      data: formatted,
      expiresAt: Date.now() + RESTAURANTS_CACHE_TTL_MS,
    }

    const responseData = adminOrgFilter
      ? formatted.filter((r) => r.organizationId === adminOrgFilter)
      : formatted

    return NextResponse.json({
      success: true,
      data: responseData,
    })
  } catch (error) {
    console.error('Error fetching restaurants:', error)
    return NextResponse.json(
      { success: false, message: 'Failed to fetch restaurants' },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null)
    const rawName = body?.name
    if (!rawName || typeof rawName !== 'string' || !rawName.trim()) {
      return NextResponse.json(
        { success: false, message: 'Restaurant name is required' },
        { status: 400 }
      )
    }

    const name = rawName.trim()
    const existing = await prisma.restaurant.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        deletedAt: null,
      },
    })

    if (existing) {
      return NextResponse.json({
        success: true,
        alreadyExists: true,
        data: existing,
        message: 'Restaurant already exists',
      })
    }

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

    const rawEmail = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
    if (rawEmail && !EMAIL_REGEX.test(rawEmail)) {
      return NextResponse.json(
        { success: false, message: 'Please enter a valid official email address' },
        { status: 400 }
      )
    }

    const rawOwnerEmail = typeof body?.ownerEmail === 'string' ? body.ownerEmail.trim().toLowerCase() : ''
    if (rawOwnerEmail && !EMAIL_REGEX.test(rawOwnerEmail)) {
      return NextResponse.json(
        { success: false, message: 'Please enter a valid owner email address' },
        { status: 400 }
      )
    }

    const rawOwnerName = typeof body?.ownerName === 'string' ? body.ownerName.trim() : ''
    const rawPhone = typeof body?.phone === 'string' ? body.phone.trim() : ''
    const rawLogoUrl = typeof body?.logoUrl === 'string' ? body.logoUrl.trim() : ''
    const normalizedStatus = body?.status === 'inactive' ? 'inactive' : 'active'

    const baseSlug = toSlug(name)
    const slugConflict = await prisma.restaurant.findFirst({
      where: { organizationId: org.id, slug: baseSlug },
      select: { id: true },
    })
    const uniqueSlug = slugConflict
      ? `${baseSlug}-${Date.now().toString(36).slice(-4)}`
      : baseSlug

    const metadata: Record<string, string> = {}
    if (rawOwnerName) metadata.ownerName = rawOwnerName
    if (rawOwnerEmail) metadata.ownerEmail = rawOwnerEmail

    const created = await prisma.restaurant.create({
      data: {
        organizationId: org.id,
        name,
        slug: uniqueSlug,
        cuisineType: body?.cuisineType ? String(body.cuisineType).trim() : null,
        logoUrl: rawLogoUrl || null,
        phone: rawPhone || null,
        email: rawEmail || null,
        address: body?.address ? String(body.address).trim() : null,
        status: normalizedStatus,
        metadata,
      },
    })

    restaurantsListCache = null

    return NextResponse.json({
      success: true,
      data: created,
      message: 'Restaurant created successfully',
    })
  } catch (error: any) {
    console.error('Error creating restaurant:', error)
    return NextResponse.json(
      { success: false, message: error?.message || 'Failed to create restaurant' },
      { status: 500 }
    )
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const { auth, errorResponse } = await authenticateAdmin(request)
    if (!auth || !auth.isSuperAdmin) {
      return NextResponse.json(
        { success: false, message: errorResponse?.message || 'Forbidden: Super Admin access required' },
        { status: auth ? 403 : errorResponse?.status || 401 }
      )
    }

    const body = await request.json().catch(() => null)
    const id = typeof body?.id === 'string' ? body.id.trim() : ''
    if (!id) {
      return NextResponse.json({ success: false, message: 'Restaurant id is required' }, { status: 400 })
    }

    const status = body?.status === 'inactive' ? 'inactive' : body?.status === 'active' ? 'active' : null
    if (!status) {
      return NextResponse.json({ success: false, message: 'Valid status (active/inactive) is required' }, { status: 400 })
    }

    const updated = await prisma.restaurant.update({
      where: { id },
      data: { status },
      select: {
        id: true,
        name: true,
        status: true,
      },
    })

    restaurantsListCache = null

    return NextResponse.json({
      success: true,
      data: updated,
      message: `Restaurant status updated to ${status}`,
    })
  } catch (error: any) {
    console.error('Error updating restaurant:', error)
    return NextResponse.json(
      { success: false, message: error?.message || 'Failed to update restaurant' },
      { status: 500 }
    )
  }
}
