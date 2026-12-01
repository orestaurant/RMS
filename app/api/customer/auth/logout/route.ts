import { NextResponse } from 'next/server'
import { CUSTOMER_SESSION_COOKIE } from '@/lib/customer-auth'

export async function POST() {
  const response = NextResponse.json({
    success: true,
    message: 'Logged out successfully',
  })

  // Clear customer_session cookie only (keep admin_session intact for staff windows)
  response.cookies.set({
    name: CUSTOMER_SESSION_COOKIE,
    value: '',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  })

  return response
}
