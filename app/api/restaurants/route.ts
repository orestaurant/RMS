import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'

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
    if (id) {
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

    if (restaurantsListCache && restaurantsListCache.expiresAt > Date.now()) {
      return NextResponse.json(
        {
          success: true,
          data: restaurantsListCache.data,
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

    return NextResponse.json({
      success: true,
      data: formatted,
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
