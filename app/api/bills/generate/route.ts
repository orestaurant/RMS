/**
 * POST /api/bills/generate
 * High-Speed Generation & Retrieval of active bill for a table session
 * Accessible by Customer (QR menu), Waiter, and Admin/Manager
 * Optimized for sub-100ms response time with in-memory caching and batching
 */

import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { addNotification } from '@/lib/notifications-store'
import { logCommunication } from '@/lib/communication-ledger'
import { verifyJWT, SESSION_COOKIE_NAME } from '@/lib/auth'
import { normalizePhoneForStorage } from '@/lib/phone'
import { invalidatePOSTablesCache } from '@/lib/pos-cache'

const GENERIC_GUEST_NAMES = new Set(['dine-in guest', 'table guest', 'walk-in guest', 'guest', 'customer', ''])

function pickCustomerName(candidates: Array<string | null | undefined>, fallback = 'Dine-In Guest'): string {
  for (const raw of candidates) {
    const clean = typeof raw === 'string' ? raw.trim() : ''
    if (clean && !GENERIC_GUEST_NAMES.has(clean.toLowerCase())) {
      return clean.slice(0, 100)
    }
  }
  for (const raw of candidates) {
    const clean = typeof raw === 'string' ? raw.trim() : ''
    if (clean) return clean.slice(0, 100)
  }
  return fallback
}

function resolveBillCustomerContact(params: {
  reqPhone?: string | null
  reqName?: string | null
  existingBill?: any
  orders?: any[]
  fallbackName?: string
}): { customerId: string | null; customerName: string; customerPhone: string | null } {
  const { reqPhone, reqName, existingBill, orders = [], fallbackName = 'Dine-In Guest' } = params

  const explicitPhone = normalizePhoneForStorage(reqPhone)
  const orderPhones: Array<string | null | undefined> = []
  const orderNames: Array<string | null | undefined> = []
  let resolvedCustomerId: string | null = existingBill?.customerId || null

  const inspectOrder = (ord: any) => {
    if (!ord) return
    if (!resolvedCustomerId && ord.customerId) resolvedCustomerId = ord.customerId
    const meta = (ord.metadata as Record<string, any>) || {}
    orderPhones.push(ord.customer?.phone, ord.customer?.mobile, meta.customerPhone)
    const custFullName = ord.customer?.name || `${ord.customer?.firstName || ''} ${ord.customer?.lastName || ''}`.trim()
    orderNames.push(custFullName, meta.customerName)
  }

  if (existingBill?.order) inspectOrder(existingBill.order)
  if (Array.isArray(existingBill?.orders)) {
    for (const o of existingBill.orders) inspectOrder(o)
  }
  for (const o of orders) inspectOrder(o)

  const phoneCandidates = [
    explicitPhone,
    existingBill?.customerPhone,
    existingBill?.customer?.phone,
    existingBill?.customer?.mobile,
    ...orderPhones,
  ]

  let resolvedPhone: string | null = null
  for (const candidate of phoneCandidates) {
    const normalized = normalizePhoneForStorage(candidate)
    if (normalized) {
      resolvedPhone = normalized
      break
    }
  }

  const existingCustName =
    existingBill?.customer?.name ||
    `${existingBill?.customer?.firstName || ''} ${existingBill?.customer?.lastName || ''}`.trim()

  const resolvedName = pickCustomerName(
    [reqName, existingBill?.customerName, existingCustName, ...orderNames],
    fallbackName
  )

  return { customerId: resolvedCustomerId, customerName: resolvedName, customerPhone: resolvedPhone }
}

// High-speed in-memory cache for table metadata and restaurant tax rate (< 0.01ms lookup)
interface CachedTableMeta {
  table: {
    id: string
    tableNumber: string
    restaurantId: string
    branchId: string
    organizationId: string
  }
  taxPercentage: number
  cachedAt: number
}
const tableMetaCache = new Map<string, CachedTableMeta>()
const TABLE_CACHE_TTL = 10 * 60 * 1000 // 10 minutes

const isUuid = (val: any): boolean =>
  typeof val === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim())

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}))
    let {
      orderId: reqOrderId,
      billId: reqBillId,
      tableId: reqTableId,
      tableNumber: reqTableNumber,
      branchId: reqBranchId,
      restaurantId: reqRestaurantId,
      source = 'waiter', // 'customer' | 'waiter' | 'admin'
      customerName,
      customerPhone,
      discount = 0,
      waiterId: reqWaiterId,
    } = body

    // Fast Path: If a direct Bill ID was passed (or reqOrderId matches a bill ID)
    const directBillCandidate = reqBillId || (isUuid(reqOrderId) ? reqOrderId : null)
    if (directBillCandidate) {
      try {
        const directBill = await prisma.bill.findUnique({
          where: { id: directBillCandidate.trim() },
          include: {
            items: true,
            table: true,
            customer: {
              select: { id: true, name: true, firstName: true, lastName: true, phone: true, mobile: true },
            },
            order: {
              select: {
                customerId: true,
                metadata: true,
                customer: { select: { id: true, name: true, firstName: true, lastName: true, phone: true, mobile: true } },
              },
            },
            orders: {
              where: { deletedAt: null },
              orderBy: { createdAt: 'desc' },
              take: 5,
              select: {
                customerId: true,
                metadata: true,
                customer: { select: { id: true, name: true, firstName: true, lastName: true, phone: true, mobile: true } },
              },
            },
            waiter: {
              select: { id: true, name: true, firstName: true, lastName: true },
            },
            tip: true,
          },
        })
        if (directBill && directBill.items && directBill.items.length > 0) {
          const contact = resolveBillCustomerContact({
            reqPhone: customerPhone,
            reqName: customerName,
            existingBill: directBill,
          })
          const needsContactUpdate =
            (contact.customerPhone && contact.customerPhone !== directBill.customerPhone) ||
            (contact.customerName && contact.customerName !== directBill.customerName) ||
            (contact.customerId && !directBill.customerId)

          if (needsContactUpdate) {
            await prisma.bill
              .update({
                where: { id: directBill.id },
                data: {
                  customerPhone: contact.customerPhone,
                  customerName: contact.customerName,
                  ...(contact.customerId && !directBill.customerId ? { customerId: contact.customerId } : {}),
                },
              })
              .catch(() => {})
          }

          return NextResponse.json({
            success: true,
            message: 'Active bill retrieved successfully.',
            data: {
              ...directBill,
              customerPhone: contact.customerPhone,
              customerName: contact.customerName,
              customerId: contact.customerId || directBill.customerId,
              subtotal: Number(directBill.subtotal),
              taxAmount: Number(directBill.taxAmount),
              discountAmount: Number(directBill.discountAmount),
              tipAmount: Number(directBill.tipAmount),
              grandTotal: Number(directBill.grandTotal),
              partyThrower: (directBill.metadata as any)?.partyThrower || null,
            },
          })
        }
      } catch (e) {
        // Continue to order or table resolution
      }
    }

    // 0. Handle direct Order Bill Generation if orderId is provided
    let targetOrder: any = null
    if (reqOrderId) {
      const searchKey = String(reqOrderId).trim()
      if (isUuid(searchKey)) {
        try {
          targetOrder = await prisma.order.findUnique({
            where: { id: searchKey },
            include: {
              items: true,
              table: true,
              customer: true,
              servedBy: true,
              createdBy: true,
              bill: {
                include: {
                  items: true,
                  table: true,
                  waiter: true,
                  tip: true,
                },
              },
              tableBill: {
                include: {
                  items: true,
                  table: true,
                  waiter: true,
                  tip: true,
                },
              },
            },
          })
        } catch (e) {
          console.warn('Error querying order by UUID:', e)
        }
      }

      if (!targetOrder) {
        try {
          targetOrder = await prisma.order.findFirst({
            where: { orderNumber: searchKey, deletedAt: null },
            include: {
              items: true,
              table: true,
              customer: true,
              servedBy: true,
              createdBy: true,
              bill: {
                include: {
                  items: true,
                  table: true,
                  waiter: true,
                  tip: true,
                },
              },
              tableBill: {
                include: {
                  items: true,
                  table: true,
                  waiter: true,
                  tip: true,
                },
              },
            },
          })
        } catch (e) {
          console.warn('Error querying order by orderNumber:', e)
        }
      }

      if (targetOrder) {
        // If an active bill already exists with items on this order, return it immediately
        const activeOrderBill =
          (targetOrder.bill && targetOrder.bill.items && targetOrder.bill.items.length > 0 ? targetOrder.bill : null) ||
          (targetOrder.tableBill && targetOrder.tableBill.items && targetOrder.tableBill.items.length > 0 ? targetOrder.tableBill : null)

        if (activeOrderBill) {
          const contact = resolveBillCustomerContact({
            reqPhone: customerPhone,
            reqName: customerName,
            existingBill: activeOrderBill,
            orders: [targetOrder],
          })
          const needsContactUpdate =
            (contact.customerPhone && contact.customerPhone !== activeOrderBill.customerPhone) ||
            (contact.customerName && contact.customerName !== activeOrderBill.customerName) ||
            (contact.customerId && !activeOrderBill.customerId)

          if (needsContactUpdate) {
            await prisma.bill
              .update({
                where: { id: activeOrderBill.id },
                data: {
                  customerPhone: contact.customerPhone,
                  customerName: contact.customerName,
                  ...(contact.customerId && !activeOrderBill.customerId ? { customerId: contact.customerId } : {}),
                },
              })
              .catch(() => {})
          }

          return NextResponse.json({
            success: true,
            message: 'Active bill retrieved successfully.',
            data: {
              ...activeOrderBill,
              customerPhone: contact.customerPhone,
              customerName: contact.customerName,
              customerId: contact.customerId || activeOrderBill.customerId,
              subtotal: Number(activeOrderBill.subtotal),
              taxAmount: Number(activeOrderBill.taxAmount),
              discountAmount: Number(activeOrderBill.discountAmount),
              tipAmount: Number(activeOrderBill.tipAmount),
              grandTotal: Number(activeOrderBill.grandTotal),
              partyThrower: (activeOrderBill.metadata as any)?.partyThrower || null,
            },
          })
        }

        // When a specific order is requested, generate/retrieve the bill specifically for THIS order!
        const resolvedBranchId = targetOrder.branchId
        const resolvedRestaurantId = targetOrder.restaurantId
        const resolvedOrgId = targetOrder.organizationId
        const resolvedTableId = targetOrder.tableId || (reqTableId && isUuid(reqTableId) ? reqTableId : null)

        let taxPercentage = 5.0
        try {
          const settings = await prisma.restaurantSettings.findFirst({
            where: { restaurantId: resolvedRestaurantId },
            select: { taxPercentage: true },
          })
          if (settings?.taxPercentage) {
            taxPercentage = Number(settings.taxPercentage)
          }
        } catch (e) {}

        const billItems = targetOrder.items.map((it: any) => ({
          name: it.itemName,
          quantity: it.quantity,
          price: Number(it.basePrice),
          total: Number(it.itemTotal),
          menuItemId: isUuid(it.menuItemId) ? it.menuItemId : null,
        }))

        const calculatedSubtotal = billItems.reduce((acc: number, curr: any) => acc + curr.total, 0)
        const discountAmount = Math.max(0, Number(discount || targetOrder.discountAmount || 0))
        const taxableAmount = Math.max(0, calculatedSubtotal - discountAmount)
        const totalTax = Math.round(taxableAmount * (taxPercentage / 100) * 100) / 100
        const grandTotal = Math.round((taxableAmount + totalTax) * 100) / 100

        const today = new Date()
        const dateStr = today.toISOString().slice(0, 10).replace(/-/g, '')
        const randSuffix = Math.floor(1000 + Math.random() * 9000)
        const billNumber = `INV-${dateStr}-${randSuffix}`

        const isCustomerRequest = source === 'customer'
        const newStatus = isCustomerRequest ? 'REQUESTED' : 'GENERATED'
        const newBillStatus = isCustomerRequest ? 'requested' : 'open'
        const assignedWaiterId = reqWaiterId || targetOrder.servedById || targetOrder.createdById || null

        // Check if a bill already exists for this order
        let createdBill = await prisma.bill.findFirst({
          where: { orderId: targetOrder.id },
          include: {
            items: true,
            table: true,
            waiter: {
              select: { id: true, name: true, firstName: true, lastName: true },
            },
            tip: true,
          },
        })

        if (!createdBill) {
          const contact = resolveBillCustomerContact({
            reqPhone: customerPhone,
            reqName: customerName,
            orders: [targetOrder],
            fallbackName: targetOrder.table?.tableNumber
              ? `Table ${targetOrder.table.tableNumber}`
              : targetOrder.vehicleNumber
              ? `Guest (${targetOrder.vehicleNumber})`
              : 'Dine-In Guest',
          })

          createdBill = await prisma.bill.create({
            data: {
              billNumber,
              orderId: targetOrder.id,
              restaurantId: resolvedRestaurantId,
              branchId: resolvedBranchId,
              organizationId: resolvedOrgId,
              tableId: resolvedTableId,
              customerId: contact.customerId,
              waiterId: isUuid(assignedWaiterId) ? assignedWaiterId : null,
              customerName: contact.customerName,
              customerPhone: contact.customerPhone,
              subtotal: calculatedSubtotal,
              discountAmount,
              taxAmount: totalTax,
              tipAmount: 0,
              grandTotal,
              totalAmount: grandTotal,
              status: newStatus,
              billStatus: newBillStatus,
              paymentStatus: targetOrder.paymentStatus === 'completed' ? 'completed' : 'pending',
              items: {
                create: billItems.map((it: any) => ({
                  organizationId: resolvedOrgId,
                  itemName: it.name,
                  basePrice: it.price,
                  quantity: it.quantity,
                  itemTotal: it.total,
                  discountAmount: 0,
                  taxAmount: Math.round(it.total * (taxPercentage / 100) * 100) / 100,
                  lineTotal: it.total,
                  menuItemId: isUuid(it.menuItemId) ? it.menuItemId : null,
                })),
              },
            },
            include: {
              items: true,
              table: true,
              waiter: {
                select: { id: true, name: true, firstName: true, lastName: true },
              },
              tip: true,
            },
          })
        }

        await prisma.order
          .update({
            where: { id: targetOrder.id },
            data: { billId: createdBill.id, isBilled: true },
          })
          .catch(() => {})

        return NextResponse.json(
          {
            success: true,
            message: `Bill ${createdBill.billNumber} generated successfully for Order ${targetOrder.orderNumber || targetOrder.id}.`,
            data: {
              ...createdBill,
              subtotal: Number(createdBill.subtotal),
              taxAmount: Number(createdBill.taxAmount),
              discountAmount: Number(createdBill.discountAmount),
              tipAmount: Number(createdBill.tipAmount),
              grandTotal: Number(createdBill.grandTotal),
              partyThrower: (createdBill.metadata as any)?.partyThrower || null,
            },
          },
          { status: 201 }
        )
      }
    }

    if (!reqTableId && !reqTableNumber) {
      return NextResponse.json(
        { success: false, message: 'Table identification (tableId or tableNumber) or orderId is required' },
        { status: 400 }
      )
    }

    // 1. Locate the Table in Cache or Database
    const cleanNum = String(reqTableNumber || '').trim()
    const cacheKey = reqTableId ? `id:${reqTableId}` : `num:${cleanNum.toLowerCase()}`
    let cachedMeta = tableMetaCache.get(cacheKey)
    if (cachedMeta && Date.now() - cachedMeta.cachedAt > TABLE_CACHE_TTL) {
      tableMetaCache.delete(cacheKey)
      cachedMeta = undefined
    }

    let table = cachedMeta?.table || null
    let taxPercentage = cachedMeta?.taxPercentage ?? 5.0

    if (!table) {
      const bareNum = cleanNum.replace(/[^0-9]/g, '')
      const variants = Array.from(
        new Set([
          cleanNum,
          bareNum,
          `Table ${cleanNum}`,
          `Table ${bareNum}`,
          `T${bareNum}`,
          `T${cleanNum}`,
          cleanNum.toLowerCase(),
        ])
      ).filter(Boolean)

      const whereClause = (reqTableId && isUuid(reqTableId))
        ? { id: reqTableId }
        : { tableNumber: { in: variants }, deletedAt: null }

      let dbTable = await prisma.restaurantTable.findFirst({
        where: whereClause,
        select: {
          id: true,
          tableNumber: true,
          restaurantId: true,
          branchId: true,
          organizationId: true,
        },
      })

      if (!dbTable && variants.length > 0) {
        dbTable = await prisma.restaurantTable.findFirst({
          where: { tableNumber: { in: variants }, deletedAt: null },
          select: {
            id: true,
            tableNumber: true,
            restaurantId: true,
            branchId: true,
            organizationId: true,
          },
        })
      }

      if (!dbTable) {
        return NextResponse.json(
          { success: false, message: `Table '${reqTableNumber || reqTableId}' could not be found` },
          { status: 404 }
        )
      }

      table = dbTable

      // Fetch Restaurant Tax Setting in parallel or default to 5%
      try {
        const settings = await prisma.restaurantSettings.findFirst({
          where: { restaurantId: dbTable.restaurantId },
          select: { taxPercentage: true },
        })
        if (settings?.taxPercentage) {
          taxPercentage = Number(settings.taxPercentage)
        }
      } catch (e) {
        taxPercentage = 5.0
      }

      tableMetaCache.set(cacheKey, { table, taxPercentage, cachedAt: Date.now() })
      if (reqTableId) {
        tableMetaCache.set(`num:${table.tableNumber.toLowerCase()}`, { table, taxPercentage, cachedAt: Date.now() })
      } else {
        tableMetaCache.set(`id:${table.id}`, { table, taxPercentage, cachedAt: Date.now() })
      }
    }

    const resolvedRestaurantId = table.restaurantId || reqRestaurantId
    const resolvedBranchId = table.branchId || reqBranchId
    const resolvedOrgId = table.organizationId

    const isCustomerRequest = source === 'customer'
    const newStatus = isCustomerRequest ? 'REQUESTED' : 'GENERATED'
    const newBillStatus = isCustomerRequest ? 'requested' : 'open'

    // 2. Fetch active unbilled orders and existing bill in PARALLEL (< 1 round-trip)
    const sessionCutoff = new Date(Date.now() - 12 * 60 * 60 * 1000)
    const [orders, existingBill] = await Promise.all([
      prisma.order.findMany({
        where: {
          tableId: table.id,
          deletedAt: null,
          createdAt: { gte: sessionCutoff },
          status: {
            notIn: ['cancelled', 'CANCELLED', 'refunded'],
          },
          OR: [
            { isBilled: false },
            { billId: null },
            { bill: { status: { in: ['REQUESTED', 'GENERATED', 'open', 'requested'] } } },
            { tableBill: { status: { in: ['REQUESTED', 'GENERATED', 'open', 'requested'] } } },
          ],
        },
        select: {
          id: true,
          customerId: true,
          metadata: true,
          discountAmount: true,
          servedById: true,
          createdById: true,
          customer: {
            select: {
              id: true,
              name: true,
              firstName: true,
              lastName: true,
              phone: true,
              mobile: true,
            },
          },
          items: {
            select: {
              itemName: true,
              basePrice: true,
              quantity: true,
              itemTotal: true,
              menuItemId: true,
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.bill.findFirst({
        where: {
          tableId: table.id,
          status: { in: ['REQUESTED', 'GENERATED', 'open', 'requested'] },
          deletedAt: null,
        },
        include: {
          tip: true,
          items: true,
          customer: {
            select: {
              id: true,
              name: true,
              firstName: true,
              lastName: true,
              phone: true,
              mobile: true,
            },
          },
          order: {
            select: {
              customerId: true,
              metadata: true,
              customer: { select: { id: true, name: true, firstName: true, lastName: true, phone: true, mobile: true } },
            },
          },
          orders: {
            where: { deletedAt: null },
            orderBy: { createdAt: 'desc' },
            take: 5,
            select: {
              customerId: true,
              metadata: true,
              customer: { select: { id: true, name: true, firstName: true, lastName: true, phone: true, mobile: true } },
            },
          },
          waiter: {
            select: {
              id: true,
              name: true,
              firstName: true,
              lastName: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ])

    // If no unbilled orders were returned by table query, but a specific targetOrder was passed, include it!
    if (orders.length === 0 && targetOrder && targetOrder.items && targetOrder.items.length > 0) {
      orders.push({
        id: targetOrder.id,
        customerId: targetOrder.customerId,
        metadata: targetOrder.metadata,
        customer: targetOrder.customer,
        discountAmount: targetOrder.discountAmount,
        servedById: targetOrder.servedById,
        createdById: targetOrder.createdById,
        items: targetOrder.items.map((it: any) => ({
          itemName: it.itemName,
          basePrice: it.basePrice,
          quantity: it.quantity,
          itemTotal: it.itemTotal,
          menuItemId: it.menuItemId,
        })),
      })
    }

    const resolvedContact = resolveBillCustomerContact({
      reqPhone: customerPhone,
      reqName: customerName,
      existingBill,
      orders,
    })

    // Fast Path: If existing bill is already active and no new unbilled orders exist, sync contact/status & return!
    if (existingBill && orders.length === 0) {
      const fastUpdateData: Record<string, any> = {}
      if (isCustomerRequest && existingBill.status !== 'REQUESTED') {
        fastUpdateData.status = 'REQUESTED'
        fastUpdateData.billStatus = 'requested'
      }
      if (resolvedContact.customerPhone && resolvedContact.customerPhone !== existingBill.customerPhone) {
        fastUpdateData.customerPhone = resolvedContact.customerPhone
      }
      if (resolvedContact.customerName && resolvedContact.customerName !== existingBill.customerName) {
        fastUpdateData.customerName = resolvedContact.customerName
      }
      if (resolvedContact.customerId && !existingBill.customerId) {
        fastUpdateData.customerId = resolvedContact.customerId
      }

      if (Object.keys(fastUpdateData).length > 0) {
        await prisma.bill
          .update({
            where: { id: existingBill.id },
            data: fastUpdateData,
          })
          .catch(() => {})
      }

      const fastGrandTotal = Number(existingBill.grandTotal)
      const fastAmountPaid = Math.min(fastGrandTotal, Math.max(0, Number(existingBill.amountPaid || 0)))
      const fastBalanceDue = Math.max(0, Math.round((fastGrandTotal - fastAmountPaid) * 100) / 100)
      const fastMeta = (existingBill.metadata as any) || {}

      return NextResponse.json({
        success: true,
        message: 'Active bill retrieved successfully.',
        data: {
          ...existingBill,
          ...fastUpdateData,
          customerPhone: resolvedContact.customerPhone,
          customerName: resolvedContact.customerName,
          customerId: resolvedContact.customerId || existingBill.customerId,
          subtotal: Number(existingBill.subtotal),
          taxAmount: Number(existingBill.taxAmount),
          discountAmount: Number(existingBill.discountAmount),
          tipAmount: Number(existingBill.tipAmount),
          grandTotal: fastGrandTotal,
          amountPaid: fastAmountPaid,
          balanceDue: fastBalanceDue,
          partyThrower: fastMeta.partyThrower || null,
          partyGroup: fastMeta.partyGroup || null,
          memberPayments: Array.isArray(fastMeta.memberPayments) ? fastMeta.memberPayments : [],
        },
      })
    }

    // Determine assigned Waiter ID
    let assignedWaiterId = reqWaiterId || existingBill?.waiterId || null
    if (!assignedWaiterId) {
      for (const ord of orders) {
        if (ord.servedById) {
          assignedWaiterId = ord.servedById
          break
        }
        if (ord.createdById) {
          assignedWaiterId = ord.createdById
          break
        }
      }
    }

    // 3. Calculate Bill Line Items and Totals
    interface ExtractedItem {
      name: string
      quantity: number
      price: number
      total: number
      menuItemId?: string
    }

    const billItems: ExtractedItem[] = []
    // ⚡ Orders array contains ALL active dining orders for this table session.
    // We strictly extract from orders to prevent duplicating quantities on recurring bill loads.
    if (orders.length > 0) {
      for (const ord of orders) {
        if (Array.isArray(ord.items)) {
          for (const it of ord.items) {
            const qty = Number(it.quantity || 1)
            const price = Number(it.basePrice || 0)
            const total = Number(it.itemTotal || price * qty)
            billItems.push({
              name: it.itemName || 'Dish',
              quantity: qty,
              price,
              total,
              menuItemId: it.menuItemId || undefined,
            })
          }
        }
      }
    } else if (existingBill?.items && existingBill.items.length > 0) {
      // Fallback only if no active order records returned from table orders query
      for (const it of existingBill.items) {
        billItems.push({
          name: it.itemName || 'Dish',
          quantity: Number(it.quantity || 1),
          price: Number(it.basePrice || 0),
          total: Number(it.itemTotal || 0),
          menuItemId: it.menuItemId || undefined,
        })
      }
    }

    // Aggregate duplicate items
    const aggregatedItems: ExtractedItem[] = []
    const itemMap = new Map<string, ExtractedItem>()
    for (const item of billItems) {
      const key = `${item.name}-${item.price}`
      if (itemMap.has(key)) {
        const existing = itemMap.get(key)!
        existing.quantity += item.quantity
        existing.total += item.total
      } else {
        const clone = { ...item }
        itemMap.set(key, clone)
        aggregatedItems.push(clone)
      }
    }

    const calculatedSubtotal = aggregatedItems.reduce((acc, curr) => acc + curr.total, 0)
    const ordersDiscount = orders.reduce((sum, o) => sum + Number(o.discountAmount || 0), 0)
    const discountAmount = Math.max(0, Number(discount || existingBill?.discountAmount || ordersDiscount || 0))
    const taxableAmount = Math.max(0, calculatedSubtotal - discountAmount)
    const totalTax = Math.round(taxableAmount * (taxPercentage / 100) * 100) / 100
    const currentTip = Number(existingBill?.tipAmount || 0)
    const grandTotal = Math.round((taxableAmount + totalTax + currentTip) * 100) / 100

    let finalBill: any = null

    if (existingBill) {
      // Fast Atomic Transaction: Update existing bill and link new orders
      const orderIds = orders.map((o) => o.id)
      const txOps: any[] = [
        prisma.billItem.deleteMany({ where: { billId: existingBill.id } }),
      ]

      if (aggregatedItems.length > 0 && resolvedOrgId) {
        txOps.push(
          prisma.billItem.createMany({
            data: aggregatedItems.map((it) => ({
              billId: existingBill.id,
              organizationId: resolvedOrgId,
              itemName: it.name,
              basePrice: it.price,
              quantity: it.quantity,
              itemTotal: it.total,
              discountAmount: 0,
              taxAmount: Math.round(it.total * (taxPercentage / 100) * 100) / 100,
              lineTotal: it.total,
              menuItemId: isUuid(it.menuItemId) ? it.menuItemId : null,
            })),
          })
        )
      }

      txOps.push(
        prisma.bill.update({
          where: { id: existingBill.id },
          data: {
            subtotal: calculatedSubtotal,
            discountAmount,
            taxAmount: totalTax,
            grandTotal,
            totalAmount: grandTotal,
            status: newStatus,
            billStatus: newBillStatus,
            waiterId: (assignedWaiterId && isUuid(assignedWaiterId)) ? assignedWaiterId : existingBill.waiterId,
            customerId: resolvedContact.customerId || existingBill.customerId,
            customerName: resolvedContact.customerName,
            customerPhone: resolvedContact.customerPhone,
          },
          include: {
            items: true,
            table: true,
            waiter: {
              select: {
                id: true,
                name: true,
                firstName: true,
                lastName: true,
              },
            },
            tip: true,
          },
        })
      )

      if (orderIds.length > 0) {
        txOps.push(
          prisma.order.updateMany({
            where: { id: { in: orderIds } },
            data: { billId: existingBill.id, isBilled: true },
          })
        )
      }

      const results = await prisma.$transaction(txOps)
      // The bill update is the 2nd or 3rd result depending on createMany
      finalBill = results.find((r: any) => r && r.billNumber) || existingBill
    } else {
      // 4. Create Brand New Bill in 1 atomic operation
      const today = new Date()
      const dateStr = today.toISOString().slice(0, 10).replace(/-/g, '')
      const randSuffix = Math.floor(1000 + Math.random() * 9000)
      const billNumber = `INV-${dateStr}-${randSuffix}`

      const orderIds = orders.map((o) => o.id)

      finalBill = await prisma.bill.create({
        data: {
          billNumber,
          restaurantId: resolvedRestaurantId,
          branchId: resolvedBranchId,
          organizationId: resolvedOrgId,
          tableId: table.id,
          customerId: resolvedContact.customerId,
          waiterId: isUuid(assignedWaiterId) ? assignedWaiterId : null,
          customerName: resolvedContact.customerName,
          customerPhone: resolvedContact.customerPhone,
          subtotal: calculatedSubtotal,
          discountAmount,
          taxAmount: totalTax,
          tipAmount: 0,
          grandTotal,
          totalAmount: grandTotal,
          status: newStatus,
          billStatus: newBillStatus,
          paymentStatus: 'pending',
          items: {
            create: aggregatedItems.map((it) => ({
              organizationId: resolvedOrgId,
              itemName: it.name,
              basePrice: it.price,
              quantity: it.quantity,
              itemTotal: it.total,
              discountAmount: 0,
              taxAmount: Math.round(it.total * (taxPercentage / 100) * 100) / 100,
              lineTotal: it.total,
              menuItemId: isUuid(it.menuItemId) ? it.menuItemId : null,
            })),
          },
        },
        include: {
          items: true,
          table: true,
          waiter: {
            select: {
              id: true,
              name: true,
              firstName: true,
              lastName: true,
            },
          },
          tip: true,
        },
      })

      if (orderIds.length > 0) {
        prisma.order.updateMany({
          where: { id: { in: orderIds } },
          data: { billId: finalBill.id, isBilled: true },
        }).catch(() => {})
      }
    }

    // Fire in-app live notifications asynchronously (non-blocking)
    const displayTable = table.tableNumber || `Table ${table.id.slice(0, 4)}`
    try {
      if (isCustomerRequest) {
        addNotification({
          type: 'alert',
          title: `🔔 Bill Requested — ${displayTable}`,
          body: `Guest at ${displayTable} requested their bill (₹${finalBill.grandTotal}).`,
          metadata: {
            billId: finalBill.id,
            billNumber: finalBill.billNumber,
            orderId: finalBill.orderId || orders?.[0]?.id || undefined,
            tableNumber: displayTable,
            amount: Number(finalBill.grandTotal),
          },
        })
      } else {
        addNotification({
          type: 'bill_generated',
          title: `🧾 Invoice #${finalBill.billNumber} Generated`,
          body: `${displayTable} — ₹${finalBill.grandTotal}. Ready for customer settlement.`,
          metadata: {
            billId: finalBill.id,
            billNumber: finalBill.billNumber,
            orderId: finalBill.orderId || orders?.[0]?.id || undefined,
            tableNumber: displayTable,
            amount: Number(finalBill.grandTotal),
          },
        })
      }
    } catch {}

    invalidatePOSTablesCache()

    const finalGrandTotal = Number(finalBill.grandTotal)
    const finalAmountPaid = Math.min(finalGrandTotal, Math.max(0, Number(finalBill.amountPaid || 0)))
    const finalBalanceDue = Math.max(0, Math.round((finalGrandTotal - finalAmountPaid) * 100) / 100)
    const finalMeta = (finalBill.metadata as any) || {}

    return NextResponse.json(
      {
        success: true,
        message: isCustomerRequest
          ? `Bill request sent for ${displayTable}. Waiter alerted!`
          : `Bill ${finalBill.billNumber} generated successfully.`,
        data: {
          ...finalBill,
          subtotal: Number(finalBill.subtotal),
          taxAmount: Number(finalBill.taxAmount),
          discountAmount: Number(finalBill.discountAmount),
          tipAmount: Number(finalBill.tipAmount),
          grandTotal: finalGrandTotal,
          amountPaid: finalAmountPaid,
          balanceDue: finalBalanceDue,
          partyThrower: finalMeta.partyThrower || null,
          partyGroup: finalMeta.partyGroup || null,
          memberPayments: Array.isArray(finalMeta.memberPayments) ? finalMeta.memberPayments : [],
        },
      },
      { status: 201 }
    )
  } catch (error: any) {
    console.error('Error in /api/bills/generate:', error)
    return NextResponse.json(
      { success: false, message: error?.message || 'Failed to generate bill' },
      { status: 500 }
    )
  }
}


