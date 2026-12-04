/**
 * POST /api/bills/[billId]/pay
 * Complete bill payment, settle tips, complete table orders, and free table
 * Atomic transaction with non-blocking WhatsApp & Notification dispatches
 */

import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { addNotification, removeBillRequestNotifications } from '@/lib/notifications-store'
import { logCommunication } from '@/lib/communication-ledger'
import { verifyJWT, getAdminTokenFromRequest } from '@/lib/auth'
import { syncCustomerOrderStats } from '@/lib/customer-stats'
import { invalidatePOSTablesCache } from '@/lib/pos-cache'
import { normalizePhoneForStorage } from '@/lib/phone'
import { assignFreedTableToWaitlist } from '@/api/services/tables.service'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ billId: string }> }
) {
  try {
    const { billId } = await params
    const body = await request.json().catch(() => ({}))
    const {
      paymentMethod = 'CASH', // 'CASH' | 'UPI' | 'CARD' | 'WALLET' | 'WHATSAPP_LINK'
      customerPhone,
      customerName,
      discountAmount,
      tipAmount: reqTip,
      coverCharges,
      nonPaymentPenalty,
      highwayPaymentVerified,
      partyThrower,
      splits,
      partialAmount,
      memberId,
      memberName,
    } = body

    const existing = await prisma.bill.findUnique({
      where: { id: billId },
      include: {
        table: true,
        waiter: true,
        orders: true,
        tip: true,
        items: true,
      },
    })

    if (!existing) {
      return NextResponse.json(
        { success: false, message: 'Bill record not found' },
        { status: 404 }
      )
    }

    if (existing.status === 'PAID' && existing.paymentStatus === 'completed') {
      return NextResponse.json(
        { success: false, message: `Bill #${existing.billNumber} has already been marked as PAID.` },
        { status: 400 }
      )
    }

    const prevMeta = (existing.metadata as any) || {}
    const finalCover = coverCharges !== undefined ? Math.max(0, Number(coverCharges)) : Number(prevMeta.coverCharges || 0)
    const finalPenalty = nonPaymentPenalty !== undefined ? Math.max(0, Number(nonPaymentPenalty)) : Number(prevMeta.nonPaymentPenalty || 0)
    const finalHighwayVerified = highwayPaymentVerified !== undefined ? Boolean(highwayPaymentVerified) : Boolean(prevMeta.highwayPaymentVerified)

    const subtotal = Number(existing.subtotal || 0)
    const taxAmount = Number(existing.taxAmount || 0)
    const tipAmount = reqTip !== undefined ? Math.max(0, Number(reqTip)) : Number(existing.tipAmount || 0)
    const currentDiscount =
      discountAmount !== undefined ? Math.max(0, Number(discountAmount)) : Number(existing.discountAmount || 0)
    const grandTotal = Math.round((subtotal + taxAmount - currentDiscount + tipAmount + finalCover + finalPenalty) * 100) / 100

    const now = new Date()
    const methodStr = String(paymentMethod).toUpperCase()

    // Determine waiter to credit tip to
    let finalWaiterId = existing.waiterId
    if (!finalWaiterId && tipAmount > 0) {
      const sessionToken = getAdminTokenFromRequest(request)
      if (sessionToken) {
        const payload = await verifyJWT(sessionToken)
        if (payload?.userId) {
          finalWaiterId = payload.userId
        }
      }
      if (!finalWaiterId) {
        const activeWaiter = await prisma.user.findFirst({
          where: {
            role: { in: ['waiter', 'WAITER'] },
            status: 'active',
            ...(existing.organizationId ? { organizationId: existing.organizationId } : {}),
          },
          orderBy: { updatedAt: 'desc' },
          select: { id: true },
        })
        if (activeWaiter) {
          finalWaiterId = activeWaiter.id
        }
      }
    }

    // Map to PaymentMethodEnum if applicable
    let mappedMethodEnum: any = 'cash'
    if (methodStr === 'UPI' || methodStr === 'WHATSAPP_LINK') mappedMethodEnum = 'upi'
    else if (methodStr === 'CARD') mappedMethodEnum = 'card'
    else if (methodStr === 'WALLET') mappedMethodEnum = 'wallet'

    const prevPaid = Math.max(0, Number(existing.amountPaid || 0))
    const reqPartial = partialAmount !== undefined ? Math.max(0, Number(partialAmount) || 0) : 0
    const prevMemberPayments = Array.isArray(prevMeta.memberPayments) ? prevMeta.memberPayments : []

    // If this is a partial / member share payment and does NOT yet cover the full remaining balance
    if (reqPartial > 0 && prevPaid + reqPartial < grandTotal - 0.01) {
      const nextPaid = Math.round((prevPaid + reqPartial) * 100) / 100
      const nextBalance = Math.max(0, Math.round((grandTotal - nextPaid) * 100) / 100)
      const paymentEntry = {
        id: `mp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        memberId: memberId || null,
        memberName: memberName || customerName || 'Party Guest',
        amount: reqPartial,
        method: methodStr,
        paidAt: now.toISOString(),
      }
      const nextMemberPayments = [...prevMemberPayments, paymentEntry]

      const [partialBill] = await prisma.$transaction([
        prisma.bill.update({
          where: { id: existing.id },
          data: {
            status: 'PARTIAL',
            billStatus: 'partial',
            paymentStatus: 'pending',
            amountPaid: nextPaid,
            balanceDue: nextBalance,
            grandTotal,
            totalAmount: grandTotal,
            metadata: {
              ...prevMeta,
              memberPayments: nextMemberPayments,
            },
          },
          include: {
            table: true,
            waiter: true,
            tip: true,
            items: true,
          },
        }),
        prisma.payment.create({
          data: {
            billId: existing.id,
            organizationId: existing.organizationId,
            paymentMethod: mappedMethodEnum,
            amount: reqPartial,
            notes: `Partial split payment by ${paymentEntry.memberName}`,
          },
        }),
      ])

      return NextResponse.json({
        success: true,
        isPartial: true,
        message: `₹${reqPartial.toFixed(2)} paid by ${paymentEntry.memberName}. Remaining balance: ₹${nextBalance.toFixed(2)}`,
        data: {
          ...partialBill,
          subtotal: Number(partialBill.subtotal),
          taxAmount: Number(partialBill.taxAmount),
          discountAmount: Number(partialBill.discountAmount),
          tipAmount: Number(partialBill.tipAmount),
          grandTotal,
          amountPaid: nextPaid,
          balanceDue: nextBalance,
          memberPayments: nextMemberPayments,
        },
      })
    }

    const finalMemberPayments =
      reqPartial > 0 || memberName
        ? [
            ...prevMemberPayments,
            {
              id: `mp-${Date.now()}`,
              memberId: memberId || null,
              memberName: memberName || customerName || 'Host / Final Settlement',
              amount: Math.max(0, Math.round((grandTotal - prevPaid) * 100) / 100),
              method: methodStr,
              paidAt: now.toISOString(),
            },
          ]
        : prevMemberPayments

    // Execute atomic transaction for full settlement
    const [updatedBill] = await prisma.$transaction([
      // 1. Mark Bill as PAID
      prisma.bill.update({
        where: { id: existing.id },
        data: {
          status: 'PAID',
          billStatus: 'settled',
          paymentStatus: 'completed',
          paymentMethod: methodStr,
          discountAmount: currentDiscount,
          tipAmount,
          grandTotal,
          totalAmount: grandTotal,
          amountPaid: grandTotal,
          balanceDue: 0,
          paidAt: now,
          settledAt: now,
          customerPhone: normalizePhoneForStorage(customerPhone) || existing.customerPhone,
          customerName: customerName || existing.customerName,
          metadata: {
            ...prevMeta,
            coverCharges: finalCover,
            nonPaymentPenalty: finalPenalty,
            highwayPaymentVerified: finalHighwayVerified,
            partyThrower: partyThrower || prevMeta.partyThrower || null,
            splits: splits || prevMeta.splits || [],
            memberPayments: finalMemberPayments,
          },
          ...(finalWaiterId ? { waiterId: finalWaiterId } : {}),
        },
        include: {
          table: true,
          waiter: true,
          tip: true,
          items: true,
        },
      }),

      // 2. Mark linked and table orders as completed/billed
      prisma.order.updateMany({
        where: {
          OR: [
            { billId: existing.id },
            ...(existing.tableId ? [{ tableId: existing.tableId }] : []),
          ],
          deletedAt: null,
          status: { notIn: ['cancelled', 'CANCELLED', 'refunded'] },
        },
        data: {
          isBilled: true,
          paymentStatus: 'completed',
          status: 'completed',
        },
      }),

      // 3. Settle Tip record if waiter exists and tip > 0
      ...(tipAmount > 0 && finalWaiterId
        ? [
            prisma.tip.upsert({
              where: { billId: existing.id },
              create: {
                billId: existing.id,
                waiterId: finalWaiterId,
                restaurantId: existing.restaurantId,
                branchId: existing.branchId,
                organizationId: existing.organizationId,
                amount: tipAmount,
                status: 'SETTLED',
              },
              update: {
                waiterId: finalWaiterId,
                amount: tipAmount,
                status: 'SETTLED',
              },
            }),
          ]
        : []),

      // 4. Reset table status to 'available' and clear occupied metadata
      ...(existing.tableId
        ? [
            prisma.restaurantTable.update({
              where: { id: existing.tableId },
              data: {
                status: 'available',
                metadata: {},
              },
            }),
          ]
        : []),
    ])

    invalidatePOSTablesCache()
    if (existing.tableId) {
      assignFreedTableToWaitlist({
        tableId: existing.tableId,
        tableNumber: existing.table?.tableNumber || '',
        capacity: existing.table?.capacity || 4,
        restaurantId: existing.restaurantId,
        organizationId: existing.organizationId,
        branchId: existing.branchId,
      }).catch(() => {})
    }
    removeBillRequestNotifications({
      tableNumber: existing.table?.tableNumber || null,
      billId: existing.id,
      billNumber: existing.billNumber,
      organizationId: existing.organizationId,
    }).catch(() => {})

    // Sync customer totalSpent / totalOrders stats now that the bill is settled
    try {
      const linkedOrders = await prisma.order.findMany({
        where: {
          OR: [
            { billId: existing.id },
            ...(existing.tableId ? [{ tableId: existing.tableId }] : []),
          ],
          customerId: { not: null },
          deletedAt: null,
        },
        select: { customerId: true },
      })
      const customerIds = Array.from(
        new Set([
          ...(existing.customerId ? [existing.customerId] : []),
          ...linkedOrders.map((o) => o.customerId).filter((id): id is string => Boolean(id)),
        ])
      )
      if (customerIds.length > 0) {
        await Promise.all(customerIds.map((cid) => syncCustomerOrderStats(cid)))
      }
    } catch (syncErr) {
      console.warn('Customer stats sync warning after payment:', syncErr)
    }

    // Record formal Payment entry if bill has organizationId
    try {
      if (existing.organizationId) {
        await prisma.payment.create({
          data: {
            billId: existing.id,
            organizationId: existing.organizationId,
            amount: grandTotal,
            paymentMethod: mappedMethodEnum,
            paymentStatus: 'completed',
            referenceNumber: `PAY-${Date.now().toString().slice(-6)}`,
          },
        })
      }
    } catch (payErr) {
      console.warn('Payment record create warning:', payErr)
    }

    // Post-payment Side Effects (Non-blocking try/catch)
    const tableNumber = existing.table?.tableNumber || 'Table'
    const waiterName =
      existing.waiter?.name ||
      `${existing.waiter?.firstName || ''} ${existing.waiter?.lastName || ''}`.trim() ||
      'Staff'
    const waiterPhone = existing.waiter?.phone

    try {
      // 1. Digital Bill / Payment confirmation to Customer
      const finalCustomerPhone = normalizePhoneForStorage(customerPhone) || existing.customerPhone
      if (finalCustomerPhone) {
        logCommunication({
          recipientName: customerName || existing.customerName || 'Valued Guest',
          recipientPhone: finalCustomerPhone,
          channel: 'whatsapp',
          event: 'payment_receipt',
          tableNumber,
          orderNumber: existing.billNumber,
          message: `Dear Guest, thank you for dining at Spice Garden! Payment of ₹${grandTotal.toFixed(2)} received via ${methodStr}. Invoice #${existing.billNumber} settled. Hope to serve you again!`,
          status: 'delivered',
          cost: 0.15,
        })
      }

      // 2. Instant Tip Alert to Waiter's phone if tip was given
      if (tipAmount > 0) {
        if (waiterPhone) {
          logCommunication({
            recipientName: waiterName,
            recipientPhone: waiterPhone,
            channel: 'whatsapp',
            event: 'payment_receipt',
            tableNumber,
            message: `🎉 Great job! You received a ₹${tipAmount.toFixed(2)} tip from ${tableNumber}! Total bill: ₹${grandTotal.toFixed(2)}.`,
            status: 'delivered',
            cost: 0.15,
          })
        }

        // Live dashboard in-app notification
        addNotification({
          type: 'payment_received',
          title: `💰 Tip Settled: ₹${tipAmount} for ${waiterName}`,
          body: `${waiterName} received a ₹${tipAmount} tip from ${tableNumber} on Bill #${existing.billNumber}.`,
          metadata: {
            tableNumber,
            billNumber: existing.billNumber,
            amount: tipAmount,
          },
        })
      }

      // General paid notification for Cashier
      addNotification({
        type: 'payment_received',
        title: `✅ Bill #${existing.billNumber} Paid`,
        body: `${tableNumber} — ₹${grandTotal} paid via ${methodStr}. Table is now Available.`,
        metadata: {
          tableNumber,
          billNumber: existing.billNumber,
          amount: grandTotal,
        },
      })
    } catch (sideEffectErr) {
      console.warn('Post-payment notification dispatch warning:', sideEffectErr)
    }

    return NextResponse.json({
      success: true,
      message: `Bill #${existing.billNumber} paid successfully via ${methodStr}. ${tableNumber} is now Available.`,
      data: {
        bill: {
          ...updatedBill,
          subtotal: Number(updatedBill.subtotal),
          taxAmount: Number(updatedBill.taxAmount),
          discountAmount: Number(updatedBill.discountAmount),
          tipAmount: Number(updatedBill.tipAmount),
          grandTotal: Number(updatedBill.grandTotal),
        },
      },
    })
  } catch (error: any) {
    console.error('Error in /api/bills/[billId]/pay:', error)
    return NextResponse.json(
      { success: false, message: error?.message || 'Payment processing failed' },
      { status: 500 }
    )
  }
}

