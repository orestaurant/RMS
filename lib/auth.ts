import { SignJWT, jwtVerify } from 'jose'
import type { NextRequest } from 'next/server'

export interface JWTPayload {
  userId: string
  email: string
  name: string
  role: string
}

const JWT_SECRET_STRING = process.env.JWT_SECRET || 'rms_super_secret_jwt_key_2026_restaurant_mgmt_auth'
const JWT_SECRET = new TextEncoder().encode(JWT_SECRET_STRING)

export const SESSION_COOKIE_NAME = 'admin_session'
export const WINDOW_SESSION_HEADER = 'x-rms-session'
export const WINDOW_SESSION_TYPE_HEADER = 'x-rms-session-type'

export function getAdminTokenFromRequest(request: NextRequest): string | null {
  const windowToken = request.headers.get(WINDOW_SESSION_HEADER)
  if (windowToken) {
    const sessionType = request.headers.get(WINDOW_SESSION_TYPE_HEADER)
    if (sessionType === 'customer') return null
    return windowToken
  }
  return request.cookies.get(SESSION_COOKIE_NAME)?.value || null
}

export function normalizeRole(role?: string | null): string {
  return String(role || '').toUpperCase().trim()
}

export async function signJWT(payload: JWTPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(JWT_SECRET)
}

export async function verifyJWT(token: string): Promise<JWTPayload | null> {
  try {
    const { payload } = await jwtVerify(token, JWT_SECRET)
    return payload as unknown as JWTPayload
  } catch (error) {
    return null
  }
}

