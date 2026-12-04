import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export const ACTIVE_ORDER_DB_STATUSES = [
  'pending',
  'PENDING',
  'accepted',
  'ACCEPTED',
  'confirmed',
  'preparing',
  'PREPARING',
  'ready',
  'READY',
  'served',
  'SERVED',
] as const

const NUMERIC_TABLE_PATTERN = /^(?:table[\s-]*|t+[\s-]*|#)?0*(\d+)$/i

export function normalizeTableLookupKey(input?: string | number | null): string {
  const clean = String(input ?? '')
    .trim()
    .replace(/\s+/g, ' ')
  if (!clean) return ''

  const match = clean.match(NUMERIC_TABLE_PATTERN)
  if (match?.[1]) {
    return match[1]
  }
  return clean.toLowerCase()
}

export function buildTableNumberVariants(input: string): string[] {
  const clean = String(input || '')
    .trim()
    .replace(/\s+/g, ' ')
  if (!clean) return []

  const variants = new Set<string>([clean, clean.toLowerCase(), clean.toUpperCase()])
  const match = clean.match(NUMERIC_TABLE_PATTERN)

  if (match?.[1]) {
    const num = match[1]
    const padded = num.length === 1 ? `0${num}` : num
    variants.add(num)
    variants.add(padded)
    variants.add(`T${num}`)
    variants.add(`t${num}`)
    variants.add(`T-${num}`)
    variants.add(`T${padded}`)
    variants.add(`Table ${num}`)
    variants.add(`table ${num}`)
    variants.add(`Table-${num}`)
    variants.add(`Table ${padded}`)
  }

  return Array.from(variants).filter(Boolean)
}

export function getEffectiveTableStatus(status?: string | null, metadata?: unknown): string {
  const meta =
    metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>) : null
  const customStatus = meta?.customStatus
  return String(customStatus || status || 'available')
    .trim()
    .toLowerCase()
}

export function isTableAvailableStatus(status?: string | null, metadata?: unknown): boolean {
  return getEffectiveTableStatus(status, metadata) === 'available'
}

export function findMatchingTable<T extends { id?: string; tableNumber: string }>(
  tables: T[],
  tableRef?: string | null,
  tableId?: string | null
): T | undefined {
  if (tableId) {
    const byId = tables.find((t) => t.id === tableId)
    if (byId) return byId
  }

  const cleanRef = String(tableRef ?? '')
    .trim()
    .replace(/\s+/g, ' ')
  if (!cleanRef) return undefined

  const lowerRef = cleanRef.toLowerCase()
  const exactMatch = tables.find((t) => t.tableNumber.trim().toLowerCase() === lowerRef)
  if (exactMatch) return exactMatch

  const normalizedRef = normalizeTableLookupKey(cleanRef)
  if (!normalizedRef) return undefined

  return tables.find((t) => normalizeTableLookupKey(t.tableNumber) === normalizedRef)
}

export function formatTableLabel(tableNumber?: string | number | null): string {
  const raw = String(tableNumber ?? '').trim()
  if (!raw) return 'Table'
  if (/^table\b/i.test(raw)) return raw
  return `Table ${raw}`
}

export function formatUnavailableTableMessage(tableNumber: string, status: string): string {
  const label = formatTableLabel(tableNumber)

  switch (status.toLowerCase()) {
    case 'occupied':
      return `${label} is already occupied. Please select an available table.`
    case 'reserved':
      return `${label} is currently reserved. Please select an available table.`
    case 'cleaning':
      return `${label} is currently being cleaned. Please select an available table.`
    case 'out_of_service':
    case 'maintenance':
      return `${label} is currently unavailable. Please select an available table.`
    default:
      return `${label} is not available for booking right now. Please select an available table.`
  }
}

export const CUSTOMER_CACHE_KEYS = {
  PROFILE: 'rms_cust_profile_v1',
  ORDERS: 'rms_cust_orders_v1',
  ACTIVE_ORDERS: 'rms_cust_active_orders_v1',
  DASHBOARD_SUMMARY: 'rms_cust_dash_summary_v1',
  DISCOVERY: 'rms_cust_discovery_v1',
} as const

interface CustomerCachedEnvelope<T> {
  ts: number
  customerId?: string
  data: T
}

export function readCustomerClientCache<T>(
  key: string,
  opts?: { maxAgeMs?: number; customerId?: string }
): T | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.sessionStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as CustomerCachedEnvelope<T>
    if (!parsed || typeof parsed.ts !== 'number') return null
    if (opts?.maxAgeMs && Date.now() - parsed.ts > opts.maxAgeMs) return null
    if (opts?.customerId && parsed.customerId && parsed.customerId !== opts.customerId) {
      return null
    }
    return parsed.data ?? null
  } catch {
    return null
  }
}

export function writeCustomerClientCache<T>(
  key: string,
  data: T,
  customerId?: string
): void {
  if (typeof window === 'undefined') return
  try {
    const envelope: CustomerCachedEnvelope<T> = {
      ts: Date.now(),
      ...(customerId ? { customerId } : {}),
      data,
    }
    window.sessionStorage.setItem(key, JSON.stringify(envelope))
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function clearCustomerClientSessionState(options?: { preserveGuestPrefill?: boolean }): void {
  if (typeof window === 'undefined') return
  try {
    window.sessionStorage.removeItem('rms_waitlist_entry_tab')
    window.sessionStorage.removeItem('rms_waitlist_guest_id')
    window.sessionStorage.removeItem('rms_waitlist_notified_key')
    Object.values(CUSTOMER_CACHE_KEYS).forEach((cacheKey) => {
      window.sessionStorage.removeItem(cacheKey)
    })
    window.localStorage.removeItem('rms_waitlist_entry')
    if (!options?.preserveGuestPrefill) {
      window.localStorage.removeItem('rms_customer_name')
      window.localStorage.removeItem('rms_customer_phone')
      window.localStorage.removeItem('rms_customer_table')
      window.localStorage.removeItem('rms_party_member_id')
      window.localStorage.removeItem('rms_party_member_name')
      window.localStorage.removeItem('resto_saved_coupon')
    }
  } catch {
    // Ignore storage errors
  }
}
