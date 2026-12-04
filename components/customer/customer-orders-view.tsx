'use client'

import { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  UtensilsCrossed,
  ShoppingBag,
  Plus,
  Clock,
  LogOut,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Receipt,
  ArrowRight,
  ChevronRight,
  ChevronLeft,
  Music,
  Printer,
  ShieldCheck,
  Flame,
  ChefHat,
  Sparkles,
  IndianRupee,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { LiveBatchAddonBanner } from '@/components/orders/LiveBatchAddonBanner'
import {
  OrderLiveTimingStrip,
  useLiveTimerTick,
  type OrderLiveBatchInfo,
} from '@/components/orders/order-live-timing-strip'
import { SongRequestModal } from '@/components/customer/song-request-modal'
import { CustomerBillModal } from '@/components/billing/customer-bill-modal'
import { CustomerReceiptModal, type OrderReceiptData } from '@/components/customer/customer-receipt-modal'
import {
  clearCustomerClientSessionState,
  CUSTOMER_CACHE_KEYS,
  readCustomerClientCache,
  writeCustomerClientCache,
} from '@/lib/utils'
import { clearAuthCache } from '@/hooks/useAuthContext'

interface CustomerProfile {
  id: string
  name: string
  email: string
  mobile?: string
  totalOrders: number
  totalSpent: number
  createdAt?: string
}

interface OrderItem {
  id: string
  name: string
  quantity: number
  price: number
  total: number
}

interface CustomerOrder {
  id: string
  orderNumber: string
  status: string
  total: number
  totalAmount: number
  subtotal?: number
  discountAmount?: number
  discountPercentage?: number
  discountReason?: string | null
  taxAmount?: number
  serviceCharge?: number
  source: string
  orderType: string
  paymentStatus: string
  isPaid?: boolean
  billId?: string | null
  billNumber?: string | null
  billStatus?: string | null
  billPaymentStatus?: string | null
  tableNumber?: string | null
  createdAt: string
  updatedAt?: string
  preparedAt?: string | null
  estimatedPrepMinutes?: number
  cookingStartedAt?: string | null
  estimatedCompletionTime?: string | null
  liveBatch?: OrderLiveBatchInfo | null
  branchName?: string
  items: OrderItem[]
  receipt?: OrderReceiptData
}

const statusBadgeStyles: Record<string, { label: string; headline: string; className: string; bannerBg: string }> = {
  pending: {
    label: 'Pending Approval',
    headline: 'Sent to restaurant — awaiting kitchen confirmation',
    className: 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30',
    bannerBg: 'bg-amber-500/[0.06] border-amber-500/20',
  },
  PENDING: {
    label: 'Pending Approval',
    headline: 'Sent to restaurant — awaiting kitchen confirmation',
    className: 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30',
    bannerBg: 'bg-amber-500/[0.06] border-amber-500/20',
  },
  accepted: {
    label: 'Accepted by Kitchen',
    headline: 'Order accepted — chef is lining up your dishes',
    className: 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30',
    bannerBg: 'bg-blue-500/[0.06] border-blue-500/20',
  },
  ACCEPTED: {
    label: 'Accepted by Kitchen',
    headline: 'Order accepted — chef is lining up your dishes',
    className: 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30',
    bannerBg: 'bg-blue-500/[0.06] border-blue-500/20',
  },
  confirmed: {
    label: 'Confirmed',
    headline: 'Order confirmed — chef is lining up your dishes',
    className: 'bg-rose-500/15 text-[#E23744] dark:text-rose-400 border-rose-500/30',
    bannerBg: 'bg-rose-500/[0.06] border-rose-500/20',
  },
  CONFIRMED: {
    label: 'Confirmed',
    headline: 'Order confirmed — chef is lining up your dishes',
    className: 'bg-rose-500/15 text-[#E23744] dark:text-rose-400 border-rose-500/30',
    bannerBg: 'bg-rose-500/[0.06] border-rose-500/20',
  },
  preparing: {
    label: 'Cooking Live',
    headline: 'Chef is freshly preparing your order in the kitchen',
    className: 'bg-orange-500/15 text-orange-700 dark:text-orange-400 border-orange-500/30',
    bannerBg: 'bg-orange-500/[0.07] border-orange-500/25',
  },
  PREPARING: {
    label: 'Cooking Live',
    headline: 'Chef is freshly preparing your order in the kitchen',
    className: 'bg-orange-500/15 text-orange-700 dark:text-orange-400 border-orange-500/30',
    bannerBg: 'bg-orange-500/[0.07] border-orange-500/25',
  },
  cooking: {
    label: 'Cooking Live',
    headline: 'Chef is freshly preparing your order in the kitchen',
    className: 'bg-orange-500/15 text-orange-700 dark:text-orange-400 border-orange-500/30',
    bannerBg: 'bg-orange-500/[0.07] border-orange-500/25',
  },
  COOKING: {
    label: 'Cooking Live',
    headline: 'Chef is freshly preparing your order in the kitchen',
    className: 'bg-orange-500/15 text-orange-700 dark:text-orange-400 border-orange-500/30',
    bannerBg: 'bg-orange-500/[0.07] border-orange-500/25',
  },
  ready: {
    label: 'Ready to Serve',
    headline: 'Plated & hot — arriving at your table any moment',
    className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30',
    bannerBg: 'bg-emerald-500/[0.07] border-emerald-500/25',
  },
  READY: {
    label: 'Ready to Serve',
    headline: 'Plated & hot — arriving at your table any moment',
    className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30',
    bannerBg: 'bg-emerald-500/[0.07] border-emerald-500/25',
  },
  served: {
    label: 'Served',
    headline: 'Enjoy your meal! Settle your bill anytime with Bill & Pay',
    className: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border-emerald-500/40',
    bannerBg: 'bg-emerald-500/[0.07] border-emerald-500/25',
  },
  SERVED: {
    label: 'Served',
    headline: 'Enjoy your meal! Settle your bill anytime with Bill & Pay',
    className: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border-emerald-500/40',
    bannerBg: 'bg-emerald-500/[0.07] border-emerald-500/25',
  },
  completed: {
    label: 'Completed',
    headline: 'Order completed — thank you for dining with us!',
    className: 'bg-[#24963F]/15 text-[#24963F] dark:text-emerald-400 border-[#24963F]/35',
    bannerBg: 'bg-emerald-500/[0.06] border-emerald-500/20',
  },
  COMPLETED: {
    label: 'Completed',
    headline: 'Order completed — thank you for dining with us!',
    className: 'bg-[#24963F]/15 text-[#24963F] dark:text-emerald-400 border-[#24963F]/35',
    bannerBg: 'bg-emerald-500/[0.06] border-emerald-500/20',
  },
  cancelled: {
    label: 'Cancelled',
    headline: 'This order was cancelled',
    className: 'bg-destructive/15 text-destructive border-destructive/30',
    bannerBg: 'bg-destructive/[0.05] border-destructive/20',
  },
  CANCELLED: {
    label: 'Cancelled',
    headline: 'This order was cancelled',
    className: 'bg-destructive/15 text-destructive border-destructive/30',
    bannerBg: 'bg-destructive/[0.05] border-destructive/20',
  },
}

function isOrderPaid(order: CustomerOrder): boolean {
  if (order.isPaid) return true
  const paySt = String(order.paymentStatus || '').toLowerCase()
  const billSt = String(order.billStatus || '').toLowerCase()
  const billPaySt = String(order.billPaymentStatus || '').toLowerCase()
  return (
    ['completed', 'paid', 'settled'].includes(paySt) ||
    ['paid', 'settled'].includes(billSt) ||
    ['completed', 'paid', 'settled'].includes(billPaySt)
  )
}

interface CustomerOrdersViewProps {
  hideHeader?: boolean
}

export function CustomerOrdersView({ hideHeader = false }: CustomerOrdersViewProps) {
  const router = useRouter()
  const [profile, setProfile] = useState<CustomerProfile | null>(null)
  const [orders, setOrders] = useState<CustomerOrder[]>([])
  const [summary, setSummary] = useState<{
    totalOrders: number
    activeOrdersCount: number
    completedOrdersCount: number
    totalSpent: number
  } | null>(null)
  const [serverDelta, setServerDelta] = useState(0)
  const [windowSeconds, setWindowSeconds] = useState(20)
  const [initialLoading, setInitialLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [statusFilter, setStatusFilter] = useState<'tracker' | 'all' | 'queue' | 'live' | 'completed'>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search)
      if (params.get('view') === 'live') return 'tracker'
    }
    return 'all'
  })
  const [showSongModal, setShowSongModal] = useState<boolean>(false)

  // Receipt & Bill Modals
  const [receiptOrder, setReceiptOrder] = useState<CustomerOrder | null>(null)
  const [showReceiptModal, setShowReceiptModal] = useState(false)
  const [billTargetOrder, setBillTargetOrder] = useState<CustomerOrder | null>(null)
  const [showBillModal, setShowBillModal] = useState(false)
  const autoOpenedReceiptRef = useRef(false)

  // High-performance Pagination State
  const [currentPage, setCurrentPage] = useState<number>(1)
  const [ordersPerPage] = useState<number>(6)

  const isInitialMountRef = useRef(true)
  const ordersCacheRef = useRef<string>('')
  const hasLoadedFullOrdersRef = useRef(false)
  const profileLoadedRef = useRef(false)

  // Hydrate immediately from shared client cache so clicking "Live Orders" renders in 0ms
  useEffect(() => {
    const cachedProfile = readCustomerClientCache<CustomerProfile>(CUSTOMER_CACHE_KEYS.PROFILE, {
      maxAgeMs: 5 * 60_000,
    })
    if (cachedProfile) {
      setProfile(cachedProfile)
      profileLoadedRef.current = true
    }

    const cachedFull = readCustomerClientCache<CustomerOrder[]>(CUSTOMER_CACHE_KEYS.ORDERS, {
      maxAgeMs: 2 * 60_000,
      customerId: cachedProfile?.id,
    })
    const cachedActive = readCustomerClientCache<CustomerOrder[]>(CUSTOMER_CACHE_KEYS.ACTIVE_ORDERS, {
      maxAgeMs: 2 * 60_000,
      customerId: cachedProfile?.id,
    })

    const initialCached =
      statusFilter === 'tracker' ? (cachedActive || cachedFull) : cachedFull
    if (initialCached) {
      ordersCacheRef.current = JSON.stringify(initialCached)
      setOrders(initialCached)
      setInitialLoading(false)
      if (cachedFull && initialCached === cachedFull) {
        hasLoadedFullOrdersRef.current = true
      }
    }
  }, [])

  // Sync with ?view=live navigation or Live Orders header click
  useEffect(() => {
    if (typeof window === 'undefined') return
    const syncViewFromUrl = () => {
      const params = new URLSearchParams(window.location.search)
      if (params.get('view') === 'live') {
        setStatusFilter('tracker')
      }
    }
    syncViewFromUrl()
    const onOpenTracker = () => setStatusFilter('tracker')
    window.addEventListener('popstate', syncViewFromUrl)
    window.addEventListener('rms:open-live-tracker', onOpenTracker)
    return () => {
      window.removeEventListener('popstate', syncViewFromUrl)
      window.removeEventListener('rms:open-live-tracker', onOpenTracker)
    }
  }, [])

  // Reset pagination to Page 1 whenever status filter tab changes
  useEffect(() => {
    setCurrentPage(1)
  }, [statusFilter])

  // Active tracker orders (matches CustomerDashboardView Live Orders Tracker)
  const activeTrackerOrders = useMemo(
    () =>
      orders.filter((o) => {
        const st = String(o.status || '').toLowerCase()
        if (['cancelled', 'refunded', 'completed'].includes(st)) return false
        if (isOrderPaid(o)) return false
        return true
      }),
    [orders]
  )

  const queueCount = orders.filter((o) => ['pending', 'confirmed', 'accepted'].includes(o.status.toLowerCase())).length
  const liveCount = orders.filter((o) => ['preparing', 'cooking', 'ready'].includes(o.status.toLowerCase())).length

  const totalOrdersCount = summary ? summary.totalOrders : orders.length
  const completedOrdersCount = summary
    ? summary.completedOrdersCount
    : orders.filter((o) => ['served', 'completed'].includes(String(o.status).toLowerCase())).length
  const totalSpentAmount = summary
    ? summary.totalSpent
    : orders
        .filter((o) => isOrderPaid(o))
        .reduce((sum, o) => sum + (Number(o.total || o.totalAmount) || 0), 0)

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      const st = o.status.toLowerCase()
      if (statusFilter === 'tracker') return activeTrackerOrders.some((a) => a.id === o.id)
      if (statusFilter === 'queue') return ['pending', 'confirmed', 'accepted'].includes(st)
      if (statusFilter === 'live') return ['preparing', 'cooking', 'ready'].includes(st)
      if (statusFilter === 'completed') return ['served', 'completed', 'cancelled'].includes(st) || isOrderPaid(o)
      return true
    })
  }, [orders, statusFilter, activeTrackerOrders])

  // Total pages and paginated slice of orders
  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / ordersPerPage))
  const paginatedOrders = useMemo(() => {
    const startIndex = (currentPage - 1) * ordersPerPage
    return filteredOrders.slice(startIndex, startIndex + ordersPerPage)
  }, [filteredOrders, currentPage, ordersPerPage])

  // Fetch customer profile & orders
  const loadData = useCallback(async (isSilent = false, forceFull = false) => {
    try {
      const hasCachedOrders = ordersCacheRef.current.length > 0
      if (!isSilent && isInitialMountRef.current && !hasCachedOrders) {
        setInitialLoading(true)
      } else if (!isSilent && !hasCachedOrders) {
        setIsRefreshing(true)
      }

      const fetchMe = !profileLoadedRef.current && (isInitialMountRef.current || !isSilent)
      const useFastActivePath = !forceFull && statusFilter === 'tracker'
      const ordersEndpoint = useFastActivePath
        ? '/api/customer/orders?scope=active&limit=25'
        : '/api/customer/orders?limit=50'

      const [meRes, ordersRes] = await Promise.all([
        fetchMe ? fetch('/api/customer/auth/me', { cache: 'no-store' }) : Promise.resolve(null),
        fetch(ordersEndpoint, { cache: 'no-store' }),
      ])

      if ((meRes && meRes.status === 401) || ordersRes.status === 401) {
        router.push('/customer/auth')
        return
      }

      let resolvedCustId: string | undefined
      if (meRes) {
        const meData = await meRes.json()
        if (meData.success && meData.customer) {
          setProfile(meData.customer)
          profileLoadedRef.current = true
          resolvedCustId = meData.customer.id
          writeCustomerClientCache(
            CUSTOMER_CACHE_KEYS.PROFILE,
            meData.customer,
            meData.customer.id
          )
        }
      }

      const ordersData = await ordersRes.json()
      if (ordersData.summary) {
        setSummary(ordersData.summary)
      }
      if (ordersData.success && Array.isArray(ordersData.orders)) {
        if (typeof ordersData.serverTime === 'number') {
          setServerDelta(ordersData.serverTime - Date.now())
        }
        if (typeof ordersData.windowSeconds === 'number' && ordersData.windowSeconds >= 5) {
          setWindowSeconds(ordersData.windowSeconds)
        }
        const newOrdersStr = JSON.stringify(ordersData.orders)
        if (newOrdersStr !== ordersCacheRef.current) {
          ordersCacheRef.current = newOrdersStr
          setOrders(ordersData.orders)
        }
        if (useFastActivePath) {
          writeCustomerClientCache(
            CUSTOMER_CACHE_KEYS.ACTIVE_ORDERS,
            ordersData.orders,
            resolvedCustId
          )
        } else {
          hasLoadedFullOrdersRef.current = true
          writeCustomerClientCache(
            CUSTOMER_CACHE_KEYS.ORDERS,
            ordersData.orders,
            resolvedCustId
          )
        }
      }
    } catch (err: unknown) {
      console.error('Failed to load customer orders data:', err)
      if (!isSilent) {
        setFeedback({ type: 'error', message: 'Failed to load order records. Please refresh.' })
      }
    } finally {
      setInitialLoading(false)
      setIsRefreshing(false)
      isInitialMountRef.current = false
    }
  }, [router, statusFilter])

  const liveNowMs = useLiveTimerTick(orders, serverDelta, windowSeconds)
  const hasLiveOrQueued = useMemo(
    () =>
      orders.some((o) =>
        ['pending', 'accepted', 'confirmed', 'preparing', 'cooking', 'ready'].includes(
          String(o.status || '').toLowerCase()
        )
      ),
    [orders]
  )

  useEffect(() => {
    loadData(false)

    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        loadData(true)
      }
    }, hasLiveOrQueued ? 3500 : 7000)

    const handleVis = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        loadData(true)
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVis)
    }

    return () => {
      clearInterval(timer)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVis)
      }
    }
  }, [loadData, hasLiveOrQueued])

  // Auto-open receipt modal if navigated with ?receipt=<orderId> or notification event
  useEffect(() => {
    if (orders.length === 0 || typeof window === 'undefined') return

    const openTarget = (targetKey?: string | null) => {
      if (!targetKey) return
      const clean = targetKey.replace(/^#/, '').trim().toLowerCase()
      const match = orders.find(
        (o) =>
          o.id.toLowerCase() === clean ||
          o.orderNumber.replace(/^#/, '').toLowerCase() === clean
      )
      if (match) {
        if (isOrderPaid(match)) {
          setReceiptOrder(match)
          setShowReceiptModal(true)
        } else {
          setBillTargetOrder(match)
          setShowBillModal(true)
        }
      }
    }

    if (!autoOpenedReceiptRef.current) {
      const params = new URLSearchParams(window.location.search)
      const targetReceiptId = params.get('receipt')
      if (targetReceiptId) {
        autoOpenedReceiptRef.current = true
        openTarget(targetReceiptId)
      }
    }

    const onNav = (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (detail?.pathname === '/customer-orders' && detail?.orderKey) {
        openTarget(detail.orderKey)
      }
    }
    window.addEventListener('rms:notification-navigate', onNav)
    return () => window.removeEventListener('rms:notification-navigate', onNav)
  }, [orders])

  const openReceiptForOrder = (order: CustomerOrder) => {
    setReceiptOrder(order)
    setShowReceiptModal(true)
  }

  const openBillForOrder = (order: CustomerOrder) => {
    setBillTargetOrder(order)
    setShowBillModal(true)
  }

  const handleLogout = async () => {
    try {
      clearAuthCache()
      clearCustomerClientSessionState()
      await fetch('/api/customer/auth/logout', { method: 'POST' })
      router.push('/customer/auth')
      router.refresh()
    } catch {
      router.push('/customer/auth')
    }
  }

  return (
    <div className={cn(hideHeader ? 'w-full' : 'min-h-screen bg-background text-foreground selection:bg-[#E23744]/20 selection:text-[#E23744]')}>
      {/* ── Standalone Top Navigation Bar (Only if hideHeader is false) ── */}
      {!hideHeader && (
        <header className="sticky top-0 z-30 border-b border-border/60 bg-background/80 backdrop-blur-md">
          <div className="container mx-auto max-w-5xl px-4 h-16 flex items-center justify-between">
            <Link href="/" className="flex items-center gap-3 hover:opacity-90 transition-opacity" title="Go to Home Page">
              <div className="flex size-10 items-center justify-center rounded-xl bg-gradient-to-tr from-[#E23744] to-rose-500 text-white shadow-md shadow-rose-500/20">
                <UtensilsCrossed className="size-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-base tracking-tight text-foreground">
                    Resto<span className="text-[#E23744]">Sphere</span>
                  </span>
                  <Badge variant="outline" className="text-[10px] uppercase font-semibold text-[#E23744] border-[#E23744]/30 h-4 px-1.5 py-0">
                    Customer Portal
                  </Badge>
                </div>
                <p className="text-[11px] text-muted-foreground">Live Order Tracking • Back to Home</p>
              </div>
            </Link>

            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowSongModal(true)}
                className="h-8 gap-1.5 text-xs border-pink-500/40 text-pink-600 dark:text-pink-400 hover:bg-pink-500/10 cursor-pointer"
              >
                <Music className="size-3.5 text-pink-500" />
                <span className="hidden sm:inline">DJ Song</span>
              </Button>
              <Link href="/menu">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 text-xs text-[#E23744] border-[#E23744]/30 hover:bg-[#E23744]/10 cursor-pointer"
                >
                  <UtensilsCrossed className="size-3.5 text-[#E23744]" />
                  <span className="hidden sm:inline">Menu</span>
                </Button>
              </Link>
              <Button
                variant="outline"
                size="sm"
                onClick={() => loadData(false)}
                disabled={isRefreshing}
                className="h-8 gap-1.5 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <RefreshCw className={cn('size-3.5', isRefreshing && 'animate-spin')} />
                <span className="hidden sm:inline">Refresh</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleLogout}
                className="h-8 gap-1.5 text-xs text-destructive hover:bg-destructive/10"
              >
                <LogOut className="size-3.5" />
                <span>Sign Out</span>
              </Button>
            </div>
          </div>
        </header>
      )}

      {/* ── Main Container ── */}
      <div className={cn(hideHeader ? 'flex flex-col gap-6' : 'container mx-auto max-w-5xl px-4 py-8 flex flex-col gap-6')}>
        {/* Feedback Alert */}
        {feedback && (
          <div
            role="alert"
            className={cn(
              'flex items-center justify-between rounded-xl border p-4 text-xs font-medium animate-in fade-in slide-in-from-top-1 duration-200',
              feedback.type === 'success'
                ? 'border-success/30 bg-success/10 text-success'
                : 'border-destructive/30 bg-destructive/10 text-destructive'
            )}
          >
            <div className="flex items-center gap-2.5">
              {feedback.type === 'success' ? (
                <CheckCircle2 className="size-4 shrink-0" />
              ) : (
                <AlertCircle className="size-4 shrink-0" />
              )}
              <span>{feedback.message}</span>
            </div>
            <button
              onClick={() => setFeedback(null)}
              className="text-[11px] opacity-70 hover:opacity-100 underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* ── Elevated 3-Stat Dining Summary Strip ────────────────────────── */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          {initialLoading ? (
            Array.from({ length: 3 }).map((_, i) => (
              <div
                key={i}
                className="rounded-2xl border border-border/60 bg-card p-4 shadow-xs flex items-center justify-between h-[96px]"
              >
                <div className="space-y-2">
                  <div className="h-3 w-20 rounded shimmer" />
                  <div className="h-7 w-24 rounded shimmer" />
                </div>
                <div className="size-11 rounded-2xl shimmer" />
              </div>
            ))
          ) : (
            <>
              {/* Card 1: All Orders */}
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className="text-left cursor-pointer group relative flex items-center justify-between gap-3 p-4 sm:p-5 rounded-2xl border border-border/70 bg-card shadow-[0_4px_20px_-6px_rgba(0,0,0,0.06)] hover:border-[#E23744]/40 hover:shadow-md hover:-translate-y-0.5 transition-all duration-200 overflow-hidden"
              >
                <div className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-[#E23744] to-rose-400 opacity-80 group-hover:opacity-100 transition-opacity" />
                <div className="space-y-1 pl-1.5 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground group-hover:text-[#E23744] transition-colors">
                      All Orders
                    </span>
                    <Badge className="bg-rose-500/10 text-[#E23744] dark:text-rose-400 border-rose-500/20 text-[10px] font-semibold px-1.5 py-0 h-4">
                      Lifetime
                    </Badge>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground tabular-nums">
                      {totalOrdersCount}
                    </span>
                    <span className="text-xs text-muted-foreground truncate">dining orders</span>
                  </div>
                </div>
                <div className="size-11 rounded-2xl bg-rose-500/10 text-[#E23744] dark:text-rose-400 flex items-center justify-center shrink-0 group-hover:bg-[#E23744] group-hover:text-white transition-all duration-200">
                  <ShoppingBag className="size-5" />
                </div>
              </button>

              {/* Card 2: Total Spent */}
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className="text-left cursor-pointer group relative flex items-center justify-between gap-3 p-4 sm:p-5 rounded-2xl border border-border/70 bg-card shadow-[0_4px_20px_-6px_rgba(0,0,0,0.06)] hover:border-emerald-500/40 hover:shadow-md hover:-translate-y-0.5 transition-all duration-200 overflow-hidden"
              >
                <div className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-[#24963F] to-emerald-400 opacity-80 group-hover:opacity-100 transition-opacity" />
                <div className="space-y-1 pl-1.5 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground group-hover:text-[#24963F] dark:group-hover:text-emerald-400 transition-colors">
                      Total Spent
                    </span>
                    <Badge className="bg-emerald-500/10 text-[#24963F] dark:text-emerald-400 border-emerald-500/20 text-[10px] font-semibold px-1.5 py-0 h-4">
                      Settled
                    </Badge>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground tabular-nums">
                      ₹{totalSpentAmount.toLocaleString('en-IN')}
                    </span>
                  </div>
                </div>
                <div className="size-11 rounded-2xl bg-emerald-500/10 text-[#24963F] dark:text-emerald-400 flex items-center justify-center shrink-0 group-hover:bg-[#24963F] group-hover:text-white transition-all duration-200">
                  <IndianRupee className="size-5" />
                </div>
              </button>

              {/* Card 3: Completed Orders */}
              <button
                type="button"
                onClick={() => setStatusFilter('completed')}
                className="text-left cursor-pointer group relative flex items-center justify-between gap-3 p-4 sm:p-5 rounded-2xl border border-border/70 bg-card shadow-[0_4px_20px_-6px_rgba(0,0,0,0.06)] hover:border-amber-500/40 hover:shadow-md hover:-translate-y-0.5 transition-all duration-200 overflow-hidden"
              >
                <div className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-amber-500 to-orange-400 opacity-80 group-hover:opacity-100 transition-opacity" />
                <div className="space-y-1 pl-1.5 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors">
                      Completed
                    </span>
                    <Badge className="bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20 text-[10px] font-semibold px-1.5 py-0 h-4">
                      Served
                    </Badge>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground tabular-nums">
                      {completedOrdersCount}
                    </span>
                    <span className="text-xs text-muted-foreground truncate">meals enjoyed</span>
                  </div>
                </div>
                <div className="size-11 rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 group-hover:bg-amber-500 group-hover:text-white transition-all duration-200">
                  <CheckCircle2 className="size-5" />
                </div>
              </button>
            </>
          )}
        </div>

        {/* ── Live Chef Preparation Add-on Banner ───────── */}
        <LiveBatchAddonBanner
          currentTableNumber="Table 1"
          customerName={profile?.name || 'Customer'}
          onOrderPlaced={loadData}
        />

        {statusFilter === 'tracker' ? (
          /* ── Exact Live Orders Tracker View (Triggered when clicking Live Orders) ── */
          <Card className="overflow-hidden rounded-2xl border-border/70 bg-card shadow-[0_6px_24px_-8px_rgba(0,0,0,0.08)]">
            <CardHeader className="border-b border-border/60 bg-gradient-to-r from-rose-500/[0.04] via-card to-amber-500/[0.04] px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="relative flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[#E23744]/10 text-[#E23744] dark:text-rose-400">
                    <Flame className="size-5" />
                    {activeTrackerOrders.length > 0 && (
                      <span className="absolute -right-0.5 -top-0.5 flex size-2.5">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#24963F] opacity-75" />
                        <span className="relative inline-flex size-2.5 rounded-full bg-[#24963F] ring-2 ring-card" />
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <CardTitle className="text-base sm:text-lg font-extrabold tracking-tight text-foreground">
                      Live Orders Tracker
                    </CardTitle>
                    <CardDescription className="text-xs text-muted-foreground">
                      Real-time kitchen progress from preparation to your table
                    </CardDescription>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {activeTrackerOrders.length > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => openBillForOrder(activeTrackerOrders[0])}
                      className="h-8.5 px-3.5 rounded-full font-extrabold text-xs gap-1.5 border-[#24963F]/40 bg-[#24963F]/10 text-[#24963F] dark:text-emerald-400 hover:bg-[#24963F] hover:text-white transition-all cursor-pointer"
                      title="Generate bill, tip waiter, or pay online"
                    >
                      <Receipt className="size-3.5" />
                      <span>Bill &amp; Tip</span>
                    </Button>
                  )}
                  {activeTrackerOrders.length > 0 && (
                    <Badge
                      variant="outline"
                      className="shrink-0 whitespace-nowrap rounded-full border-[#24963F]/30 bg-[#24963F]/10 px-3 py-1 font-mono text-[11px] font-bold text-[#24963F] dark:text-emerald-400"
                    >
                      <span className="mr-1.5 inline-block size-1.5 rounded-full bg-[#24963F] animate-pulse" />
                      {activeTrackerOrders.length} Active
                    </Badge>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setStatusFilter('all')
                      if (typeof window !== 'undefined') {
                        window.history.replaceState(null, '', '/customer-orders')
                      }
                    }}
                    className="h-8.5 px-3 rounded-full text-xs font-semibold cursor-pointer"
                  >
                    All History ({orders.length})
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-5">
              {initialLoading ? (
                <div className="space-y-3">
                  <div className="h-40 w-full rounded-2xl shimmer" />
                  <div className="h-40 w-full rounded-2xl shimmer" />
                </div>
              ) : activeTrackerOrders.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/80 bg-gradient-to-b from-muted/20 to-background px-6 py-10 text-center">
                  <div className="mb-3 flex size-14 items-center justify-center rounded-2xl bg-[#E23744]/10 text-[#E23744] shadow-xs">
                    <UtensilsCrossed className="size-6" />
                  </div>
                  <h4 className="text-base font-bold text-foreground">No active orders right now</h4>
                  <p className="mt-1 max-w-sm text-xs text-muted-foreground leading-relaxed">
                    Hungry? Browse our digital menu for freshly cooked starters, biryanis, pizzas &amp; desserts — served straight to your table.
                  </p>
                  <Link href="/menu" className="mt-4">
                    <Button
                      size="sm"
                      className="h-9 gap-2 rounded-xl bg-[#E23744] hover:bg-[#CB202D] text-white px-4 text-xs font-bold shadow-sm shadow-[#E23744]/25 cursor-pointer"
                    >
                      <Sparkles className="size-3.5" />
                      <span>Explore Menu &amp; Order</span>
                    </Button>
                  </Link>
                </div>
              ) : (
                <div className="space-y-4">
                  {activeTrackerOrders.map((order) => {
                    const badge = statusBadgeStyles[order.status] || {
                      label: order.status,
                      headline: 'Tracking your kitchen progress live',
                      className: 'bg-muted text-muted-foreground border-border',
                      bannerBg: 'bg-muted/30 border-border/60',
                    }
                    const statusLower = String(order.status || '').toLowerCase()
                    const isServed = statusLower === 'served'
                    const currentStep = isServed
                      ? 5
                      : statusLower === 'ready'
                        ? 4
                        : statusLower === 'preparing' || statusLower === 'cooking'
                          ? 3
                          : statusLower === 'confirmed' || statusLower === 'accepted'
                            ? 2
                            : 1

                    const steps = [
                      { step: 1, label: 'Placed', Icon: Receipt },
                      { step: 2, label: 'Confirmed', Icon: CheckCircle2 },
                      { step: 3, label: 'Cooking', Icon: ChefHat },
                      { step: 4, label: 'Ready', Icon: Sparkles },
                      { step: 5, label: 'Served', Icon: UtensilsCrossed },
                    ]
                    const itemsList = Array.isArray(order.items) ? order.items : []
                    const visibleItems = itemsList.slice(0, 4)
                    const extraItemsCount = Math.max(0, itemsList.length - 4)
                    const orderTableParam = encodeURIComponent(order.tableNumber || '1')

                    return (
                      <div
                        key={order.id}
                        className="group overflow-hidden rounded-2xl border border-border/80 bg-card shadow-xs transition-all duration-200 hover:border-[#E23744]/35 hover:shadow-md"
                      >
                        {/* Status Headline Banner */}
                        <div className={cn('flex flex-wrap items-center justify-between gap-2.5 border-b px-4 py-3', badge.bannerBg)}>
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="whitespace-nowrap font-mono text-sm font-extrabold tracking-tight text-foreground">
                              #{order.orderNumber}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-full bg-background/80 border border-border/60 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground whitespace-nowrap">
                              <Clock className="size-3" />
                              {new Date(order.createdAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                            {order.tableNumber && (
                              <span className="inline-flex items-center rounded-full bg-[#E23744]/10 border border-[#E23744]/20 px-2.5 py-0.5 text-[11px] font-bold text-[#E23744] dark:text-rose-400 whitespace-nowrap">
                                {String(order.tableNumber).toLowerCase().startsWith('table')
                                  ? order.tableNumber
                                  : `Table ${order.tableNumber}`}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            {isServed && (
                              <Badge
                                variant="outline"
                                className="shrink-0 whitespace-nowrap rounded-full border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-400"
                              >
                                Bill Pending
                              </Badge>
                            )}
                            <Badge
                              variant="outline"
                              className={cn(
                                'shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
                                badge.className
                              )}
                            >
                              {badge.label}
                            </Badge>
                          </div>
                        </div>

                        {/* Live Kitchen Narrative + 5-Step Connected Milestone Stepper + Timers */}
                        <div className="px-4 pt-3.5 pb-3 space-y-3">
                          <p className="text-xs font-semibold text-foreground/90 flex items-center gap-1.5">
                            <span
                              className={cn(
                                'size-2 rounded-full shrink-0',
                                isServed ? 'bg-[#24963F]' : 'bg-[#E23744] animate-pulse'
                              )}
                            />
                            <span>{badge.headline}</span>
                          </p>

                          <div className="rounded-xl border border-border/60 bg-muted/25 px-3 sm:px-4 py-3">
                            <div className="relative flex items-start justify-between gap-1">
                              <div className="absolute left-4 right-4 top-3.5 h-0.5 bg-border/80" />
                              <div
                                className={cn(
                                  'absolute left-4 top-3.5 h-0.5 transition-all duration-500',
                                  isServed ? 'bg-[#24963F]' : 'bg-gradient-to-r from-[#24963F] to-[#E23744]'
                                )}
                                style={{
                                  width: `calc(${((currentStep - 1) / (steps.length - 1)) * 100}% - 16px)`,
                                }}
                              />

                              {steps.map((s) => {
                                const isDone = currentStep > s.step || (isServed && s.step === 5)
                                const isCurrent = !isServed && currentStep === s.step
                                const StepIcon = s.Icon
                                return (
                                  <div key={s.step} className="relative z-10 flex flex-col items-center gap-1.5 flex-1 text-center">
                                    <div
                                      className={cn(
                                        'size-7 rounded-full flex items-center justify-center border-2 transition-all duration-300',
                                        isDone
                                          ? 'bg-[#24963F] border-[#24963F] text-white shadow-xs'
                                          : isCurrent
                                            ? 'bg-[#E23744] border-[#E23744] text-white shadow-md shadow-[#E23744]/30 scale-110'
                                            : 'bg-card border-border text-muted-foreground/60'
                                      )}
                                    >
                                      <StepIcon className="size-3.5" />
                                    </div>
                                    <span
                                      className={cn(
                                        'text-[10px] font-bold tracking-wide',
                                        isCurrent
                                          ? 'text-[#E23744] dark:text-rose-400'
                                          : isDone
                                            ? 'text-[#24963F] dark:text-emerald-400'
                                            : 'text-muted-foreground/70'
                                      )}
                                    >
                                      {s.label}
                                    </span>
                                  </div>
                                )
                              })}
                            </div>
                          </div>

                          <OrderLiveTimingStrip
                            status={order.status}
                            nowMs={liveNowMs}
                            estimatedPrepMinutes={order.estimatedPrepMinutes}
                            cookingStartedAt={order.cookingStartedAt}
                            estimatedCompletionTime={order.estimatedCompletionTime}
                            preparedAt={order.preparedAt}
                            liveBatch={order.liveBatch}
                            defaultWindowSeconds={windowSeconds}
                            appendHref={!isServed ? `/menu?appendOrderId=${order.id}&table=${orderTableParam}` : undefined}
                          />
                        </div>

                        {/* Ordered Items Chips */}
                        <div className="flex flex-wrap items-center gap-1.5 px-4 pb-4">
                          {visibleItems.length > 0 ? (
                            <>
                              {visibleItems.map((item, idx) => (
                                <span
                                  key={`${item.id || item.name}-${idx}`}
                                  className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-muted/25 px-2.5 py-1 text-xs font-medium text-foreground"
                                >
                                  <span className="inline-flex items-center justify-center rounded-md bg-[#E23744]/10 px-1.5 py-0.5 font-mono text-[11px] font-extrabold text-[#E23744] dark:text-rose-400">
                                    {item.quantity}×
                                  </span>
                                  <span className="truncate max-w-[165px] font-semibold">{item.name}</span>
                                </span>
                              ))}
                              {extraItemsCount > 0 && (
                                <span className="rounded-xl bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
                                  +{extraItemsCount} more
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-xs text-muted-foreground">Dish items</span>
                          )}
                        </div>

                        {/* Bottom Action Bar */}
                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 bg-muted/20 px-4 py-3">
                          <div className="flex items-baseline gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                              Order Total
                            </span>
                            <span className="font-mono text-base sm:text-lg font-extrabold tracking-tight text-foreground">
                              ₹{Number(order.total || order.totalAmount || 0).toLocaleString('en-IN')}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => openBillForOrder(order)}
                              className="h-8.5 rounded-xl bg-[#24963F] hover:bg-[#1E7E34] px-3.5 text-xs font-extrabold text-white shadow-xs transition-all cursor-pointer gap-1.5"
                              title="Generate bill & pay for this order"
                            >
                              <Receipt className="size-3.5" />
                              <span>Bill &amp; Pay</span>
                            </Button>
                            {!isServed && (
                              <Link href={`/menu?appendOrderId=${order.id}&table=${orderTableParam}`}>
                                <Button
                                  size="sm"
                                  className="h-8.5 rounded-xl bg-[#E23744] hover:bg-[#CB202D] px-3.5 text-xs font-bold text-white shadow-xs transition-all cursor-pointer gap-1.5"
                                  title="Add dishes directly to this live order"
                                >
                                  <Plus className="size-3.5" />
                                  <span>Add on Live Order</span>
                                </Button>
                              </Link>
                            )}
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => openReceiptForOrder(order)}
                              className="h-8.5 rounded-xl border-border/80 bg-background px-3 text-xs font-semibold hover:bg-accent cursor-pointer gap-1.5"
                            >
                              <Receipt className="size-3.5 text-muted-foreground" />
                              <span>View Receipt</span>
                            </Button>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        ) : (
        <>
        {/* ── Order Section Header & Actions ── */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-lg sm:text-xl font-extrabold tracking-tight text-foreground flex items-center gap-2">
              <ShoppingBag className="size-5 text-[#E23744]" />
              <span>All Orders History</span>
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Live orders, settled bills &amp; official payment receipts synced directly with kitchen
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => loadData(false)}
              disabled={isRefreshing}
              className="gap-1.5 h-9 text-xs font-semibold rounded-xl cursor-pointer"
            >
              <RefreshCw className={cn('size-3.5', isRefreshing && 'animate-spin')} />
              <span>Refresh</span>
            </Button>
            <Link href="/menu">
              <Button
                variant="default"
                className="gap-1.5 h-9 font-bold rounded-xl bg-[#E23744] hover:bg-[#CB202D] text-white shadow-xs text-xs cursor-pointer"
              >
                <UtensilsCrossed className="size-3.5" />
                <span>Browse Menu</span>
              </Button>
            </Link>
          </div>
        </div>

        {/* ── Status Tabs Filter (Live Tracker vs All vs Queue vs Live vs Completed) ── */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          <button
            onClick={() => setStatusFilter('tracker')}
            className="px-3.5 py-1.5 rounded-full text-xs font-bold transition-all border flex items-center gap-1.5 cursor-pointer shrink-0 bg-[#E23744]/10 text-[#E23744] dark:text-rose-400 border-[#E23744]/30 hover:bg-[#E23744]/20"
          >
            <Flame className="size-3.5" />
            <span>Live Orders Tracker</span>
            {activeTrackerOrders.length > 0 && (
              <Badge className="h-4 px-1.5 text-[10px] bg-[#24963F] text-white font-extrabold">
                {activeTrackerOrders.length}
              </Badge>
            )}
          </button>
          <button
            onClick={() => setStatusFilter('all')}
            className={cn(
              'px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all border cursor-pointer shrink-0',
              statusFilter === 'all'
                ? 'bg-[#E23744] text-white border-[#E23744] shadow-xs'
                : 'bg-muted/40 text-muted-foreground border-border/60 hover:text-foreground'
            )}
          >
            All Orders ({orders.length})
          </button>
          <button
            onClick={() => setStatusFilter('queue')}
            className={cn(
              'px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all border flex items-center gap-1.5 cursor-pointer shrink-0',
              statusFilter === 'queue'
                ? 'bg-amber-500 text-black border-amber-500 shadow-xs font-bold'
                : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30 hover:bg-amber-500/20'
            )}
          >
            <span>Kitchen Queue</span>
            {queueCount > 0 && (
              <Badge className="h-4 px-1 text-[10px] bg-amber-500 text-black font-extrabold">
                {queueCount}
              </Badge>
            )}
          </button>
          <button
            onClick={() => setStatusFilter('live')}
            className={cn(
              'px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all border flex items-center gap-1.5 cursor-pointer shrink-0',
              statusFilter === 'live'
                ? 'bg-chart-4 text-white border-chart-4 shadow-xs font-bold'
                : 'bg-chart-4/10 text-chart-4 border-chart-4/30 hover:bg-chart-4/20'
            )}
          >
            <span>Live in Kitchen</span>
            {liveCount > 0 && (
              <Badge className="h-4 px-1 text-[10px] bg-chart-4 text-white font-extrabold animate-pulse">
                {liveCount}
              </Badge>
            )}
          </button>
          <button
            onClick={() => setStatusFilter('completed')}
            className={cn(
              'px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all border cursor-pointer shrink-0',
              statusFilter === 'completed'
                ? 'bg-[#24963F] text-white border-[#24963F] shadow-xs font-bold'
                : 'bg-muted/40 text-muted-foreground border-border/60 hover:text-foreground'
            )}
          >
            Served &amp; History
          </button>
        </div>

        {/* ── Orders Listing ── */}
        {initialLoading ? (
          <div className="space-y-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-36 w-full rounded-2xl shimmer border border-border/40" />
            ))}
          </div>
        ) : filteredOrders.length === 0 ? (
          <Card className="border-dashed border-2 border-border/80 bg-card/40 rounded-2xl">
            <CardContent className="flex flex-col items-center justify-center py-16 text-center">
              <div className="flex size-14 items-center justify-center rounded-full bg-muted/50 mb-3">
                <ShoppingBag className="size-7 stroke-1 text-muted-foreground" />
              </div>
              <h4 className="text-base font-semibold text-foreground">
                {statusFilter === 'queue'
                  ? 'No orders in queue right now'
                  : statusFilter === 'live'
                    ? 'No live orders cooking currently'
                    : 'No orders found'}
              </h4>
              <p className="text-xs text-muted-foreground max-w-sm mt-1 mb-5">
                {statusFilter === 'all'
                  ? "You haven't placed any dining or delivery orders yet. Explore our fresh menu to place an order!"
                  : 'Your orders will appear here automatically as their status updates in real time.'}
              </p>
              <Link href="/menu">
                <Button className="gap-2 font-bold rounded-xl bg-[#E23744] hover:bg-[#CB202D] text-white">
                  <UtensilsCrossed className="size-4" />
                  <span>Browse Menu &amp; Order</span>
                </Button>
              </Link>
            </CardContent>
          </Card>
        ) : (
          <div className="flex flex-col gap-4">
            {paginatedOrders.map((order: CustomerOrder) => {
              const badgeCfg = statusBadgeStyles[order.status] || {
                label: order.status,
                className: 'bg-muted text-muted-foreground border-border',
              }
              const orderDate = new Date(order.createdAt).toLocaleString('en-IN', {
                dateStyle: 'medium',
                timeStyle: 'short',
              })
              const paid = isOrderPaid(order)
              const statusLower = String(order.status || '').toLowerCase()
              const isCancelled = statusLower === 'cancelled' || statusLower === 'refunded'
              const isActiveAppendable = !paid && ['pending', 'confirmed', 'accepted', 'preparing', 'cooking', 'ready'].includes(statusLower)
              const orderTableParam = encodeURIComponent(order.tableNumber || '1')

              return (
                <Card
                  key={order.id}
                  className="overflow-hidden rounded-2xl border-border/75 bg-card hover:border-[#E23744]/35 transition-all shadow-sm"
                >
                  <CardHeader className="pb-3 border-b border-border/50 bg-muted/15">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={cn(
                          'flex size-10 items-center justify-center rounded-xl font-mono text-xs font-bold shrink-0',
                          paid
                            ? 'bg-[#24963F]/10 text-[#24963F] dark:text-emerald-400'
                            : 'bg-[#E23744]/10 text-[#E23744] dark:text-rose-400'
                        )}>
                          {paid ? <Receipt className="size-4.5" /> : '#'}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-extrabold text-sm tracking-tight text-foreground font-mono">
                              {order.orderNumber}
                            </span>
                            <Badge variant="outline" className="text-[10px] h-4.5 px-1.5 uppercase font-semibold">
                              {order.source || 'ONLINE'}
                            </Badge>
                            {order.tableNumber && (
                              <Badge variant="outline" className="text-[10px] h-4.5 px-1.5 font-semibold border-[#E23744]/25 bg-[#E23744]/8 text-[#E23744] dark:text-rose-400">
                                {String(order.tableNumber).toLowerCase().startsWith('table')
                                  ? order.tableNumber
                                  : `Table ${order.tableNumber}`}
                              </Badge>
                            )}
                          </div>
                          <span className="text-[11px] text-muted-foreground flex items-center gap-1 mt-0.5">
                            <Clock className="size-3" />
                            {orderDate}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        {isActiveAppendable && (
                          <Link href={`/menu?appendOrderId=${order.id}&table=${orderTableParam}`}>
                            <Button
                              size="sm"
                              className="h-7.5 rounded-xl text-xs font-bold gap-1 bg-[#E23744] hover:bg-[#CB202D] text-white cursor-pointer shadow-xs"
                              title="Add dishes to this running order"
                            >
                              <Plus className="size-3" />
                              <span>Add on Live Order</span>
                            </Button>
                          </Link>
                        )}
                        <Badge
                          variant="outline"
                          className={cn('text-xs font-bold px-2.5 py-0.5 rounded-full', badgeCfg.className)}
                        >
                          {badgeCfg.label}
                        </Badge>
                        <span className="text-base font-extrabold font-mono text-foreground">
                          ₹{Number(order.total || order.totalAmount || 0).toLocaleString('en-IN')}
                        </span>
                      </div>
                    </div>
                  </CardHeader>

                  <CardContent className="pt-3.5 pb-3.5 space-y-3">
                    {!isCancelled && !paid && (
                      <OrderLiveTimingStrip
                        status={order.status}
                        nowMs={liveNowMs}
                        estimatedPrepMinutes={order.estimatedPrepMinutes}
                        cookingStartedAt={order.cookingStartedAt}
                        estimatedCompletionTime={order.estimatedCompletionTime}
                        preparedAt={order.preparedAt}
                        liveBatch={order.liveBatch}
                        defaultWindowSeconds={windowSeconds}
                        appendHref={
                          isActiveAppendable
                            ? `/menu?appendOrderId=${order.id}&table=${orderTableParam}`
                            : undefined
                        }
                      />
                    )}
                    <div className="flex flex-col gap-2">
                      <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                        Ordered Items ({order.items?.length || 0})
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                        {order.items?.map((item) => (
                          <div
                            key={item.id}
                            className="flex items-center justify-between p-2.5 rounded-xl bg-muted/35 border border-border/50 text-xs"
                          >
                            <span className="font-semibold text-foreground truncate mr-2">
                              <span className="font-mono text-[#E23744] dark:text-rose-400 mr-1">
                                {item.quantity}×
                              </span>
                              {item.name}
                            </span>
                            <span className="font-mono font-semibold text-muted-foreground shrink-0">
                              ₹{Number(item.total || item.price * item.quantity || 0).toLocaleString('en-IN')}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </CardContent>

                  <CardFooter className="pt-3 pb-3 border-t border-border/50 bg-muted/15 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
                    <div className="flex flex-wrap items-center gap-2">
                      <span>Payment:</span>
                      {paid ? (
                        <Badge
                          variant="outline"
                          className="text-[11px] py-0.5 px-2 rounded-full border-[#24963F]/35 bg-[#24963F]/10 text-[#24963F] dark:text-emerald-400 font-bold gap-1"
                        >
                          <ShieldCheck className="size-3" />
                          Paid
                        </Badge>
                      ) : (
                        <Badge
                          variant="outline"
                          className="text-[11px] py-0.5 px-2 rounded-full border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400 font-semibold capitalize"
                        >
                          {order.paymentStatus || 'Pending'}
                        </Badge>
                      )}

                      {paid && order.receipt?.paymentMethod && (
                        <span className="text-[11px] font-semibold text-muted-foreground uppercase">
                          · {order.receipt.paymentMethod.replace(/_/g, ' ')}
                        </span>
                      )}
                      {paid && (order.receipt?.receiptNumber || order.billNumber) && (
                        <span className="text-[11px] font-mono text-muted-foreground hidden sm:inline">
                          · {order.receipt?.receiptNumber || order.billNumber}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {paid ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => openReceiptForOrder(order)}
                            className="h-8.5 rounded-xl bg-[#24963F] hover:bg-[#1E7E34] text-white px-3.5 text-xs font-extrabold shadow-xs cursor-pointer gap-1.5"
                          >
                            <Receipt className="size-3.5" />
                            <span>View Receipt</span>
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => openReceiptForOrder(order)}
                            className="h-8.5 rounded-xl border-border/80 bg-background px-3 text-xs font-semibold hover:bg-accent cursor-pointer gap-1.5"
                            title="Open receipt to print or save PDF"
                          >
                            <Printer className="size-3.5 text-muted-foreground" />
                            <span className="hidden sm:inline">Print</span>
                          </Button>
                          <Link href="/menu">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8.5 rounded-xl px-2.5 text-xs font-semibold text-[#E23744] hover:text-[#CB202D] hover:bg-[#E23744]/8 cursor-pointer gap-1"
                            >
                              <span>Reorder</span>
                              <ArrowRight className="size-3" />
                            </Button>
                          </Link>
                        </>
                      ) : !isCancelled ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => openBillForOrder(order)}
                            className="h-8.5 rounded-xl bg-[#24963F] hover:bg-[#1E7E34] text-white px-3.5 text-xs font-extrabold shadow-xs cursor-pointer gap-1.5"
                          >
                            <Receipt className="size-3.5" />
                            <span>Bill &amp; Pay</span>
                          </Button>
                          <Link href={`/menu?appendOrderId=${order.id}&table=${orderTableParam}`}>
                            <span className="text-[#E23744] hover:underline font-semibold cursor-pointer flex items-center gap-1 px-2">
                              Order More Dishes <ArrowRight className="size-3" />
                            </span>
                          </Link>
                        </>
                      ) : (
                        <Link href="/menu">
                          <span className="text-[#E23744] hover:underline font-semibold cursor-pointer flex items-center gap-1">
                            Browse Menu <ArrowRight className="size-3" />
                          </span>
                        </Link>
                      )}
                    </div>
                  </CardFooter>
                </Card>
              )
            })}

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-4 border-t border-border/60">
                <span className="text-xs text-muted-foreground">
                  Page {currentPage} of {totalPages}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="h-8 text-xs gap-1 cursor-pointer"
                  >
                    <ChevronLeft className="size-3.5" />
                    <span>Previous</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={currentPage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="h-8 text-xs gap-1 cursor-pointer"
                  >
                    <span>Next</span>
                    <ChevronRight className="size-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
        </>
        )}
      </div>

      {/* Official Paid Receipt Modal */}
      <CustomerReceiptModal
        open={showReceiptModal}
        onOpenChange={(open) => {
          setShowReceiptModal(open)
          if (!open) setReceiptOrder(null)
        }}
        order={receiptOrder}
      />

      {/* Digital Bill & Payment Modal for unpaid orders */}
      <CustomerBillModal
        open={showBillModal}
        onOpenChange={(open) => {
          setShowBillModal(open)
          if (!open) setBillTargetOrder(null)
        }}
        tableNumber={billTargetOrder?.tableNumber || 'Table 1'}
        tableOrders={billTargetOrder ? [billTargetOrder] : []}
        selectedOrderId={billTargetOrder?.id || null}
        defaultCustomerPhone={profile?.mobile || ''}
        defaultCustomerName={profile?.name || ''}
        onSuccess={() => {
          loadData(false)
        }}
      />

      {/* Song Playing Request (DJ Sync) Modal */}
      <SongRequestModal
        open={showSongModal}
        onOpenChange={setShowSongModal}
        tableNumber="Table 1"
        guestName={profile?.name || 'Customer'}
      />
    </div>
  )
}
