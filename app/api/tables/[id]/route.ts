import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { successResponse, errorResponse } from '@/api/utils/responses'
import { ValidationError } from '@/api/utils/errors'
import { invalidatePOSTablesCache } from '@/lib/pos-cache'
import { getCustomerSession } from '@/lib/customer-auth'
import { buildTableNumberVariants } from '@/lib/utils'

const isUuid = (val: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim())

function buildTableWhere(idOrNumber: string, restaurantId?: string | null) {
  const clean = idOrNumber.trim()
  if (isUuid(clean)) {
    return {
      id: clean,
      deletedAt: null,
    }
  }
  const variants = buildTableNumberVariants(clean)
  return {
    OR: variants.map((v) => ({ tableNumber: { equals: v, mode: 'insensitive' as const } })),
    ...(restaurantId ? { restaurantId } : {}),
    deletedAt: null,
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    if (!id) throw new ValidationError('Table ID is required')

    const restaurantId = request.nextUrl.searchParams.get('restaurantId')
    const partyCode = request.nextUrl.searchParams.get('party')

    let candidates = await prisma.restaurantTable.findMany({
      where: buildTableWhere(id, restaurantId),
      select: {
        id: true,
        restaurantId: true,
        tableNumber: true,
        status: true,
        capacity: true,
        metadata: true,
      },
      take: 10,
    })

    // Fallback: if table is a shared floor table belonging to another restaurantId in DB,
    // allow matching by exact partyCode so QR-scanning guests always resolve their party table.
    if (candidates.length === 0 && partyCode && restaurantId && !isUuid(id)) {
      candidates = await prisma.restaurantTable.findMany({
        where: buildTableWhere(id, null),
        select: {
          id: true,
          restaurantId: true,
          tableNumber: true,
          status: true,
          capacity: true,
          metadata: true,
        },
        take: 10,
      })
    }

    const table =
      (partyCode
        ? candidates.find((c) => {
            const m = (c.metadata as Record<string, any>) || {}
            return m.partyGroup?.code === partyCode
          })
        : null) || candidates[0]

    if (!table) {
      return NextResponse.json(errorResponse('Table not found', 'NOT_FOUND'), { status: 404 })
    }

    const meta = (table.metadata as Record<string, any>) || {}
    const partyGroup = meta.partyGroup || null
    return NextResponse.json(
      successResponse({
        id: table.id,
        restaurantId: partyGroup?.restaurantId || table.restaurantId,
        tableNumber: table.tableNumber,
        status: table.status,
        capacity: table.capacity,
        partyGroup,
      })
    )
  } catch (error: any) {
    if (error instanceof ValidationError) {
      return NextResponse.json(errorResponse(error.message, error.code), { status: 400 })
    }
    return NextResponse.json(errorResponse(error.message || 'Failed to fetch table', 'TABLE_GET_ERROR'), { status: 500 })
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    if (!id) throw new ValidationError('Table ID is required')

    const body = await request.json().catch(() => ({}))
    const { action } = body
    const restaurantId =
      request.nextUrl.searchParams.get('restaurantId') ||
      (typeof body.restaurantId === 'string' ? body.restaurantId : null)

    let table = await prisma.restaurantTable.findFirst({
      where: buildTableWhere(id, restaurantId),
      select: { id: true, restaurantId: true, tableNumber: true, metadata: true },
    })

    // Auto-provision table on party creation when the restaurant has no configured tables yet
    // (mirrors POST /api/orders behavior for restaurants without pre-seeded tables)
    if (!table && action === 'create' && !isUuid(id)) {
      const cleanTableNumber = id.trim()
      if (cleanTableNumber && cleanTableNumber.toLowerCase() !== 'takeaway') {
        const targetRestaurant = restaurantId
          ? await prisma.restaurant.findFirst({
              where: { id: restaurantId, deletedAt: null },
              select: { id: true, organizationId: true },
            })
          : await prisma.restaurant.findFirst({
              where: { deletedAt: null, status: 'active' },
              select: { id: true, organizationId: true },
            })

        if (targetRestaurant) {
          const configuredTableCount = await prisma.restaurantTable.count({
            where: { restaurantId: targetRestaurant.id, deletedAt: null },
          })

          if (configuredTableCount === 0) {
            let branch = await prisma.branch.findFirst({
              where: { restaurantId: targetRestaurant.id, deletedAt: null },
              orderBy: { isPrimary: 'desc' },
              select: { id: true, organizationId: true },
            })

            if (!branch) {
              branch = await prisma.branch.create({
                data: {
                  restaurantId: targetRestaurant.id,
                  organizationId: targetRestaurant.organizationId,
                  name: 'Main Branch',
                  address: 'Main Dining Hall',
                  isPrimary: true,
                },
                select: { id: true, organizationId: true },
              })
            }

            const variants = buildTableNumberVariants(cleanTableNumber)
            const softDeleted = await prisma.restaurantTable.findFirst({
              where: {
                branchId: branch.id,
                OR: variants.map((v) => ({
                  tableNumber: { equals: v, mode: 'insensitive' as const },
                })),
              },
              select: { id: true, restaurantId: true, tableNumber: true, metadata: true },
            })

            if (softDeleted) {
              table = await prisma.restaurantTable.update({
                where: { id: softDeleted.id },
                data: {
                  deletedAt: null,
                  status: 'available',
                  metadata: {},
                },
                select: { id: true, restaurantId: true, tableNumber: true, metadata: true },
              })
            } else {
              table = await prisma.restaurantTable.create({
                data: {
                  branchId: branch.id,
                  restaurantId: targetRestaurant.id,
                  organizationId: targetRestaurant.organizationId,
                  tableNumber: cleanTableNumber,
                  capacity: 4,
                  section: 'dining',
                  status: 'available',
                },
                select: { id: true, restaurantId: true, tableNumber: true, metadata: true },
              })
            }
          }
        }
      }
    }

    if (!table) {
      return NextResponse.json(errorResponse('Table not found', 'NOT_FOUND'), { status: 404 })
    }

    const session = await getCustomerSession(request).catch(() => null)
    const prevMeta = (table.metadata as Record<string, any>) || {}
    const existingGroup = prevMeta.partyGroup || null
    let nextGroup = existingGroup

    if (action === 'create') {
      const hostName = String(body.hostName || 'Party Host').trim().slice(0, 80)
      const hostPhone = String(body.hostPhone || '').trim().slice(0, 20)
      const perPersonLimit = Math.max(0, Number(body.perPersonLimit) || 0)
      const expectedGuestCount = Math.max(1, Math.min(500, Math.floor(Number(body.expectedGuestCount) || 1)))
      const limitType = body.limitType === 'hard' ? 'hard' : 'soft'
      const billingMode =
        body.billingMode === 'self_pay' || body.billingMode === 'host_all' ? body.billingMode : 'host_limit'
      const code = String(body.code || Math.floor(1000 + Math.random() * 9000))
      const hostMemberId = String(body.hostMemberId || `host-${Date.now()}`)
      const hostCustomerId = body.hostCustomerId
        ? String(body.hostCustomerId)
        : session?.customerId || null

      const effectiveRestaurantId =
        (restaurantId && restaurantId.trim()) || table.restaurantId

      nextGroup = {
        id: `pg-${Date.now()}`,
        code,
        restaurantId: effectiveRestaurantId,
        tableId: table.id,
        tableNumber: table.tableNumber,
        hostMemberId,
        hostCustomerId,
        hostName,
        hostPhone,
        perPersonLimit,
        expectedGuestCount,
        limitType,
        billingMode,
        createdAt: new Date().toISOString(),
        members: [
          {
            id: hostMemberId,
            customerId: hostCustomerId,
            name: hostName,
            phone: hostPhone,
            isHost: true,
            joinedAt: new Date().toISOString(),
          },
        ],
      }
    } else if (action === 'join') {
      if (!existingGroup) {
        return NextResponse.json(errorResponse('No active party group on this table', 'NO_PARTY_GROUP'), { status: 404 })
      }
      const memberName = String(body.memberName || 'Guest').trim().slice(0, 80)
      const memberPhone = String(body.memberPhone || '').trim().slice(0, 20)
      const memberId = String(body.memberId || `guest-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`)
      const memberCustomerId = body.customerId
        ? String(body.customerId)
        : session?.customerId || null

      const members = Array.isArray(existingGroup.members) ? [...existingGroup.members] : []
      const existingIdx = members.findIndex(
        (m: any) =>
          m.id === memberId ||
          (memberCustomerId && m.customerId && m.customerId === memberCustomerId) ||
          (memberPhone && m.phone && m.phone === memberPhone) ||
          m.name.toLowerCase() === memberName.toLowerCase()
      )
      if (existingIdx >= 0) {
        members[existingIdx] = {
          ...members[existingIdx],
          name: memberName,
          phone: memberPhone || members[existingIdx].phone,
          customerId: memberCustomerId || members[existingIdx].customerId || null,
        }
      } else {
        members.push({
          id: memberId,
          customerId: memberCustomerId,
          name: memberName,
          phone: memberPhone,
          isHost: false,
          joinedAt: new Date().toISOString(),
        })
      }
      nextGroup = { ...existingGroup, members }
    } else if (action === 'update_mode') {
      if (!existingGroup) {
        return NextResponse.json(errorResponse('No active party group on this table', 'NO_PARTY_GROUP'), { status: 404 })
      }
      nextGroup = {
        ...existingGroup,
        ...(body.billingMode ? { billingMode: body.billingMode } : {}),
        ...(body.perPersonLimit !== undefined ? { perPersonLimit: Math.max(0, Number(body.perPersonLimit) || 0) } : {}),
        ...(body.expectedGuestCount !== undefined
          ? { expectedGuestCount: Math.max(1, Math.min(500, Math.floor(Number(body.expectedGuestCount) || 1))) }
          : {}),
        ...(body.limitType ? { limitType: body.limitType === 'hard' ? 'hard' : 'soft' } : {}),
      }
    } else if (action === 'leave') {
      if (!existingGroup) {
        return NextResponse.json(errorResponse('No active party group on this table', 'NO_PARTY_GROUP'), { status: 404 })
      }
      const memberId = String(body.memberId || '')
      const members = Array.isArray(existingGroup.members)
        ? existingGroup.members.filter((m: any) => m.id !== memberId)
        : []
      nextGroup = { ...existingGroup, members }
    } else if (action === 'end') {
      nextGroup = null
    } else {
      return NextResponse.json(errorResponse('Invalid party group action', 'INVALID_ACTION'), { status: 400 })
    }

    await prisma.restaurantTable.update({
      where: { id: table.id },
      data: {
        metadata: {
          ...prevMeta,
          partyGroup: nextGroup,
        },
      },
    })

    // Sync to any active open bill for this table if present
    const openBill = await prisma.bill.findFirst({
      where: {
        tableId: table.id,
        status: { notIn: ['PAID', 'CANCELLED'] },
        deletedAt: null,
      },
      select: { id: true, metadata: true },
      orderBy: { createdAt: 'desc' },
    })
    if (openBill) {
      const billMeta = (openBill.metadata as Record<string, any>) || {}
      await prisma.bill.update({
        where: { id: openBill.id },
        data: {
          metadata: {
            ...billMeta,
            partyGroup: nextGroup,
            ...(nextGroup
              ? { partyThrower: { name: nextGroup.hostName, phone: nextGroup.hostPhone || undefined } }
              : { partyThrower: null }),
          },
        },
      })
    }

    invalidatePOSTablesCache()

    return NextResponse.json(
      successResponse({
        tableId: table.id,
        tableNumber: table.tableNumber,
        partyGroup: nextGroup,
      })
    )
  } catch (error: any) {
    if (error instanceof ValidationError) {
      return NextResponse.json(errorResponse(error.message, error.code), { status: 400 })
    }
    return NextResponse.json(errorResponse(error.message || 'Failed to update table party group', 'TABLE_PATCH_ERROR'), { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    if (!id) {
      throw new ValidationError('Table ID is required')
    }

    const table = await prisma.restaurantTable.findUnique({
      where: { id },
    })

    if (!table) {
      return NextResponse.json(errorResponse('Table not found', 'NOT_FOUND'), { status: 404 })
    }

    try {
      await prisma.restaurantTable.delete({
        where: { id },
      })
      return NextResponse.json(successResponse(null, `Table ${table.tableNumber} deleted successfully`))
    } catch (dbErr: any) {
      await prisma.restaurantTable.update({
        where: { id },
        data: {
          deletedAt: new Date(),
        },
      })
      return NextResponse.json(successResponse(null, `Table ${table.tableNumber} deleted successfully`))
    }
  } catch (error: any) {
    console.error('Error deleting table [id]:', error)
    if (error instanceof ValidationError) {
      return NextResponse.json(errorResponse(error.message, error.code), { status: 400 })
    }
    return NextResponse.json(errorResponse(error.message, 'TABLE_DELETE_ERROR'), { status: 500 })
  }
}

