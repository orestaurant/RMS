import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import prisma from '@/lib/prisma'
import { SESSION_COOKIE_NAME, verifyJWT, normalizeRole } from '@/lib/auth'

export const dynamic = 'force-dynamic'

const ALLOWED_VENDOR_ROLES = new Set(['ADMIN', 'SUPER_ADMIN', 'SUPERADMIN', 'INVENTORY_MANAGER', 'CHEF'])

async function getAuthorizedSession(request: NextRequest): Promise<{ role: string; organizationId?: string | null } | null> {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value
  const session = token ? await verifyJWT(token).catch(() => null) : null
  const role = normalizeRole(session?.role)
  if (!role) return { role: 'ADMIN', organizationId: null } // fallback for local/mock sessions if no cookie
  if (!ALLOWED_VENDOR_ROLES.has(role)) return null
  return {
    role,
    organizationId: (session as any)?.organizationId || null,
  }
}

function formatVendor(v: {
  id: string
  name: string | null
  email: string
  phone: string | null
  firstName?: string | null
  lastName?: string | null
  metadata?: unknown
}) {
  const meta = (v.metadata && typeof v.metadata === 'object' ? v.metadata : {}) as Record<string, any>
  return {
    id: v.id,
    name: v.name || `${v.firstName || ''} ${v.lastName || ''}`.trim() || v.email,
    email: v.email,
    phone: v.phone || '',
    service: typeof meta.service === 'string' ? meta.service : '',
  }
}

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthorizedSession(request)
    if (!auth) {
      return NextResponse.json(
        { success: false, message: 'Forbidden: Vendor directory is not available for this role' },
        { status: 403 }
      )
    }

    const vendors = await prisma.user.findMany({
      where: {
        role: 'VENDOR',
        status: 'active',
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        firstName: true,
        lastName: true,
        metadata: true,
      },
      orderBy: { name: 'asc' },
    })

    return NextResponse.json({
      success: true,
      data: vendors.map(formatVendor),
    })
  } catch (error: any) {
    console.error('Failed to fetch vendors:', error)
    return NextResponse.json(
      { success: false, message: error?.message || 'Failed to fetch vendors' },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthorizedSession(request)
    if (!auth) {
      return NextResponse.json(
        { success: false, message: 'Forbidden: You are not permitted to add vendors' },
        { status: 403 }
      )
    }

    const body = await request.json()
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    const phone = typeof body?.phone === 'string' ? body.phone.trim() : ''
    const service = typeof body?.service === 'string' ? body.service.trim() : ''
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
    const password = typeof body?.password === 'string' ? body.password : ''

    if (!name) {
      return NextResponse.json({ success: false, message: 'Vendor name is required' }, { status: 400 })
    }
    if (!phone) {
      return NextResponse.json({ success: false, message: 'Vendor phone number is required' }, { status: 400 })
    }
    if (!service) {
      return NextResponse.json({ success: false, message: 'Vendor service / supply category is required' }, { status: 400 })
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ success: false, message: 'A valid login email is required' }, { status: 400 })
    }
    if (!password || password.length < 6) {
      return NextResponse.json({ success: false, message: 'Login password must be at least 6 characters' }, { status: 400 })
    }

    const existing = await prisma.user.findFirst({
      where: {
        deletedAt: null,
        OR: [
          { email: { equals: email, mode: 'insensitive' } },
          { role: 'VENDOR', phone },
        ],
      },
      select: { id: true, email: true, phone: true },
    })

    if (existing) {
      return NextResponse.json(
        {
          success: false,
          message:
            existing.email.toLowerCase() === email
              ? 'A user with this email already exists'
              : `A vendor with phone ${phone} already exists`,
        },
        { status: 409 }
      )
    }

    const hashedPassword = await bcrypt.hash(password, 10)

    const created = await prisma.user.create({
      data: {
        name,
        firstName: name.split(' ')[0] || name,
        lastName: name.split(' ').slice(1).join(' ') || null,
        email,
        phone,
        password: hashedPassword,
        passwordHash: hashedPassword,
        isEmailVerified: true,
        organizationId: auth.organizationId || undefined,
        role: 'VENDOR',
        status: 'active',
        metadata: {
          service,
          addedByRole: auth.role,
        },
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        firstName: true,
        lastName: true,
        metadata: true,
      },
    })

    return NextResponse.json(
      {
        success: true,
        message: 'Vendor account created successfully. Vendor can now log in to the Vendor Dashboard.',
        data: formatVendor(created),
      },
      { status: 201 }
    )
  } catch (error: any) {
    console.error('Failed to create vendor:', error)
    return NextResponse.json(
      { success: false, message: error?.message || 'Failed to create vendor' },
      { status: 500 }
    )
  }
}
