import { NextRequest, NextResponse, after } from 'next/server'
import prisma from '@/lib/prisma'
import QRCode from 'qrcode'
import { checkAndTriggerLowStockAlert } from '@/lib/inventory-alerts'
import {
  RAW_MATERIAL_QR_OPTIONS,
  buildRawMaterialQrUrl,
  invalidateInventoryLookupCache,
  syncMenuAvailabilityFromInventory,
} from '@/lib/inventory-deduction'
import { SESSION_COOKIE_NAME, verifyJWT, normalizeRole } from '@/lib/auth'

export const dynamic = 'force-dynamic'

const RAW_MATERIAL_LIST_SELECT = {
  id: true,
  name: true,
  sku: true,
  quantity: true,
  weight: true,
  weightUnit: true,
  location: true,
  minThreshold: true,
  vendorId: true,
  createdAt: true,
  updatedAt: true,
  vendor: {
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      metadata: true,
    },
  },
} as const

async function getRequestRole(request: NextRequest): Promise<string> {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value
  const session = token ? await verifyJWT(token).catch(() => null) : null
  return normalizeRole(session?.role)
}

export async function GET(request: NextRequest) {
  try {
    const exactSku = request.nextUrl.searchParams.get('sku')?.trim()
    if (exactSku) {
      const material = await prisma.rawMaterial.findUnique({
        where: { sku: exactSku },
        select: {
          id: true,
          name: true,
          sku: true,
          quantity: true,
          weight: true,
          weightUnit: true,
          location: true,
          minThreshold: true,
          updatedAt: true,
          vendor: {
            select: {
              name: true,
            },
          },
        },
      })

      if (!material) {
        return NextResponse.json(
          { success: false, message: 'Raw material product not found' },
          { status: 404 }
        )
      }

      const qty = Number(material.quantity)
      const threshold = Number(material.minThreshold)
      return NextResponse.json({
        success: true,
        data: {
          id: material.id,
          name: material.name,
          sku: material.sku,
          quantity: qty,
          weight: Number(material.weight),
          weightUnit: material.weightUnit,
          location: material.location,
          minThreshold: threshold,
          vendorName: material.vendor?.name || 'Unassigned',
          status: qty === 0 ? 'critical' : qty <= threshold ? 'low-stock' : 'in-stock',
          updatedAt: material.updatedAt,
        },
      })
    }

    const role = await getRequestRole(request)
    const search = request.nextUrl.searchParams.get('search')?.toLowerCase().trim() || ''
    const statusFilter = request.nextUrl.searchParams.get('status')?.trim() || 'all'
    const vendorFilter = request.nextUrl.searchParams.get('vendorId')?.trim() || 'all'

    // Pagination params
    const page = Math.max(1, parseInt(request.nextUrl.searchParams.get('page') || '1', 10))
    const limit = Math.max(1, Math.min(100, parseInt(request.nextUrl.searchParams.get('limit') || '10', 10)))
    const skip = (page - 1) * limit

    // Build Prisma `where` clause — push filtering to DB, not JS
    const searchWhere = search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' as const } },
            { sku: { contains: search, mode: 'insensitive' as const } },
            { location: { contains: search, mode: 'insensitive' as const } },
            { vendor: { name: { contains: search, mode: 'insensitive' as const } } },
          ],
        }
      : {}

    const vendorWhere = vendorFilter !== 'all' ? { vendorId: vendorFilter } : {}

    const baseWhere = { ...searchWhere, ...vendorWhere }

    // Run page data + total count in parallel
    const [rawPage, totalUnfiltered] = await Promise.all([
      prisma.rawMaterial.findMany({
        where: baseWhere,
        select: RAW_MATERIAL_LIST_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: limit,
      }),
      prisma.rawMaterial.count({ where: baseWhere }),
    ])

    // Also fetch a lightweight global stats query (no pagination, only counts matter)
    // We need total low/out-of-stock from ALL records for the KPI cards.
    // Use aggregate on the full base (search + vendor) filter — no status filter here.
    const allForStats = await prisma.rawMaterial.findMany({
      where: baseWhere,
      select: { quantity: true, minThreshold: true },
    })

    let lowStockCount = 0
    let outOfStockCount = 0
    let inStockCount = 0
    for (const s of allForStats) {
      const qty = Number(s.quantity)
      const threshold = Number(s.minThreshold)
      if (qty === 0) outOfStockCount++
      else if (qty <= threshold) lowStockCount++
      else inStockCount++
    }

    // Enrich the current page items
    const enriched = rawPage.map((item: any) => {
      const qty = Number(item.quantity)
      const threshold = Number(item.minThreshold)
      const status: 'in-stock' | 'low-stock' | 'critical' =
        qty === 0 ? 'critical' : qty <= threshold ? 'low-stock' : 'in-stock'

      const vendorMeta =
        item.vendor?.metadata && typeof item.vendor.metadata === 'object'
          ? (item.vendor.metadata as Record<string, any>)
          : {}
      const vendorService = typeof vendorMeta.service === 'string' ? vendorMeta.service : ''
      const vendorPhone = item.vendor?.phone || ''

      return {
        ...item,
        status,
        vendorName: item.vendor?.name || 'Unassigned',
        vendorPhone,
        vendorService,
        vendor: item.vendor
          ? {
              id: item.vendor.id,
              name: item.vendor.name,
              email: item.vendor.email,
              phone: vendorPhone,
              service: vendorService,
            }
          : null,
      }
    })

    // Apply status filter in JS (only on page slice — small, fast)
    const filtered =
      statusFilter === 'all'
        ? enriched
        : enriched.filter((item: any) => {
            if (statusFilter === 'critical' || statusFilter === 'out-of-stock') {
              return item.status === 'critical'
            }
            return item.status === statusFilter
          })

    // When a status filter is active the total pages must reflect the filtered total,
    // so we do one more lightweight count only when needed.
    let filteredTotal = totalUnfiltered
    if (statusFilter !== 'all') {
      filteredTotal = allForStats.filter((s) => {
        const qty = Number(s.quantity)
        const threshold = Number(s.minThreshold)
        const st = qty === 0 ? 'critical' : qty <= threshold ? 'low-stock' : 'in-stock'
        if (statusFilter === 'critical' || statusFilter === 'out-of-stock') return st === 'critical'
        return st === statusFilter
      }).length
    }

    const totalPages = Math.max(1, Math.ceil(filteredTotal / limit))

    return NextResponse.json({
      success: true,
      data: filtered,
      meta: {
        total: filteredTotal,
        page,
        limit,
        totalPages,
      },
      stats: {
        total: allForStats.length,
        lowStockCount,
        outOfStockCount,
        inStockCount,
      },
    })
  } catch (error: any) {
    console.error('Error fetching raw materials:', error)
    return NextResponse.json(
      { success: false, message: error?.message || 'Failed to fetch raw materials' },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  try {
    const role = await getRequestRole(request)
    if (role && !['ADMIN', 'SUPER_ADMIN', 'SUPERADMIN', 'INVENTORY_MANAGER', 'CHEF'].includes(role)) {
      return NextResponse.json(
        { success: false, message: 'Forbidden: You are not permitted to add raw materials' },
        { status: 403 }
      )
    }

    const body = await request.json()
    const {
      name,
      quantity,
      weight,
      weightUnit = 'kg',
      location,
      minThreshold,
      vendorId,
      sku: userSku,
    } = body

    // 1. Validation
    if (!name || typeof name !== 'string' || !name.trim()) {
      return NextResponse.json({ success: false, message: 'Raw material name is required' }, { status: 400 })
    }

    if (quantity === undefined || quantity === null || isNaN(Number(quantity))) {
      return NextResponse.json({ success: false, message: 'Valid quantity count is required' }, { status: 400 })
    }

    if (weight === undefined || weight === null || isNaN(Number(weight))) {
      return NextResponse.json({ success: false, message: 'Valid weight number is required' }, { status: 400 })
    }

    if (!location || typeof location !== 'string' || !location.trim()) {
      return NextResponse.json({ success: false, message: 'Warehouse / rack location is required' }, { status: 400 })
    }

    if (minThreshold === undefined || minThreshold === null || isNaN(Number(minThreshold))) {
      return NextResponse.json({ success: false, message: 'Minimum threshold is required' }, { status: 400 })
    }

    if (!vendorId || typeof vendorId !== 'string') {
      return NextResponse.json({ success: false, message: 'Assigned vendor is required' }, { status: 400 })
    }

    // Generate SKU if not provided or format clean
    const sku =
      userSku && typeof userSku === 'string' && userSku.trim()
        ? userSku.trim().toUpperCase()
        : `RM-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`

    // Check SKU uniqueness
    const existingSku = await prisma.rawMaterial.findUnique({
      where: { sku },
    })
    if (existingSku) {
      return NextResponse.json({ success: false, message: `SKU '${sku}' already exists. Please provide a unique SKU.` }, { status: 400 })
    }

    const numQty = Math.max(0, Number(quantity))
    const numWeight = Math.max(0, Number(weight))
    const numMinThreshold = Math.max(0, Number(minThreshold))

    // Compact URL payload keeps QR modules large and scannable on mobile & handheld scanners
    const hostHeader = request.headers.get('x-forwarded-host') || request.headers.get('host')
    const protoHeader = request.headers.get('x-forwarded-proto') || 'http'
    const resolvedOrigin =
      process.env.NEXT_PUBLIC_APP_URL ||
      (hostHeader ? `${protoHeader}://${hostHeader}` : request.nextUrl.origin)
    const qrPayload = buildRawMaterialQrUrl({
      origin: resolvedOrigin,
      sku,
      name: name.trim(),
    })

    const qrCodeData = await QRCode.toDataURL(qrPayload, RAW_MATERIAL_QR_OPTIONS)

    // Create raw material record
    const material = await prisma.rawMaterial.create({
      data: {
        name: name.trim(),
        sku,
        quantity: numQty,
        weight: numWeight,
        weightUnit,
        location: location.trim(),
        minThreshold: numMinThreshold,
        qrCodeData,
        vendorId,
      },
      include: {
        vendor: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            metadata: true,
          },
        },
      },
    })

    const vendorMeta =
      material.vendor?.metadata && typeof material.vendor.metadata === 'object'
        ? (material.vendor.metadata as Record<string, any>)
        : {}
    const vendorService = typeof vendorMeta.service === 'string' ? vendorMeta.service : ''
    const vendorPhone = material.vendor?.phone || ''

    // Automated Low-Inventory Check; defer Menu Availability Sync post-response
    invalidateInventoryLookupCache()
    const alertResult = await checkAndTriggerLowStockAlert({
      ...material,
      vendorName: material.vendor?.name || null,
      vendorPhone: vendorPhone || null,
      vendorService: vendorService || null,
    })
    after(() => {
      syncMenuAvailabilityFromInventory().catch(() => {})
    })

    const { qrCodeData: _omittedQr, ...materialWithoutQr } = material

    return NextResponse.json({
      success: true,
      message: 'Raw material created successfully',
      data: {
        ...materialWithoutQr,
        vendorName: material.vendor?.name || 'Unassigned',
        vendorPhone,
        vendorService,
        vendor: material.vendor
          ? {
              id: material.vendor.id,
              name: material.vendor.name,
              email: material.vendor.email,
              phone: vendorPhone,
              service: vendorService,
            }
          : null,
        status:
          Number(material.quantity) === 0
            ? 'critical'
            : Number(material.quantity) <= Number(material.minThreshold)
            ? 'low-stock'
            : 'in-stock',
      },
      alertResult,
    })
  } catch (error: any) {
    console.error('Error creating raw material:', error)
    return NextResponse.json(
      { success: false, message: error?.message || 'Failed to create raw material' },
      { status: 500 }
    )
  }
}
