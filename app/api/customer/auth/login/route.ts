import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import prisma from '@/lib/prisma'
import { signCustomerToken, CUSTOMER_SESSION_COOKIE } from '@/lib/customer-auth'

function isDbConnectionError(error: any): boolean {
  const name = String(error?.name || '')
  const code = String(error?.code || '')
  const msg = String(error?.message || '')
  return (
    name === 'PrismaClientInitializationError' ||
    code === 'P1001' ||
    code === 'P1002' ||
    /can't reach database server|econnrefused|etimedout|enotfound|connection terminated|query refused/i.test(
      msg
    )
  )
}

async function fetchLoginRecords(email: string) {
  return Promise.all([
    prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
      select: { id: true, role: true, deletedAt: true },
    }),
    prisma.customer.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
    }),
  ])
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null)
    if (!body || !body.email || !body.password) {
      return NextResponse.json(
        { success: false, message: 'Email and password are required' },
        { status: 400 }
      )
    }

    const email = String(body.email).trim().toLowerCase()
    const password = String(body.password)

    // 1. Fetch staff & customer records in parallel (with 1 retry for Neon cold-starts)
    let staffUser: { id: string; role: any; deletedAt: Date | null } | null = null
    let customer: Awaited<ReturnType<typeof prisma.customer.findFirst>> = null
    try {
      ;[staffUser, customer] = await fetchLoginRecords(email)
    } catch (dbErr: any) {
      console.warn('First customer login DB attempt failed, retrying once...', dbErr?.message || dbErr)
      await new Promise((r) => setTimeout(r, 400))
      ;[staffUser, customer] = await fetchLoginRecords(email)
    }

    // 2. Database-based role check: Block if this email belongs to an active ADMIN, OWNER, MANAGER, or STAFF role
    if (staffUser && !staffUser.deletedAt) {
      const roleUpper = String(staffUser.role || '').toUpperCase()
      if (roleUpper !== 'CUSTOMER') {
        return NextResponse.json(
          {
            success: false,
            code: 'ADMIN_STAFF_ACCOUNT',
            message: 'Admin or staff accounts cannot log in through the Customer Portal. Please use the Staff & Admin Sign In.',
          },
          { status: 403 }
        )
      }
    }

    // 3. Reject if customer account does not exist or is soft-deleted
    if (!customer || customer.deletedAt) {
      return NextResponse.json(
        {
          success: false,
          code: 'ACCOUNT_NOT_FOUND',
          message: 'Account not found. Please create a customer account first.',
        },
        { status: 404 }
      )
    }

    // Verify role is strictly CUSTOMER
    const customerRoleUpper = String(customer.role || 'CUSTOMER').toUpperCase()
    if (customerRoleUpper !== 'CUSTOMER') {
      return NextResponse.json(
        {
          success: false,
          code: 'ADMIN_STAFF_ACCOUNT',
          message: 'Admin or staff accounts cannot log in through the Customer Portal. Please use the Staff & Admin Sign In.',
        },
        { status: 403 }
      )
    }

    // 4. Validate password (guard guest/social accounts that have no password hash)
    if (!customer.password || !customer.password.trim()) {
      return NextResponse.json(
        {
          success: false,
          code: 'NO_PASSWORD_SET',
          message: 'This account does not have a password set (guest/social account). Please use Guest Login or Sign Up.',
        },
        { status: 401 }
      )
    }

    const isPasswordValid = await bcrypt.compare(password, customer.password)
    if (!isPasswordValid) {
      return NextResponse.json(
        { success: false, message: 'Invalid password. Please check your credentials.' },
        { status: 401 }
      )
    }

    // 5. Issue signed JWT token
    const token = await signCustomerToken({
      customerId: customer.id,
      email: customer.email,
      role: 'CUSTOMER',
      name: customer.name,
    })

    const response = NextResponse.json(
      {
        success: true,
        message: 'Logged in successfully',
        redirect: '/customer-dashboard',
        token,
        customer: {
          id: customer.id,
          name: customer.name,
          email: customer.email,
          mobile: customer.mobile,
          role: 'CUSTOMER',
        },
      },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          Pragma: 'no-cache',
          Expires: '0',
        },
      }
    )

    // 6. Set customer_session cookie (without wiping admin_session so staff windows stay isolated)
    response.cookies.set({
      name: CUSTOMER_SESSION_COOKIE,
      value: token,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7, // 7 days
    })

    return response
  } catch (error: any) {
    console.error('Customer login error:', error)
    if (isDbConnectionError(error)) {
      return NextResponse.json(
        {
          success: false,
          code: 'DB_UNREACHABLE',
          message:
            'Database connection failed (DNS/network unreachable). Please check your internet or switch DNS to 8.8.8.8 / 1.1.1.1 and try again.',
        },
        { status: 503 }
      )
    }
    return NextResponse.json(
      { success: false, message: 'Internal server error occurred during login' },
      { status: 500 }
    )
  }
}

