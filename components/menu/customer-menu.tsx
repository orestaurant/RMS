'use client'

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import Link from 'next/link'
import { useSearchParams, useRouter, usePathname } from 'next/navigation'
import {
  UtensilsCrossed,
  ShoppingBag,
  Search,
  Plus,
  Minus,
  Trash2,
  Lock,
  QrCode,
  CheckCircle2,
  Clock,
  ChefHat,
  ArrowRight,
  ArrowLeft,
  ChevronLeft,
  Flame,
  Leaf,
  X,
  AlertCircle,
  RefreshCw,
  Sparkles,
  ChevronRight,
  ShieldCheck,
  Star,
  Check,
  SlidersHorizontal,
  Edit3,
  Receipt,
  Car,
  MapPin,
  Navigation,
  Compass,
  ExternalLink,
  Music,
  Headphones,
  Crown,
  BellRing,
  Gift,
  Tag,
  Users,
  IndianRupee,
  Copy,
  Store,
} from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  CustomerLocationLock,
  CustomerLocationData,
  isValidCoord,
} from '@/components/orders/CustomerLocationLock'
import { CustomerBillModal } from '@/components/billing/customer-bill-modal'
import { SongRequestModal } from '@/components/customer/song-request-modal'
import { ThemeToggle } from '@/components/ui/theme-toggle'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  cn,
  findMatchingTable,
  formatTableLabel,
  formatUnavailableTableMessage,
  isTableAvailableStatus,
  normalizeTableLookupKey,
} from '@/lib/utils'
import { triggerNotificationFeedback } from '@/lib/sound-vibrate'
import { LiveBatchAddonBanner } from '@/components/orders/LiveBatchAddonBanner'
import {
  OrderLiveTimingStrip,
  isLiveOrderAddonAvailable,
  useLiveTimerTick,
} from '@/components/orders/order-live-timing-strip'

export interface CustomerMenuItem {
  id: string
  name: string
  description?: string
  categoryId: string
  restaurantId?: string
  category: string
  price: number
  image?: string
  isVeg?: boolean
  isVegan?: boolean
  isSpicy?: boolean
  spiceLevel?: number
  isAvailable: boolean
  missingIngredients?: string[]
  maxServings?: number | null
  prepTime?: number
  rating?: number
}

export interface ItemCustomization {
  spiceLevel: 'Mild' | 'Medium' | 'Spicy' | 'Extra Spicy'
  vegPreference: 'Veg' | 'Non-Veg'
  sauces: string[]
  cheese: string
  cheeseCost: number
  specialNote?: string
}

export interface CartItem {
  cartKey: string
  menuItem: CustomerMenuItem
  quantity: number
  unitPrice: number
  customization?: ItemCustomization
  specialInstructions?: string
}

export function generateCartKey(itemId: string, cust?: ItemCustomization): string {
  if (!cust) return itemId
  const saucesKey = (cust.sauces || []).slice().sort().join('-')
  return `${itemId}_${cust.spiceLevel || 'Med'}_${cust.vegPreference || 'Veg'}_${cust.cheese || 'NoCheese'}_${saucesKey}`
}

export const SPICE_OPTIONS = [
  { id: 'Mild', label: 'Mild', desc: 'No red chilli, kid-friendly' },
  { id: 'Medium', label: 'Medium', desc: 'Balanced traditional spices' },
  { id: 'Spicy', label: 'Spicy', desc: 'Extra green chillies 🔥' },
  { id: 'Extra Spicy', label: 'Extra Spicy', desc: 'Fiery hot chef special 🔥🔥' },
] as const

export const SAUCE_OPTIONS = [
  { id: 'Mint Chutney', label: 'Mint Chutney', desc: 'Fresh pudina & curd dip' },
  { id: 'Garlic Mayo', label: 'Garlic Mayo Dip', desc: 'Creamy garlic dip' },
  { id: 'Sweet Saunth', label: 'Sweet Saunth', desc: 'Tangy tamarind chutney' },
  { id: 'Schezwan Dip', label: 'Schezwan Dip', desc: 'Spicy chilli dipping sauce' },
  { id: 'Tomato Ketchup', label: 'Tomato Ketchup', desc: 'Classic condiment' },
]

export const CHEESE_OPTIONS = [
  { id: 'No Extra Cheese', label: 'No Extra Cheese', cost: 0 },
  { id: 'Cheese Slice', label: 'Cheese Slice (+₹20)', cost: 20 },
  { id: 'Extra Amul Cheese', label: 'Extra Amul Grated Cheese (+₹30)', cost: 30 },
  { id: 'Mozzarella Cheese Burst', label: 'Mozzarella Cheese Burst (+₹45)', cost: 45 },
]

interface OrderConfirmationData {
  id: string
  orderNumber: string
  tableNumber: string
  status: string
  subtotal: number
  taxAmount: number
  totalAmount: number
  itemsCount: number
  createdAt: string
  items?: Array<{ name: string; quantity: number; price: number }>
}

export const LIFECYCLE_STEPS = [
  { step: 1, label: 'Order Placed', shortLabel: 'Placed', icon: ShoppingBag },
  { step: 2, label: 'Accepted by Waiter', shortLabel: 'Accepted', icon: CheckCircle2 },
  { step: 3, label: 'Preparing in Kitchen', shortLabel: 'Preparing', icon: Flame },
  { step: 4, label: 'Ready to Serve', shortLabel: 'Ready', icon: ChefHat },
  { step: 5, label: 'Served', shortLabel: 'Served', icon: UtensilsCrossed },
]

export function getOrderLifecycleInfo(status: string) {
  const s = String(status || '').toLowerCase().trim()
  if (s === 'served' || s === 'completed') {
    return {
      step: 5,
      label: 'Served',
      badgeColor: 'border-sky-500/40 bg-sky-500/10 text-sky-500',
      description: 'Your food has been served to your table. Enjoy your meal!',
    }
  }
  if (s === 'ready') {
    return {
      step: 4,
      label: 'Ready to Serve',
      badgeColor: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500',
      description: 'Dishes are freshly prepared & ready for table serving!',
    }
  }
  if (s === 'preparing' || s === 'cooking') {
    return {
      step: 3,
      label: 'Preparing in Kitchen',
      badgeColor: 'border-chart-4/40 bg-chart-4/10 text-chart-4',
      description: 'Chef is actively cooking your fresh dishes in the kitchen.',
    }
  }
  if (s === 'accepted' || s === 'confirmed') {
    return {
      step: 2,
      label: 'Accepted by Waiter',
      badgeColor: 'border-primary/40 bg-primary/10 text-primary',
      description: 'Waiter has verified and accepted your order. Routed to kitchen queue.',
    }
  }
  return {
    step: 1,
    label: 'Order Placed',
    badgeColor: 'border-warning/40 bg-warning/10 text-warning',
    description: 'Order placed from table. Waiting for waiter to confirm & accept.',
  }
}

const NON_VEG_NAME_REGEX = /chicken|mutton|fish|egg|prawn|meat|lamb|beef|pork|seafood/i

function normalizeDietaryParam(value: string | null): 'all' | 'veg' | 'non-veg' {
  const v = (value || '').toLowerCase().trim()
  if (v === 'veg') return 'veg'
  if (v === 'non-veg' || v === 'nonveg') return 'non-veg'
  return 'all'
}

export function CustomerMenu() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()

  const urlSearch = searchParams?.get('search') || searchParams?.get('q') || ''
  const urlDishId = searchParams?.get('dishId') || ''
  const urlCategory = searchParams?.get('category') || 'all'
  const urlDietary = normalizeDietaryParam(searchParams?.get('dietary') ?? null)
  const urlRestaurantId = searchParams?.get('restaurantId') || ''
  const urlView = searchParams?.get('view') || ''
  const urlPartyParam = searchParams?.get('party') || ''
  const urlAppendOrderId = searchParams?.get('appendOrderId') || ''

  // 1. Table Number State & Persistence
  const [tableNumber, setTableNumber] = useState<string>('')
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null)
  const [isTableLocked, setIsTableLocked] = useState<boolean>(false)
  const [showTableModal, setShowTableModal] = useState<boolean>(false)
  const [showCartTablePicker, setShowCartTablePicker] = useState<boolean>(false)
  const [manualTableInput, setManualTableInput] = useState<string>('')
  const [liveTables, setLiveTables] = useState<
    Array<{
      id: string
      restaurantId?: string
      tableNumber: string
      capacity: number
      section: string
      rawSection?: string
      status: string
      assignedToMe?: boolean
      assignedEntryId?: string
    }>
  >([])
  const [tablesLoading, setTablesLoading] = useState<boolean>(true)
  const [tableSelectionError, setTableSelectionError] = useState<string | null>(null)
  const [sessionOrderTables, setSessionOrderTables] = useState<
    Array<{ key: string; placedAt: number }>
  >(() => {
    if (typeof window === 'undefined') return []
    try {
      const raw = sessionStorage.getItem('rms_session_order_tables')
      if (!raw) return []
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) return []
      const cutoff = Date.now() - 12 * 60 * 60 * 1000
      return parsed.filter(
        (x: any) => x?.key && typeof x?.placedAt === 'number' && x.placedAt > cutoff
      )
    } catch {
      return []
    }
  })

  // 1b. Order Mode & Highway Drive-In Delivery State
  const [orderMode, setOrderMode] = useState<'dine_in' | 'drive_in'>('dine_in')
  const [isDriveInModalOpen, setIsDriveInModalOpen] = useState<boolean>(false)
  const [locationData, setLocationData] = useState<CustomerLocationData>({
    isLocationLocked: false,
    vehicleName: '',
    vehicleNumber: '',
    landmarkNote: '',
    customerLat: null,
    customerLng: null,
    locationAccuracy: null,
    locationCapturedAt: null,
  })

  // 2. Data State
  const [menuItems, setMenuItems] = useState<CustomerMenuItem[]>([])
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([])
  const [activeRestaurant, setActiveRestaurant] = useState<{
    id: string
    name: string
    cuisineType?: string | null
    address?: string | null
    logoUrl?: string | null
  } | null>(null)
  const [availableRestaurants, setAvailableRestaurants] = useState<
    Array<{
      id: string
      name: string
      cuisineType?: string | null
      address?: string | null
      logoUrl?: string | null
      dishCount?: number
    }>
  >([])
  const [showAllDishesWithoutRest, setShowAllDishesWithoutRest] = useState<boolean>(false)
  const [loading, setLoading] = useState<boolean>(true)
  const [fetchError, setFetchError] = useState<string | null>(null)

  // 2b. Explore Discovery State (Restaurants + Popular Dishes + Read-Only Dish Details Modal)
  const [exploreRestaurants, setExploreRestaurants] = useState<
    Array<{
      id: string
      name: string
      slug?: string
      cuisineType?: string | null
      address?: string | null
      description?: string | null
      logoUrl?: string | null
      bannerUrl?: string | null
      dishCount?: number
    }>
  >([])
  const [exploreDishes, setExploreDishes] = useState<
    Array<
      CustomerMenuItem & {
        restaurantName?: string
        restaurantSlug?: string
        allergens?: string
        orderCount?: number
      }
    >
  >([])
  const [exploreLoading, setExploreLoading] = useState<boolean>(false)
  const [exploreError, setExploreError] = useState<string | null>(null)
  const [explorePage, setExplorePage] = useState<number>(1)
  const [exploreHasMore, setExploreHasMore] = useState<boolean>(false)
  const [exploreTotalRestaurants, setExploreTotalRestaurants] = useState<number>(0)
  const [detailDish, setDetailDish] = useState<
    | (CustomerMenuItem & {
        restaurantName?: string
        restaurantSlug?: string
        allergens?: string
        orderCount?: number
      })
    | null
  >(null)
  const [singleRestAutoMenu, setSingleRestAutoMenu] = useState<boolean>(false)

  // 3. Table Orders & Live Queue State
  const [tableOrders, setTableOrders] = useState<any[]>([])
  const [showOrdersModal, setShowOrdersModal] = useState<boolean>(false)
  const [showBillModal, setShowBillModal] = useState<boolean>(false)
  const [selectedOrderIdForBill, setSelectedOrderIdForBill] = useState<string | null>(null)
  const [showSongModal, setShowSongModal] = useState<boolean>(false)

  // 3b. Party Group (Host Limit & QR Split) State
  const [partyGroup, setPartyGroup] = useState<any>(null)
  const [partyMemberId, setPartyMemberId] = useState<string>('')
  const [partyMemberName, setPartyMemberName] = useState<string>('')
  const [showPartyModal, setShowPartyModal] = useState<boolean>(false)
  const [partyModalTab, setPartyModalTab] = useState<'host' | 'join' | 'qr'>('host')
  const [partyHostName, setPartyHostName] = useState<string>('')
  const [partyHostPhone, setPartyHostPhone] = useState<string>('')
  const [partyLimitInput, setPartyLimitInput] = useState<string>('200')
  const [partyGuestCount, setPartyGuestCount] = useState<string>('10')
  const [partyLimitType, setPartyLimitType] = useState<'soft' | 'hard'>('soft')
  const [partyBillingMode, setPartyBillingMode] = useState<'host_limit' | 'self_pay'>('host_limit')
  const [partyJoinName, setPartyJoinName] = useState<string>('')
  const [partyJoinPhone, setPartyJoinPhone] = useState<string>('')
  const [partyActionLoading, setPartyActionLoading] = useState<boolean>(false)
  const [partyError, setPartyError] = useState<string | null>(null)
  const [partyLinkCopied, setPartyLinkCopied] = useState<boolean>(false)
  const [isEditingPartyLimit, setIsEditingPartyLimit] = useState<boolean>(false)
  const [editPartyLimitInput, setEditPartyLimitInput] = useState<string>('200')
  const [editPartyGuestCount, setEditPartyGuestCount] = useState<string>('10')
  const [editPartyLimitType, setEditPartyLimitType] = useState<'soft' | 'hard'>('soft')

  // 3c. Table Waitlist State (when tables are full or customer opts to queue)
  const [waitlistEntry, setWaitlistEntry] = useState<{
    id: string
    ticketNumber: string
    restaurantId: string
    customerId?: string
    customerName: string
    customerPhone: string
    partySize: number
    preferredTable?: string
    status: string
    offeredTableId?: string
    offeredTableNumber?: string
    assignedTableId?: string
    assignedTableNumber?: string
    autoAssigned?: boolean
    notificationMessage?: string
    notifiedAt?: string
    assignedAt?: string
  } | null>(null)
  const [assignedWaitlistInfo, setAssignedWaitlistInfo] = useState<{
    entryId: string
    tableId?: string
    tableNumber: string
    message: string
  } | null>(null)
  const [waitlistNotificationBanner, setWaitlistNotificationBanner] = useState<{
    entryId: string
    tableNumber: string
    message: string
  } | null>(null)
  const [waitlistRestaurantId, setWaitlistRestaurantId] = useState<string>('')
  const [waitlistPosition, setWaitlistPosition] = useState<number | null>(null)
  const [waitlistTotal, setWaitlistTotal] = useState<number>(0)
  const [waitlistEtaMins, setWaitlistEtaMins] = useState<number>(30)
  const [waitlistEtaLabel, setWaitlistEtaLabel] = useState<string>('30–60 minutes')
  const [waitlistAvailableTables, setWaitlistAvailableTables] = useState<number | null>(null)
  const [showWaitlistForm, setShowWaitlistForm] = useState<boolean>(false)
  const [waitlistName, setWaitlistName] = useState<string>('')
  const [waitlistPhone, setWaitlistPhone] = useState<string>('')
  const [waitlistPartySize, setWaitlistPartySize] = useState<string>('2')
  const [waitlistTableNumber, setWaitlistTableNumber] = useState<string>('')
  const [waitlistLoading, setWaitlistLoading] = useState<boolean>(false)
  const [waitlistError, setWaitlistError] = useState<string | null>(null)

  const lastSyncedCustomerIdRef = useRef<string | null>(null)
  const waitlistEntryRef = useRef(waitlistEntry)
  waitlistEntryRef.current = waitlistEntry
  const tableNumberRef = useRef(tableNumber)
  tableNumberRef.current = tableNumber
  const showWaitlistFormRef = useRef(showWaitlistForm)
  showWaitlistFormRef.current = showWaitlistForm
  const customerAuthIdRef = useRef<string | null>(null)
  const lastNotifiedAssignmentKeyRef = useRef<string | null>(null)
  const appliedAssignmentKeyRef = useRef<string | null>(null)
  const autoClaimedLegacyIdsRef = useRef<Set<string>>(new Set())
  const lastAppliedUrlTableRef = useRef<string | null>(null)
  const initializedTableFromStorageRef = useRef<boolean>(false)
  const initialGuestWaitlistTriggeredRef = useRef<boolean>(false)
  const [authCheckDone, setAuthCheckDone] = useState<boolean>(false)
  const [waitlistCheckDone, setWaitlistCheckDone] = useState<boolean>(false)
  const [partyCheckedTarget, setPartyCheckedTarget] = useState<string>('')

  // Append Mode State (Attach dishes to active running live order)
  const [isAppendMode, setIsAppendMode] = useState<boolean>(false)
  const [appendTargetOrder, setAppendTargetOrder] = useState<any | null>(null)

  // Real-time tick for live dish preparation countdown timers (matches Live Order Tracker)
  const [serverTimeDelta, setServerTimeDelta] = useState<number>(0)
  const [liveWindowSeconds, setLiveWindowSeconds] = useState<number>(20)
  const liveNow = useLiveTimerTick(
    showOrdersModal
      ? tableOrders
      : isAppendMode && appendTargetOrder
        ? [appendTargetOrder]
        : [],
    serverTimeDelta,
    liveWindowSeconds
  )

  // 4. Filters & Pagination State (initialized directly from URL search params)
  const [selectedCategory, setSelectedCategory] = useState<string>(urlCategory)
  const [searchQuery, setSearchQuery] = useState<string>(urlSearch)
  const [selectedDishId, setSelectedDishId] = useState<string>(urlDishId)
  const [dietaryFilter, setDietaryFilter] = useState<'all' | 'veg' | 'non-veg'>(urlDietary)
  const [currentPage, setCurrentPage] = useState<number>(1)
  const [itemsPerPage, setItemsPerPage] = useState<number>(8)

  // Keep filter state synchronized when navigating via URL (e.g. CustomerTopSearch or Back/Forward)
  const urlFilterKey = `${urlSearch}::${urlDishId}::${urlCategory}::${urlDietary}`
  const prevUrlFilterKeyRef = useRef<string>(urlFilterKey)
  useEffect(() => {
    if (prevUrlFilterKeyRef.current !== urlFilterKey) {
      prevUrlFilterKeyRef.current = urlFilterKey
      setSearchQuery(urlSearch)
      setSelectedDishId(urlDishId)
      setSelectedCategory(urlCategory)
      setDietaryFilter(urlDietary)
    }
  }, [urlFilterKey, urlSearch, urlDishId, urlCategory, urlDietary])

  // Resolve category name in URL (e.g. ?category=Starters) to its category ID once categories load
  useEffect(() => {
    if (selectedCategory === 'all' || categories.length === 0) return
    const alreadyMatchesId = categories.some((c) => c.id === selectedCategory)
    if (alreadyMatchesId) return
    const matchedByName = categories.find(
      (c) => c.name.toLowerCase() === selectedCategory.toLowerCase()
    )
    if (matchedByName) {
      setSelectedCategory(matchedByName.id)
    }
  }, [categories, selectedCategory])

  // Strip search/filter query params from URL while preserving table, mode & order params
  const clearUrlFilters = useCallback(
    (includeCategoryAndDietary: boolean) => {
      const nextParams = new URLSearchParams(searchParams?.toString() || '')
      nextParams.delete('search')
      nextParams.delete('q')
      nextParams.delete('dishId')
      if (includeCategoryAndDietary) {
        nextParams.delete('category')
        nextParams.delete('dietary')
      }
      const nextQuery = nextParams.toString()
      prevUrlFilterKeyRef.current = `::::${includeCategoryAndDietary ? 'all' : urlCategory}::${includeCategoryAndDietary ? 'all' : urlDietary}`
      router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false })
    },
    [pathname, router, searchParams, urlCategory, urlDietary]
  )

  const handleClearSearch = useCallback(() => {
    setSearchQuery('')
    setSelectedDishId('')
    clearUrlFilters(false)
  }, [clearUrlFilters])

  const handleResetAllFilters = useCallback(() => {
    setSearchQuery('')
    setSelectedDishId('')
    setSelectedCategory('all')
    setDietaryFilter('all')
    clearUrlFilters(true)
  }, [clearUrlFilters])

  const handleOpenRestaurantMenu = useCallback(
    (targetRestaurantId: string, focusDishId?: string) => {
      const nextParams = new URLSearchParams(searchParams?.toString() || '')
      nextParams.delete('view')
      nextParams.delete('search')
      nextParams.delete('q')
      nextParams.set('restaurantId', targetRestaurantId)
      if (focusDishId) {
        nextParams.set('dishId', focusDishId)
      } else {
        nextParams.delete('dishId')
        setSelectedDishId('')
      }
      setSearchQuery('')
      setShowAllDishesWithoutRest(false)
      setDetailDish(null)
      router.push(`${pathname}?${nextParams.toString()}`)
    },
    [pathname, router, searchParams]
  )

  const handleClearRestaurantFilter = useCallback(() => {
    const nextParams = new URLSearchParams(searchParams?.toString() || '')
    nextParams.delete('restaurantId')
    nextParams.delete('dishId')
    nextParams.delete('search')
    nextParams.delete('q')
    nextParams.set('view', 'explore')
    setSelectedDishId('')
    setSearchQuery('')
    setShowAllDishesWithoutRest(false)
    setSingleRestAutoMenu(false)
    setDetailDish(null)
    const nextQuery = nextParams.toString()
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false })
  }, [pathname, router, searchParams])

  // 5. Cart & Drawer State
  const [cart, setCart] = useState<{ [cartKey: string]: CartItem }>({})
  const [isCartOpen, setIsCartOpen] = useState<boolean>(false)
  const [orderNotes, setOrderNotes] = useState<string>('')
  const [customerWhatsappPhone, setCustomerWhatsappPhone] = useState<string>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('rms_customer_phone') || '' : ''
  )
  const [submitting, setSubmitting] = useState<boolean>(false)
  const [orderError, setOrderError] = useState<string | null>(null)

  // Coupon & Review Discount State
  const [couponInput, setCouponInput] = useState<string>('')
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(null)
  const [appliedCouponPercent, setAppliedCouponPercent] = useState<number>(0)
  const [appliedCouponMinOrder, setAppliedCouponMinOrder] = useState<number>(0)
  const [couponMessage, setCouponMessage] = useState<string | null>(null)
  const [couponError, setCouponError] = useState<string | null>(null)
  const [validatingCoupon, setValidatingCoupon] = useState<boolean>(false)
  const [savedReviewCoupon, setSavedReviewCoupon] = useState<string | null>(null)
  const [customerAuth, setCustomerAuth] = useState<{
    id: string
    name: string
    mobile?: string
    isFirstOrder: boolean
    totalOrders: number
    hasSubmittedReview: boolean
    reviewDiscountCode: string | null
    reviewDiscountClaimed: boolean
  } | null>(null)
  customerAuthIdRef.current = customerAuth?.id || null

  // Fetch & sync customer profile and default coupon eligibility with server state
  const refreshCustomerAuth = useCallback(async () => {
    try {
      const res = await fetch('/api/customer/auth/me', { cache: 'no-store' })
      const data = await res.json().catch(() => null)
      if (!data?.success || !data?.customer) {
        if (res.status === 401) {
          lastSyncedCustomerIdRef.current = 'guest'
          if (waitlistEntryRef.current?.customerId) {
            setWaitlistEntry(null)
            setWaitlistPosition(null)
            try {
              sessionStorage.removeItem('rms_waitlist_entry_tab')
            } catch { }
          }
        }
        return
      }

      const cust = data.customer
      setCustomerAuth(cust)
      customerAuthIdRef.current = cust.id
      if (cust.mobile) {
        setCustomerWhatsappPhone((prev) => prev || cust.mobile)
      }

      if (cust.isFirstOrder) {
        setCouponInput((prev) => prev || 'FIRST15')
        return
      }

      // Customer already has at least one placed order: never prefill or keep FIRST15 active
      setAppliedCoupon((prev) => (prev === 'FIRST15' ? null : prev))

      if (cust.reviewDiscountCode && !cust.reviewDiscountClaimed) {
        setSavedReviewCoupon(cust.reviewDiscountCode)
        setCouponInput((prev) =>
          !prev || prev.trim().toUpperCase() === 'FIRST15' ? cust.reviewDiscountCode : prev
        )
      } else {
        setSavedReviewCoupon(null)
        setCouponInput((prev) => (prev.trim().toUpperCase() === 'FIRST15' ? '' : prev))
        if (cust.reviewDiscountClaimed) {
          try {
            localStorage.removeItem('resto_saved_coupon')
          } catch { }
        }
      }
    } catch {
      // Ignore transient auth check failures on public menu
    } finally {
      setAuthCheckDone(true)
    }
  }, [])

  // Auto-detect customer profile & saved review discount coupon from localStorage/session
  useEffect(() => {
    try {
      const saved = localStorage.getItem('resto_saved_coupon')
      if (saved) {
        if (saved.trim().toUpperCase() === 'FIRST15') {
          localStorage.removeItem('resto_saved_coupon')
        } else {
          setSavedReviewCoupon(saved)
          setCouponInput(saved)
        }
      }
    } catch (e) { }

    refreshCustomerAuth()
  }, [refreshCustomerAuth])

  // Re-verify first-order status when cart opens while marked eligible (handles multi-tab orders)
  useEffect(() => {
    if (isCartOpen && customerAuth?.isFirstOrder) {
      refreshCustomerAuth()
    }
  }, [isCartOpen, customerAuth?.isFirstOrder, refreshCustomerAuth])

  // 5b. Customization Modal State
  const [customizingItem, setCustomizingItem] = useState<CustomerMenuItem | null>(null)
  const [editingCartKey, setEditingCartKey] = useState<string | null>(null)
  const [draftSpice, setDraftSpice] = useState<'Mild' | 'Medium' | 'Spicy' | 'Extra Spicy'>('Medium')
  const [draftVeg, setDraftVeg] = useState<'Veg' | 'Non-Veg'>('Veg')
  const [draftSauces, setDraftSauces] = useState<string[]>([])
  const [draftCheese, setDraftCheese] = useState<string>('No Extra Cheese')
  const [draftCheeseCost, setDraftCheeseCost] = useState<number>(0)
  const [draftSpecialNote, setDraftSpecialNote] = useState<string>('')

  // 6. Order Confirmation State
  const [confirmedOrder, setConfirmedOrder] = useState<OrderConfirmationData | null>(null)
  const [liveStatus, setLiveStatus] = useState<string>('pending')

  // Initialize and persist table number / drive-in vehicle info from searchParams or localStorage
  useEffect(() => {
    const urlTable = searchParams?.get('table') || searchParams?.get('tableNumber')
    const urlMode = searchParams?.get('mode') || searchParams?.get('orderType')
    const urlVehicleName = searchParams?.get('car') || searchParams?.get('vehicleName')
    const urlVehicle = searchParams?.get('vehicle') || searchParams?.get('vehicleNumber')
    const urlLandmark = searchParams?.get('landmark') || searchParams?.get('spot')
    const isDriveInParam =
      urlMode === 'drive_in' ||
      urlMode === 'car' ||
      searchParams?.get('drive_in') === 'true' ||
      Boolean(urlVehicle) ||
      Boolean(urlVehicleName)

    let initialMode: 'dine_in' | 'drive_in' = 'dine_in'
    if (urlTable && urlTable.trim()) {
      // Table in URL (e.g. ?table=1 from QR code) always defaults to Dine-In
      initialMode = 'dine_in'
      if (typeof window !== 'undefined') {
        localStorage.setItem('rms_customer_order_mode', 'dine_in')
      }
    } else if (isDriveInParam) {
      initialMode = 'drive_in'
    } else if (typeof window !== 'undefined') {
      const savedMode = localStorage.getItem('rms_customer_order_mode')
      if (savedMode === 'drive_in') {
        initialMode = 'drive_in'
      }
    }
    setOrderMode(initialMode)

    if (typeof window !== 'undefined') {
      try {
        const savedLoc = localStorage.getItem('rms_customer_location')
        if (savedLoc) {
          const parsed = JSON.parse(savedLoc)
          setLocationData((prev) => ({
            ...prev,
            ...parsed,
            // Pre-order customer spot setup must always stay editable
            isLocationLocked: false,
            vehicleName: urlVehicleName ? String(urlVehicleName).trim() : parsed.vehicleName || '',
            vehicleNumber: urlVehicle ? String(urlVehicle).trim().toUpperCase() : parsed.vehicleNumber || '',
            landmarkNote: urlLandmark ? String(urlLandmark).trim() : parsed.landmarkNote || '',
          }))
        } else if (urlVehicleName || urlVehicle || urlLandmark) {
          setLocationData((prev) => ({
            ...prev,
            isLocationLocked: false,
            vehicleName: urlVehicleName ? String(urlVehicleName).trim() : '',
            vehicleNumber: urlVehicle ? String(urlVehicle).trim().toUpperCase() : '',
            landmarkNote: urlLandmark ? String(urlLandmark).trim() : '',
          }))
        }
      } catch (e) {
        // ignore
      }
    }

    const savedTable = typeof window !== 'undefined' ? localStorage.getItem('rms_customer_table') : null
    const cleanUrlTable = urlTable ? urlTable.trim() : ''

    if (cleanUrlTable) {
      if (lastAppliedUrlTableRef.current !== cleanUrlTable) {
        lastAppliedUrlTableRef.current = cleanUrlTable
        initializedTableFromStorageRef.current = true
        setTableNumber(cleanUrlTable)
        setIsTableLocked(true)
        localStorage.setItem('rms_customer_table', cleanUrlTable)
      }
    } else if (!initializedTableFromStorageRef.current && savedTable && savedTable.trim()) {
      initializedTableFromStorageRef.current = true
      setTableNumber(savedTable.trim())
      setIsTableLocked(true)
    } else {
      initializedTableFromStorageRef.current = true
    }
  }, [searchParams])

  const isExploreView = useMemo(() => {
    if (urlView === 'explore') return true
    if (urlRestaurantId || showAllDishesWithoutRest || urlPartyParam || urlAppendOrderId) {
      return false
    }
    if (singleRestAutoMenu) return false
    if (urlDishId) return false
    return true
  }, [
    urlView,
    urlRestaurantId,
    showAllDishesWithoutRest,
    urlPartyParam,
    urlAppendOrderId,
    singleRestAutoMenu,
    urlDishId,
  ])

  const loadExploreAbortRef = useRef<AbortController | null>(null)

  const loadExploreData = useCallback(
    async (pageToLoad = 1, append = false) => {
      loadExploreAbortRef.current?.abort()
      const controller = new AbortController()
      loadExploreAbortRef.current = controller

      try {
        setExploreLoading(true)
        setExploreError(null)

        const params = new URLSearchParams()
        params.set('mode', 'explore')
        params.set('page', String(pageToLoad))
        params.set('limit', '24')
        params.set('popularLimit', '12')
        if (searchQuery.trim()) {
          params.set('q', searchQuery.trim())
        }
        if (dietaryFilter === 'veg' || dietaryFilter === 'non-veg') {
          params.set('dietary', dietaryFilter)
        }
        if (selectedCategory && selectedCategory !== 'all') {
          params.set('category', selectedCategory)
        }
        if (urlDishId && urlView === 'explore') {
          params.set('dishId', urlDishId)
        }

        const res = await fetch(`/api/customer/search?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        })
        const json = await res.json().catch(() => null)
        if (controller.signal.aborted) return

        if (!res.ok || !json?.success || !json?.data) {
          throw new Error(json?.error || json?.message || 'Failed to load restaurants')
        }

        const nextRestaurants = Array.isArray(json.data.restaurants) ? json.data.restaurants : []
        const nextDishes = Array.isArray(json.data.popularDishes)
          ? json.data.popularDishes
          : Array.isArray(json.data.dishes)
            ? json.data.dishes
            : []
        const meta = json.data.meta || {}
        const totalRests = typeof meta.totalRestaurants === 'number' ? meta.totalRestaurants : nextRestaurants.length

        // If single-restaurant workspace visited /menu directly (not via Find), open its menu seamlessly
        if (
          urlView !== 'explore' &&
          !urlRestaurantId &&
          !searchQuery.trim() &&
          pageToLoad === 1 &&
          totalRests === 1 &&
          nextRestaurants[0]?.id
        ) {
          setAvailableRestaurants(nextRestaurants)
          setSingleRestAutoMenu(true)
          return
        }

        setExploreRestaurants((prev) => (append ? [...prev, ...nextRestaurants] : nextRestaurants))
        if (!append) {
          setAvailableRestaurants(nextRestaurants)
        }
        setExploreDishes(nextDishes)
        setExplorePage(pageToLoad)
        setExploreTotalRestaurants(totalRests)
        setExploreHasMore(Boolean(meta.hasMoreRestaurants))
        setLoading(false)

        if (urlDishId && urlView === 'explore') {
          const matchedDetail =
            json.data.selectedDish || nextDishes.find((d: any) => d.id === urlDishId) || null
          if (matchedDetail) {
            setDetailDish(matchedDetail)
          }
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return
        console.error('Error loading explore discovery:', err)
        setExploreError(err?.message || 'Failed to load restaurants and popular dishes')
      } finally {
        if (loadExploreAbortRef.current === controller) {
          setExploreLoading(false)
        }
      }
    },
    [searchQuery, dietaryFilter, selectedCategory, urlDishId, urlView, urlRestaurantId]
  )

  const loadMenuAbortRef = useRef<AbortController | null>(null)

  // Fetch Menu Items & Categories (scoped to urlRestaurantId when present)
  const loadMenu = useCallback(async () => {
    loadMenuAbortRef.current?.abort()
    const controller = new AbortController()
    loadMenuAbortRef.current = controller

    try {
      setLoading(true)
      setFetchError(null)

      const restQuery = urlRestaurantId
        ? `?restaurantId=${encodeURIComponent(urlRestaurantId)}`
        : ''

      const requests: Promise<Response>[] = [
        fetch(`/api/menu/items${restQuery}`, { cache: 'no-store', signal: controller.signal }),
        fetch(`/api/menu/categories${restQuery}`, { cache: 'no-store', signal: controller.signal }),
        fetch(
          urlRestaurantId
            ? `/api/restaurants?id=${encodeURIComponent(urlRestaurantId)}`
            : '/api/restaurants',
          { cache: 'no-store', signal: controller.signal }
        ),
      ]

      const [itemsRes, catRes, restRes] = await Promise.all(requests)
      if (controller.signal.aborted) return

      const itemsJson = await itemsRes.json()
      const catJson = await catRes.json()
      if (restRes) {
        const restJson = await restRes.json().catch(() => null)
        if (urlRestaurantId) {
          if (restJson?.success && restJson.data) {
            setActiveRestaurant(restJson.data)
          } else {
            setActiveRestaurant(null)
          }
        } else if (restJson?.success && Array.isArray(restJson.data)) {
          setAvailableRestaurants(restJson.data)
          setActiveRestaurant(restJson.data.length === 1 ? restJson.data[0] : null)
        } else {
          setActiveRestaurant(null)
        }
      } else {
        setActiveRestaurant(null)
      }

      if (itemsJson.success && Array.isArray(itemsJson.data)) {
        // Display all restaurant menu items (including out-of-stock dishes so customers see ingredient availability)
        const restaurantItems = itemsJson.data.filter(
          (item: CustomerMenuItem) =>
            (item.category || '').toLowerCase().trim() !== 'inventory' &&
            !/^sku:\s*[^\s|]+\s*\|/i.test(item.description || '') &&
            (item as any).source !== 'inventory'
        )
        setMenuItems(restaurantItems)
      } else {
        throw new Error(itemsJson.message || 'Failed to load menu items')
      }

      if (catJson.success && Array.isArray(catJson.data)) {
        const cleanCategories = catJson.data.filter(
          (cat: any) => (cat.name || '').toLowerCase().trim() !== 'inventory'
        )
        setCategories(cleanCategories)
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return
      console.error('Error loading menu:', err)
      setFetchError(err.message || 'Failed to connect to menu server')
    } finally {
      if (loadMenuAbortRef.current === controller) {
        setLoading(false)
      }
    }
  }, [urlRestaurantId])

  const markSessionOrderTable = useCallback(
    (tblNum?: string | null, tblId?: string | null) => {
      const keysToAdd = new Set<string>()
      const norm = normalizeTableLookupKey(tblNum)
      if (norm) keysToAdd.add(norm)
      if (tblId) keysToAdd.add(tblId)
      if (keysToAdd.size === 0) return

      const now = Date.now()
      setSessionOrderTables((prev) => {
        const filtered = prev.filter((item) => !keysToAdd.has(item.key))
        const next = [
          ...filtered,
          ...Array.from(keysToAdd).map((key) => ({ key, placedAt: now })),
        ]
        if (typeof window !== 'undefined') {
          try {
            sessionStorage.setItem('rms_session_order_tables', JSON.stringify(next))
          } catch { }
        }
        return next
      })
    },
    []
  )

  // Fetch real-time restaurant table statuses so customers only book available tables
  const loadLiveTables = useCallback(
    async (forceFresh = false) => {
      try {
        const params = new URLSearchParams({ public: '1' })
        if (urlRestaurantId) params.set('restaurantId', urlRestaurantId)
        if (forceFresh) params.set('fresh', '1')
        const activeEntryId = waitlistEntryRef.current?.id
        if (activeEntryId) params.set('entryId', activeEntryId)
        if (!customerAuthIdRef.current && typeof window !== 'undefined') {
          try {
            const gid = sessionStorage.getItem('rms_waitlist_guest_id')
            if (gid) params.set('guestSessionId', gid)
          } catch { }
        }
        const res = await fetch(`/api/tables?${params.toString()}`, { cache: 'no-store' })
        if (!res.ok) return
        const json = await res.json()
        if (json.success && Array.isArray(json.data)) {
          setLiveTables(json.data)
        }
      } catch (err) {
        console.warn('Could not load live table availability:', err)
      } finally {
        setTablesLoading(false)
      }
    },
    [urlRestaurantId]
  )

  const diningTables = useMemo(
    () => liveTables.filter((t) => t.tableNumber.trim().toLowerCase() !== 'takeaway'),
    [liveTables]
  )

  const matchedSelectedTable = useMemo(
    () => findMatchingTable(diningTables, tableNumber, selectedTableId),
    [diningTables, tableNumber, selectedTableId]
  )

  const availableDiningTables = useMemo(
    () => diningTables.filter((t) => isTableAvailableStatus(t.status)),
    [diningTables]
  )

  const urlPartyCode = searchParams?.get('party')
  const isPartyTableSession = Boolean(
    urlPartyCode ||
    (partyGroup &&
      (partyMemberId ||
        (partyGroup.tableNumber &&
          matchedSelectedTable?.tableNumber &&
          partyGroup.tableNumber.toLowerCase() === matchedSelectedTable.tableNumber.toLowerCase())))
  )

  const isAssignedWaitlistTable = Boolean(
    matchedSelectedTable &&
      (matchedSelectedTable.assignedToMe ||
        ((String(matchedSelectedTable.status).toLowerCase() === 'reserved' ||
          String(matchedSelectedTable.status).toLowerCase() === 'occupied') &&
          ((assignedWaitlistInfo &&
            (assignedWaitlistInfo.tableId === matchedSelectedTable.id ||
              normalizeTableLookupKey(assignedWaitlistInfo.tableNumber) ===
                normalizeTableLookupKey(matchedSelectedTable.tableNumber))) ||
            (waitlistEntry &&
              (waitlistEntry.status === 'assigned' || waitlistEntry.status === 'notified') &&
              ((waitlistEntry.assignedTableId || waitlistEntry.offeredTableId) ===
                matchedSelectedTable.id ||
                normalizeTableLookupKey(
                  waitlistEntry.assignedTableNumber || waitlistEntry.offeredTableNumber
                ) === normalizeTableLookupKey(matchedSelectedTable.tableNumber))))))
  )

  const isSessionOrderedTable = Boolean(
    matchedSelectedTable &&
      String(matchedSelectedTable.status).toLowerCase() === 'occupied' &&
      ((confirmedOrder?.tableNumber &&
        normalizeTableLookupKey(confirmedOrder.tableNumber) ===
          normalizeTableLookupKey(matchedSelectedTable.tableNumber)) ||
        sessionOrderTables.some(
          (entry) =>
            entry.key === matchedSelectedTable.id ||
            entry.key === normalizeTableLookupKey(matchedSelectedTable.tableNumber)
        ))
  )

  const isTableOwnedByCaller = useCallback(
    (t: (typeof liveTables)[number]) => {
      const statusLower = String(t.status).toLowerCase()
      if (t.assignedToMe) return true
      if (
        (statusLower === 'reserved' || statusLower === 'occupied') &&
        ((assignedWaitlistInfo &&
          (assignedWaitlistInfo.tableId === t.id ||
            normalizeTableLookupKey(assignedWaitlistInfo.tableNumber) ===
              normalizeTableLookupKey(t.tableNumber))) ||
          (waitlistEntry &&
            (waitlistEntry.status === 'assigned' || waitlistEntry.status === 'notified') &&
            ((waitlistEntry.assignedTableId || waitlistEntry.offeredTableId) === t.id ||
              normalizeTableLookupKey(
                waitlistEntry.assignedTableNumber || waitlistEntry.offeredTableNumber
              ) === normalizeTableLookupKey(t.tableNumber))))
      ) {
        return true
      }
      if (statusLower === 'occupied') {
        const norm = normalizeTableLookupKey(t.tableNumber)
        if (
          (confirmedOrder?.tableNumber &&
            normalizeTableLookupKey(confirmedOrder.tableNumber) === norm) ||
          sessionOrderTables.some((entry) => entry.key === t.id || entry.key === norm)
        ) {
          return true
        }
        if (
          partyGroup &&
          (partyMemberId ||
            (partyGroup.tableNumber &&
              partyGroup.tableNumber.toLowerCase() === t.tableNumber.toLowerCase()))
        ) {
          return true
        }
      }
      return false
    },
    [
      assignedWaitlistInfo,
      waitlistEntry,
      confirmedOrder?.tableNumber,
      sessionOrderTables,
      partyGroup,
      partyMemberId,
    ]
  )

  const isSelectedTableUnavailable = Boolean(
    orderMode === 'dine_in' &&
      !isAppendMode &&
      tableNumber &&
      matchedSelectedTable &&
      !isTableAvailableStatus(matchedSelectedTable.status) &&
      !(isPartyTableSession && String(matchedSelectedTable.status).toLowerCase() === 'occupied') &&
      !isAssignedWaitlistTable &&
      !isSessionOrderedTable
  )

  // Clear or warn only when pre-selected/cached table is genuinely occupied/unavailable by someone else
  // (Skip clearing for active Party Group sessions, auto-assigned Waitlist tables, own session orders, or before initial checks finish)
  useEffect(() => {
    if (orderMode !== 'dine_in' || isAppendMode || !tableNumber || !matchedSelectedTable) return

    if (isTableAvailableStatus(matchedSelectedTable.status)) {
      const normKey = normalizeTableLookupKey(matchedSelectedTable.tableNumber)
      const isConfirmedForThisTable = Boolean(
        confirmedOrder?.tableNumber &&
          normalizeTableLookupKey(confirmedOrder.tableNumber) === normKey
      )
      if (!isConfirmedForThisTable) {
        const now = Date.now()
        setSessionOrderTables((prev) => {
          const hasStaleEntry = prev.some(
            (item) =>
              (item.key === matchedSelectedTable.id || item.key === normKey) &&
              now - item.placedAt > 15_000
          )
          if (!hasStaleEntry) return prev
          const next = prev.filter(
            (item) => item.key !== matchedSelectedTable.id && item.key !== normKey
          )
          if (typeof window !== 'undefined') {
            try {
              sessionStorage.setItem('rms_session_order_tables', JSON.stringify(next))
            } catch { }
          }
          return next
        })
      }
      if (selectedTableId !== matchedSelectedTable.id) {
        setSelectedTableId(matchedSelectedTable.id)
      }
      setTableSelectionError(null)
      return
    }

    if (isAssignedWaitlistTable) {
      if (selectedTableId !== matchedSelectedTable.id) {
        setSelectedTableId(matchedSelectedTable.id)
      }
      setTableSelectionError(null)
      return
    }

    if (isPartyTableSession && String(matchedSelectedTable.status).toLowerCase() === 'occupied') {
      if (selectedTableId !== matchedSelectedTable.id) {
        setSelectedTableId(matchedSelectedTable.id)
      }
      setTableSelectionError(null)
      return
    }

    if (isSessionOrderedTable) {
      if (selectedTableId !== matchedSelectedTable.id) {
        setSelectedTableId(matchedSelectedTable.id)
      }
      setTableSelectionError(null)
      return
    }

    const partyTargetKey = matchedSelectedTable.id || tableNumber.trim()
    const isPartyResolvedForTable = !partyTargetKey || partyCheckedTarget === partyTargetKey
    if (!authCheckDone || !waitlistCheckDone || !isPartyResolvedForTable) {
      return
    }

    const msg = formatUnavailableTableMessage(
      matchedSelectedTable.tableNumber,
      matchedSelectedTable.status
    )
    setTableSelectionError(msg)
    setWaitlistTableNumber((prev) => prev || matchedSelectedTable.tableNumber)
    setTableNumber('')
    setSelectedTableId(null)
    setManualTableInput('')
    setIsTableLocked(false)
    if (typeof window !== 'undefined') {
      localStorage.removeItem('rms_customer_table')
    }
  }, [
    orderMode,
    isAppendMode,
    tableNumber,
    matchedSelectedTable,
    selectedTableId,
    isPartyTableSession,
    isAssignedWaitlistTable,
    isSessionOrderedTable,
    confirmedOrder?.tableNumber,
    authCheckDone,
    waitlistCheckDone,
    partyCheckedTarget,
  ])

  const handledPartyJoinRef = useRef<string | null>(null)
  const autoJoiningPartyRef = useRef<boolean>(false)

  // Restore saved party member identity & sync active partyGroup for the selected table
  useEffect(() => {
    if (typeof window === 'undefined') return
    const savedId = localStorage.getItem('rms_party_member_id') || ''
    const savedName =
      localStorage.getItem('rms_party_member_name') ||
      localStorage.getItem('rms_customer_name') ||
      ''
    if (savedId) setPartyMemberId(savedId)
    if (savedName) {
      setPartyMemberName(savedName)
      setPartyJoinName((prev) => prev || savedName)
      setPartyHostName((prev) => prev || savedName)
    }
  }, [])

  // Prefill party names when customerAuth loads
  useEffect(() => {
    if (!customerAuth?.name) return
    setPartyJoinName((prev) => prev || customerAuth.name)
    setPartyHostName((prev) => prev || customerAuth.name)
    if (typeof window !== 'undefined' && !localStorage.getItem('rms_customer_name')) {
      localStorage.setItem('rms_customer_name', customerAuth.name)
    }
  }, [customerAuth?.name])

  const getPartyTableTarget = useCallback(() => {
    const hasRestaurantScope = Boolean(urlRestaurantId || activeRestaurant?.id)
    const resolvedTable =
      matchedSelectedTable ||
      (diningTables.length > 0 && (hasRestaurantScope || !urlPartyCode)
        ? findMatchingTable(diningTables, tableNumber)
        : undefined)
    const targetRestId =
      urlRestaurantId || activeRestaurant?.id || resolvedTable?.restaurantId || ''
    const targetId = resolvedTable?.id || (tableNumber || '').trim()
    return { targetId, targetRestId, resolvedTable }
  }, [urlRestaurantId, activeRestaurant?.id, matchedSelectedTable, diningTables, tableNumber, urlPartyCode])

  const fetchPartyGroup = useCallback(async () => {
    const { targetId, targetRestId } = getPartyTableTarget()
    if (orderMode !== 'dine_in' || !targetId) {
      setPartyGroup(null)
      setPartyCheckedTarget('__none__')
      return
    }
    try {
      const params = new URLSearchParams()
      if (targetRestId) params.set('restaurantId', targetRestId)
      const currentPartyCode = searchParams?.get('party')
      if (currentPartyCode) params.set('party', currentPartyCode)
      const qs = params.toString()
      const res = await fetch(`/api/tables/${encodeURIComponent(targetId)}${qs ? `?${qs}` : ''}`)
      const json = await res.json()
      if (json?.success && json.data?.partyGroup) {
        const group = json.data.partyGroup
        setPartyGroup(group)
        const resolvedRestId = group.restaurantId || json.data.restaurantId
        if (resolvedRestId && !urlRestaurantId) {
          const nextParams = new URLSearchParams(searchParams?.toString() || '')
          nextParams.set('restaurantId', resolvedRestId)
          router.replace(`${pathname}?${nextParams.toString()}`)
        }
        const resolvedTblNum = json.data.tableNumber || group.tableNumber
        const resolvedTblId = json.data.tableId || group.tableId
        if (resolvedTblNum && !tableNumber) {
          setTableNumber(resolvedTblNum)
          setIsTableLocked(true)
          if (typeof window !== 'undefined') {
            localStorage.setItem('rms_customer_table', resolvedTblNum)
          }
        }
        if (resolvedTblId && selectedTableId !== resolvedTblId) {
          setSelectedTableId(resolvedTblId)
        }

        const savedId = typeof window !== 'undefined' ? localStorage.getItem('rms_party_member_id') || '' : ''
        const savedPartyName =
          typeof window !== 'undefined' ? localStorage.getItem('rms_party_member_name') || '' : ''
        const savedCustomerName =
          typeof window !== 'undefined' ? localStorage.getItem('rms_customer_name') || '' : ''
        const knownName = (
          customerAuth?.name ||
          partyMemberName ||
          savedPartyName ||
          savedCustomerName ||
          ''
        ).trim()

        const members = Array.isArray(group.members) ? group.members : []
        const matchedMember = members.find(
          (m: any) =>
            (savedId && m.id === savedId) ||
            (customerAuth?.id && m.customerId && m.customerId === customerAuth.id) ||
            (knownName && m.name && m.name.toLowerCase() === knownName.toLowerCase())
        )

        if (matchedMember) {
          if (matchedMember.id !== partyMemberId) setPartyMemberId(matchedMember.id)
          if (matchedMember.name && matchedMember.name !== partyMemberName) {
            setPartyMemberName(matchedMember.name)
          }
          if (typeof window !== 'undefined') {
            localStorage.setItem('rms_party_member_id', matchedMember.id)
            if (matchedMember.name) {
              localStorage.setItem('rms_party_member_name', matchedMember.name)
              localStorage.setItem('rms_customer_name', matchedMember.name)
            }
          }
          handledPartyJoinRef.current = group.code
          return
        }

        if (currentPartyCode && currentPartyCode === group.code) {
          if (knownName && !autoJoiningPartyRef.current && handledPartyJoinRef.current !== group.code) {
            autoJoiningPartyRef.current = true
            handledPartyJoinRef.current = group.code
            const newMemberId =
              savedId || partyMemberId || `guest-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
            const joinTargetId = resolvedTblId || targetId
            const joinRestId = resolvedRestId || targetRestId
            try {
              const joinRes = await fetch(
                `/api/tables/${encodeURIComponent(joinTargetId)}${joinRestId ? `?restaurantId=${encodeURIComponent(joinRestId)}` : ''}`,
                {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    action: 'join',
                    restaurantId: joinRestId || undefined,
                    memberId: newMemberId,
                    customerId: customerAuth?.id || undefined,
                    memberName: knownName,
                    memberPhone: customerAuth?.mobile || customerWhatsappPhone || '',
                  }),
                }
              )
              const joinJson = await joinRes.json()
              if (joinRes.ok && joinJson.success && joinJson.data?.partyGroup) {
                setPartyGroup(joinJson.data.partyGroup)
                setPartyMemberId(newMemberId)
                setPartyMemberName(knownName)
                if (typeof window !== 'undefined') {
                  localStorage.setItem('rms_party_member_id', newMemberId)
                  localStorage.setItem('rms_party_member_name', knownName)
                  localStorage.setItem('rms_customer_name', knownName)
                }
                setShowPartyModal(false)
              }
            } finally {
              autoJoiningPartyRef.current = false
            }
          } else if (!knownName && handledPartyJoinRef.current !== group.code) {
            handledPartyJoinRef.current = group.code
            setPartyModalTab('join')
            setShowPartyModal(true)
          }
        }
      } else {
        setPartyGroup(null)
      }
    } catch {
      // silent
    } finally {
      setPartyCheckedTarget(targetId)
    }
  }, [
    orderMode,
    getPartyTableTarget,
    tableNumber,
    selectedTableId,
    searchParams,
    urlRestaurantId,
    pathname,
    router,
    customerAuth?.id,
    customerAuth?.name,
    customerAuth?.mobile,
    partyMemberId,
    partyMemberName,
    customerWhatsappPhone,
  ])

  useEffect(() => {
    fetchPartyGroup()
  }, [fetchPartyGroup])

  const myPartySpend = useMemo(() => {
    if (!partyMemberId) return 0
    return tableOrders
      .filter((o: any) => o.partyMemberId === partyMemberId && o.status !== 'cancelled')
      .reduce((sum: number, o: any) => sum + Number(o.totalAmount || o.total || 0), 0)
  }, [tableOrders, partyMemberId])

  const isPartyHost = Boolean(partyGroup && partyMemberId && partyGroup.hostMemberId === partyMemberId)

  const handleCreatePartyGroup = async () => {
    const { targetId, targetRestId, resolvedTable } = getPartyTableTarget()
    if (!tableNumber.trim() && !resolvedTable) {
      setPartyError('Please select a table first')
      return
    }
    if (diningTables.length > 0 && !resolvedTable) {
      setPartyError(`Table "${tableNumber}" was not found for this restaurant. Please select an available table.`)
      return
    }
    if (
      resolvedTable &&
      !isTableAvailableStatus(resolvedTable.status) &&
      !(isPartyTableSession && String(resolvedTable.status).toLowerCase() === 'occupied')
    ) {
      setPartyError(formatUnavailableTableMessage(resolvedTable.tableNumber, resolvedTable.status))
      return
    }
    if (!targetId) {
      setPartyError('Please select a table first')
      return
    }
    if (!partyHostName.trim()) {
      setPartyError('Enter your name as Party Host')
      return
    }
    const parsedGuestCount = Math.floor(Number(partyGuestCount))
    if (!parsedGuestCount || parsedGuestCount < 1) {
      setPartyError('Enter how many guests are coming with you (minimum 1)')
      return
    }
    const clampedGuestCount = Math.min(500, parsedGuestCount)
    setPartyActionLoading(true)
    setPartyError(null)
    try {
      const hostMemberId = `host-${Date.now()}`
      const res = await fetch(
        `/api/tables/${encodeURIComponent(targetId)}${targetRestId ? `?restaurantId=${encodeURIComponent(targetRestId)}` : ''}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'create',
            restaurantId: targetRestId || undefined,
            hostMemberId,
            hostCustomerId: customerAuth?.id || undefined,
            hostName: partyHostName.trim(),
            hostPhone: partyHostPhone.trim(),
            perPersonLimit: partyBillingMode === 'self_pay' ? 0 : (Number(partyLimitInput) || 200),
            expectedGuestCount: clampedGuestCount,
            limitType: partyLimitType,
            billingMode: partyBillingMode,
          }),
        }
      )
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.message || 'Failed to create party group')
      const created = json.data.partyGroup
      setPartyGroup(created)
      if (created?.tableNumber) {
        setTableNumber(created.tableNumber)
        setIsTableLocked(true)
        if (typeof window !== 'undefined') {
          localStorage.setItem('rms_customer_table', created.tableNumber)
        }
      }
      if (created?.tableId) {
        setSelectedTableId(created.tableId)
      }
      if (diningTables.length === 0) {
        loadLiveTables(true)
      }
      setPartyMemberId(hostMemberId)
      setPartyMemberName(partyHostName.trim())
      handledPartyJoinRef.current = created?.code || 'hosted'
      if (typeof window !== 'undefined') {
        localStorage.setItem('rms_party_member_id', hostMemberId)
        localStorage.setItem('rms_party_member_name', partyHostName.trim())
        localStorage.setItem('rms_customer_name', partyHostName.trim())
      }
      setPartyModalTab('qr')
    } catch (err: any) {
      setPartyError(err.message || 'Could not start party group')
    } finally {
      setPartyActionLoading(false)
    }
  }

  const handleJoinPartyGroup = async () => {
    const { targetId, targetRestId } = getPartyTableTarget()
    if (!targetId) return
    if (!partyJoinName.trim()) {
      setPartyError('Please enter your name to join the party')
      return
    }
    setPartyActionLoading(true)
    setPartyError(null)
    try {
      const newMemberId = partyMemberId || `guest-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
      const res = await fetch(
        `/api/tables/${encodeURIComponent(targetId)}${targetRestId ? `?restaurantId=${encodeURIComponent(targetRestId)}` : ''}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'join',
            restaurantId: targetRestId || undefined,
            memberId: newMemberId,
            memberName: partyJoinName.trim(),
            memberPhone: partyJoinPhone.trim(),
          }),
        }
      )
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.message || 'Failed to join party')
      setPartyGroup(json.data.partyGroup)
      setPartyMemberId(newMemberId)
      setPartyMemberName(partyJoinName.trim())
      handledPartyJoinRef.current = json.data.partyGroup?.code || 'joined'
      if (typeof window !== 'undefined') {
        localStorage.setItem('rms_party_member_id', newMemberId)
        localStorage.setItem('rms_party_member_name', partyJoinName.trim())
        localStorage.setItem('rms_customer_name', partyJoinName.trim())
      }
      setShowPartyModal(false)
    } catch (err: any) {
      setPartyError(err.message || 'Could not join party')
    } finally {
      setPartyActionLoading(false)
    }
  }

  const handleSwitchPartyMode = async (nextMode: 'host_limit' | 'self_pay') => {
    const { targetId, targetRestId } = getPartyTableTarget()
    if (!targetId) return
    setPartyActionLoading(true)
    setPartyError(null)
    try {
      const res = await fetch(
        `/api/tables/${encodeURIComponent(targetId)}${targetRestId ? `?restaurantId=${encodeURIComponent(targetRestId)}` : ''}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'update_mode', restaurantId: targetRestId || undefined, billingMode: nextMode }),
        }
      )
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.message || 'Failed to update mode')
      setPartyGroup(json.data.partyGroup)
      if (nextMode === 'self_pay') setIsEditingPartyLimit(false)
    } catch (err: any) {
      setPartyError(err.message || 'Could not update party mode')
    } finally {
      setPartyActionLoading(false)
    }
  }

  const handleUpdatePartyLimit = async () => {
    const { targetId, targetRestId } = getPartyTableTarget()
    if (!targetId) return
    const nextLimit = Math.max(0, Number(editPartyLimitInput) || 0)
    const nextGuestCount = Math.max(1, Math.min(500, Math.floor(Number(editPartyGuestCount) || partyGroup?.expectedGuestCount || 1)))
    setPartyActionLoading(true)
    setPartyError(null)
    try {
      const res = await fetch(
        `/api/tables/${encodeURIComponent(targetId)}${targetRestId ? `?restaurantId=${encodeURIComponent(targetRestId)}` : ''}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_mode',
            restaurantId: targetRestId || undefined,
            perPersonLimit: nextLimit,
            expectedGuestCount: nextGuestCount,
            limitType: editPartyLimitType,
          }),
        }
      )
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.message || 'Failed to update party limit')
      setPartyGroup(json.data.partyGroup)
      setIsEditingPartyLimit(false)
    } catch (err: any) {
      setPartyError(err.message || 'Could not update party limit')
    } finally {
      setPartyActionLoading(false)
    }
  }

  const handleEndPartyGroup = async () => {
    const { targetId, targetRestId } = getPartyTableTarget()
    if (!targetId) return
    setPartyActionLoading(true)
    setPartyError(null)
    try {
      const res = await fetch(
        `/api/tables/${encodeURIComponent(targetId)}${targetRestId ? `?restaurantId=${encodeURIComponent(targetRestId)}` : ''}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'end', restaurantId: targetRestId || undefined }),
        }
      )
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.message || 'Failed to remove party')
      setPartyGroup(null)
      setPartyMemberId('')
      setPartyMemberName('')
      setIsEditingPartyLimit(false)
      if (typeof window !== 'undefined') {
        localStorage.removeItem('rms_party_member_id')
        localStorage.removeItem('rms_party_member_name')
      }
      setShowPartyModal(false)
    } catch (err: any) {
      setPartyError(err.message || 'Could not remove party')
    } finally {
      setPartyActionLoading(false)
    }
  }

  const handleLeavePartyGroup = async () => {
    const { targetId, targetRestId } = getPartyTableTarget()
    setPartyActionLoading(true)
    setPartyError(null)
    try {
      if (targetId && partyMemberId) {
        const res = await fetch(
          `/api/tables/${encodeURIComponent(targetId)}${targetRestId ? `?restaurantId=${encodeURIComponent(targetRestId)}` : ''}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'leave', restaurantId: targetRestId || undefined, memberId: partyMemberId }),
          }
        )
        const json = await res.json()
        if (res.ok && json.success) {
          setPartyGroup(json.data.partyGroup)
        }
      }
      setPartyMemberId('')
      setPartyMemberName('')
      if (typeof window !== 'undefined') {
        localStorage.removeItem('rms_party_member_id')
        localStorage.removeItem('rms_party_member_name')
      }
      setShowPartyModal(false)
    } catch (err: any) {
      setPartyError(err.message || 'Could not leave party')
    } finally {
      setPartyActionLoading(false)
    }
  }

  const getGuestWaitlistSessionId = useCallback((): string => {
    if (typeof window === 'undefined') return ''
    try {
      let gid = sessionStorage.getItem('rms_waitlist_guest_id')
      if (!gid) {
        gid = `wlguest-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        sessionStorage.setItem('rms_waitlist_guest_id', gid)
      }
      return gid
    } catch {
      return ''
    }
  }, [])

  const persistWaitlistEntry = useCallback(
    (entry: typeof waitlistEntry, customerIdOverride?: string | null) => {
      if (typeof window === 'undefined') return
      const custId =
        customerIdOverride !== undefined ? customerIdOverride : customerAuthIdRef.current
      try {
        // Remove legacy un-scoped key so one account's entry never leaks into another account
        localStorage.removeItem('rms_waitlist_entry')
        if (!entry) {
          sessionStorage.removeItem('rms_waitlist_entry_tab')
          if (custId) localStorage.removeItem(`rms_waitlist_entry_${custId}`)
          return
        }
        const serialized = JSON.stringify(entry)
        sessionStorage.setItem('rms_waitlist_entry_tab', serialized)
        if (custId) {
          localStorage.setItem(`rms_waitlist_entry_${custId}`, serialized)
        }
      } catch {
        // ignore storage errors
      }
    },
    []
  )

  const notifyWaitlistUpdated = useCallback(() => {
    if (typeof window === 'undefined') return
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const ch = new BroadcastChannel('rms_waitlist_sync')
        ch.postMessage({ ts: Date.now() })
        ch.close()
      }
      localStorage.setItem('rms_waitlist_sync_ts', String(Date.now()))
    } catch {
      // ignore
    }
  }, [])

  // Restore per-tab waitlist entry on initial mount (strictly sessionStorage, never shared across accounts)
  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      localStorage.removeItem('rms_waitlist_entry')
      const savedTabWl = sessionStorage.getItem('rms_waitlist_entry_tab')
      if (savedTabWl) {
        const parsed = JSON.parse(savedTabWl)
        if (parsed?.id) {
          setWaitlistEntry(parsed)
          const rawAssigned = parsed.assignedTableNumber || parsed.offeredTableNumber
          if (
            rawAssigned &&
            (parsed.status === 'assigned' || parsed.status === 'notified')
          ) {
            const assignedNum = String(rawAssigned).trim()
            setAssignedWaitlistInfo({
              entryId: parsed.id,
              tableId: parsed.assignedTableId || parsed.offeredTableId || undefined,
              tableNumber: assignedNum,
              message:
                parsed.notificationMessage ||
                `Your table is now available! ${formatTableLabel(assignedNum)} assigned to you.`,
            })
          }
        }
      }
      if (!customerAuthIdRef.current) {
        const savedName =
          localStorage.getItem('rms_customer_name') ||
          localStorage.getItem('rms_party_member_name') ||
          ''
        const savedPhone = localStorage.getItem('rms_customer_phone') || ''
        if (savedName) setWaitlistName((prev) => prev || savedName)
        if (savedPhone) setWaitlistPhone((prev) => prev || savedPhone)
      }
    } catch {
      // ignore
    }
  }, [])

  const applyAutoAssignedWaitlistEntry = useCallback(
    (entry: NonNullable<typeof waitlistEntry>) => {
      const rawTableNumber = entry.assignedTableNumber || entry.offeredTableNumber
      if (!rawTableNumber) return
      if (entry.status !== 'assigned' && entry.status !== 'notified') return

      const assignedNum = String(rawTableNumber).trim()
      const assignedId = entry.assignedTableId || entry.offeredTableId || undefined
      const tableLabel = formatTableLabel(assignedNum)
      const notifMessage =
        entry.notificationMessage ||
        `Your table is now available! ${tableLabel} assigned to you.`

      const assignmentKey = `${entry.id}:${assignedNum}`
      let alreadyNotified = lastNotifiedAssignmentKeyRef.current === assignmentKey
      if (!alreadyNotified && typeof window !== 'undefined') {
        try {
          alreadyNotified = sessionStorage.getItem('rms_waitlist_notified_key') === assignmentKey
        } catch { }
      }
      const isAlreadyApplied = appliedAssignmentKeyRef.current === assignmentKey

      setAssignedWaitlistInfo({
        entryId: entry.id,
        tableId: assignedId,
        tableNumber: assignedNum,
        message: notifMessage,
      })

      if (!isAlreadyApplied) {
        appliedAssignmentKeyRef.current = assignmentKey
        const currentTableNorm = normalizeTableLookupKey(tableNumberRef.current)
        const assignedTableNorm = normalizeTableLookupKey(assignedNum)
        const wasAlreadyOnAssignedTable = Boolean(
          currentTableNorm && currentTableNorm === assignedTableNorm
        )

        // Auto-assign the table only on initial/new assignment so manual edits aren't overwritten
        setTableNumber(assignedNum)
        setSelectedTableId(assignedId || null)
        setManualTableInput(assignedNum)
        setOrderMode('dine_in')
        setIsTableLocked(true)
        lastAppliedUrlTableRef.current =
          searchParams?.get('table')?.trim() || searchParams?.get('tableNumber')?.trim() || null
        setTableSelectionError(null)
        setOrderError(null)
        setShowWaitlistForm(false)

        // Only auto-dismiss open modals when transitioning into a brand-new assignment notification;
        // never close the modal when the user intentionally clicked "Dine-In Table X" to view/edit it.
        if (!alreadyNotified && (!wasAlreadyOnAssignedTable || showWaitlistFormRef.current)) {
          setShowTableModal(false)
          setShowCartTablePicker(false)
        }

        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem('rms_customer_table', assignedNum)
            localStorage.setItem('rms_customer_order_mode', 'dine_in')
          } catch { }
        }

        loadLiveTables(true)
      }

      // If this came from a legacy 'notified' entry that wasn't auto-reserved yet, claim/reserve silently
      if (!entry.autoAssigned && entry.status === 'notified' && !autoClaimedLegacyIdsRef.current.has(entry.id)) {
        autoClaimedLegacyIdsRef.current.add(entry.id)
        fetch('/api/tables', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            waitlistAction: 'claim',
            entryId: entry.id,
            restaurantId: entry.restaurantId,
          }),
        }).catch(() => { })
      }

      if (!alreadyNotified) {
        lastNotifiedAssignmentKeyRef.current = assignmentKey
        if (typeof window !== 'undefined') {
          try {
            sessionStorage.setItem('rms_waitlist_notified_key', assignmentKey)
          } catch { }
        }
        setWaitlistNotificationBanner({
          entryId: entry.id,
          tableNumber: assignedNum,
          message: notifMessage,
        })
        triggerNotificationFeedback('order')
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          try {
            new Notification(`${tableLabel} Assigned`, { body: notifMessage })
          } catch { }
        }
      }
    },
    [loadLiveTables, searchParams]
  )

  const firstDiningRestaurantId = diningTables[0]?.restaurantId || ''
  const fetchWaitlistStatus = useCallback(
    async (
      entryOverrideId?: string,
      forceFresh = false,
      customerIdOverride?: string | null
    ) => {
      const activeCustId =
        customerIdOverride !== undefined ? customerIdOverride : customerAuthIdRef.current
      const currentEntry = waitlistEntryRef.current
      const targetRestId =
        currentEntry?.restaurantId ||
        waitlistRestaurantId ||
        urlRestaurantId ||
        activeRestaurant?.id ||
        firstDiningRestaurantId ||
        ''
      const activeEntryId =
        entryOverrideId ||
        (currentEntry && (!activeCustId || currentEntry.customerId === activeCustId)
          ? currentEntry.id
          : '')
      try {
        const params = new URLSearchParams({ waitlist: '1' })
        if (targetRestId) params.set('restaurantId', targetRestId)
        if (activeEntryId) params.set('entryId', activeEntryId)
        if (!activeCustId) {
          const gid = getGuestWaitlistSessionId()
          if (gid) params.set('guestSessionId', gid)
        }
        if (forceFresh) params.set('fresh', '1')
        const partyNum =
          currentEntry?.partySize ||
          Math.max(1, Math.min(100, Math.floor(Number(waitlistPartySize) || 2)))
        params.set('partySize', String(partyNum))
        const res = await fetch(`/api/tables?${params.toString()}`, { cache: 'no-store' })
        if (!res.ok) return
        const json = await res.json()
        if (!json?.success || !json.data) return
        if (json.data.restaurantId) {
          setWaitlistRestaurantId(String(json.data.restaurantId))
        }
        setWaitlistTotal(Number(json.data.totalWaiting || 0))
        setWaitlistEtaMins(Number(json.data.estimatedWaitMinutes ?? 30))
        if (json.data.estimatedWaitLabel) {
          setWaitlistEtaLabel(String(json.data.estimatedWaitLabel))
        }
        if (typeof json.data.availableTables === 'number') {
          setWaitlistAvailableTables(json.data.availableTables)
        }
        setWaitlistPosition(json.data.position ?? null)
        if (json.data.entry) {
          setWaitlistEntry(json.data.entry)
          persistWaitlistEntry(json.data.entry, activeCustId)
          if (
            (json.data.entry.status === 'assigned' || json.data.entry.status === 'notified') &&
            (json.data.entry.assignedTableNumber || json.data.entry.offeredTableNumber)
          ) {
            applyAutoAssignedWaitlistEntry(json.data.entry)
          }
        } else if (activeEntryId || activeCustId) {
          setWaitlistEntry(null)
          setAssignedWaitlistInfo(null)
          persistWaitlistEntry(null, activeCustId)
        }
      } catch {
        // silent
      } finally {
        setWaitlistCheckDone(true)
      }
    },
    [
      waitlistRestaurantId,
      waitlistPartySize,
      urlRestaurantId,
      activeRestaurant?.id,
      firstDiningRestaurantId,
      getGuestWaitlistSessionId,
      persistWaitlistEntry,
      applyAutoAssignedWaitlistEntry,
    ]
  )

  // When authenticated customer resolves/switches, isolate waitlist entry & prefill name/phone for this account
  useEffect(() => {
    if (!customerAuth?.id) return
    if (lastSyncedCustomerIdRef.current === customerAuth.id) return
    lastSyncedCustomerIdRef.current = customerAuth.id

    setWaitlistName(customerAuth.name || '')
    setWaitlistPhone(customerAuth.mobile || '')
    if (typeof window !== 'undefined') {
      try {
        if (customerAuth.name) localStorage.setItem('rms_customer_name', customerAuth.name)
        if (customerAuth.mobile) localStorage.setItem('rms_customer_phone', customerAuth.mobile)
      } catch { }
    }

    const current = waitlistEntryRef.current
    if (current && current.customerId !== customerAuth.id) {
      setWaitlistEntry(null)
      setWaitlistPosition(null)
      try {
        sessionStorage.removeItem('rms_waitlist_entry_tab')
      } catch { }
    }

    if (typeof window !== 'undefined') {
      try {
        const scopedRaw = localStorage.getItem(`rms_waitlist_entry_${customerAuth.id}`)
        if (scopedRaw) {
          const parsed = JSON.parse(scopedRaw)
          if (parsed?.id && parsed.customerId === customerAuth.id) {
            setWaitlistEntry(parsed)
            const rawAssigned = parsed.assignedTableNumber || parsed.offeredTableNumber
            if (
              rawAssigned &&
              (parsed.status === 'assigned' || parsed.status === 'notified')
            ) {
              const assignedNum = String(rawAssigned).trim()
              setAssignedWaitlistInfo({
                entryId: parsed.id,
                tableId: parsed.assignedTableId || parsed.offeredTableId || undefined,
                tableNumber: assignedNum,
                message:
                  parsed.notificationMessage ||
                  `Your table is now available! ${formatTableLabel(assignedNum)} assigned to you.`,
              })
            }
          }
        }
      } catch { }
    }

    fetchWaitlistStatus(undefined, true, customerAuth.id)
  }, [customerAuth?.id, customerAuth?.name, customerAuth?.mobile, fetchWaitlistStatus])

  // Ensure guest users also run an initial waitlist lookup on mount so assigned tables aren't cleared
  useEffect(() => {
    if (!authCheckDone || initialGuestWaitlistTriggeredRef.current) return
    initialGuestWaitlistTriggeredRef.current = true
    if (!customerAuth?.id) {
      fetchWaitlistStatus(undefined, true, null)
    }
  }, [authCheckDone, customerAuth?.id, fetchWaitlistStatus])

  useEffect(() => {
    if (showTableModal || showCartTablePicker || isCartOpen || waitlistEntry?.id) {
      fetchWaitlistStatus(undefined, true)
    }
  }, [showTableModal, showCartTablePicker, isCartOpen, waitlistEntry?.id, fetchWaitlistStatus])

  // Auto-poll waitlist count, position, ETA, and auto-assigned table notifications + cross-tab sync
  useEffect(() => {
    const shouldPoll =
      showTableModal || showCartTablePicker || isCartOpen || Boolean(waitlistEntry?.id)
    if (!shouldPoll) return

    const refreshAll = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      fetchWaitlistStatus(undefined, true)
      if (showTableModal || showCartTablePicker) {
        loadLiveTables(true)
      }
    }

    const pollIntervalMs = waitlistEntry?.id && waitlistEntry.status === 'waiting' ? 3_000 : 5_000
    const timer = setInterval(refreshAll, pollIntervalMs)

    let channel: BroadcastChannel | null = null
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('rms_waitlist_sync')
        channel.onmessage = () => {
          fetchWaitlistStatus(undefined, true)
          loadLiveTables(true)
        }
      } catch {
        channel = null
      }
    }

    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'rms_waitlist_sync_ts') {
        fetchWaitlistStatus(undefined, true)
        loadLiveTables(true)
      }
    }
    const handleFocus = () => {
      fetchWaitlistStatus(undefined, true)
      loadLiveTables(true)
    }
    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        fetchWaitlistStatus(undefined, true)
        loadLiveTables(true)
      }
    }

    window.addEventListener('storage', handleStorage)
    window.addEventListener('focus', handleFocus)
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility)
    }

    return () => {
      clearInterval(timer)
      if (channel) {
        try {
          channel.close()
        } catch { }
      }
      window.removeEventListener('storage', handleStorage)
      window.removeEventListener('focus', handleFocus)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility)
      }
    }
  }, [
    waitlistEntry?.id,
    waitlistEntry?.status,
    showTableModal,
    showCartTablePicker,
    isCartOpen,
    fetchWaitlistStatus,
    loadLiveTables,
  ])

  const handleJoinWaitlist = useCallback(async () => {
    const cleanName = waitlistName.trim()
    if (!cleanName) {
      setWaitlistError('Please enter your name to join the waitlist')
      return
    }
    const targetRestId =
      waitlistRestaurantId ||
      urlRestaurantId ||
      activeRestaurant?.id ||
      diningTables[0]?.restaurantId ||
      ''
    const activeCustId = customerAuth?.id || null
    const guestSessionId = activeCustId ? '' : getGuestWaitlistSessionId()
    setWaitlistLoading(true)
    setWaitlistError(null)
    try {
      const res = await fetch('/api/tables', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          waitlistAction: 'join',
          restaurantId: targetRestId || undefined,
          customerName: cleanName,
          customerPhone: waitlistPhone.trim(),
          partySize: Math.max(1, Math.min(100, Math.floor(Number(waitlistPartySize) || 2))),
          preferredTable: waitlistTableNumber.trim() || undefined,
          ...(guestSessionId ? { guestSessionId } : {}),
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Could not join waitlist')
      }
      const entry = json.data?.entry || null
      if (json.data?.restaurantId) {
        setWaitlistRestaurantId(String(json.data.restaurantId))
      }
      setWaitlistEntry(entry)
      setWaitlistPosition(json.data?.position ?? 1)
      setWaitlistTotal(Number(json.data?.totalWaiting || 1))
      setWaitlistEtaMins(Number(json.data?.estimatedWaitMinutes ?? 30))
      if (json.data?.estimatedWaitLabel) {
        setWaitlistEtaLabel(String(json.data.estimatedWaitLabel))
      }
      if (typeof json.data?.availableTables === 'number') {
        setWaitlistAvailableTables(json.data.availableTables)
      }
      setShowWaitlistForm(false)
      setWaitlistTableNumber('')
      setManualTableInput('')
      setTableSelectionError(null)
      persistWaitlistEntry(entry, activeCustId)
      if (typeof window !== 'undefined') {
        localStorage.setItem('rms_customer_name', cleanName)
        if (waitlistPhone.trim()) localStorage.setItem('rms_customer_phone', waitlistPhone.trim())
      }
      notifyWaitlistUpdated()
    } catch (err: any) {
      setWaitlistError(err?.message || 'Could not join waitlist')
    } finally {
      setWaitlistLoading(false)
    }
  }, [
    waitlistName,
    waitlistPhone,
    waitlistPartySize,
    waitlistTableNumber,
    waitlistRestaurantId,
    urlRestaurantId,
    activeRestaurant?.id,
    diningTables,
    customerAuth?.id,
    getGuestWaitlistSessionId,
    persistWaitlistEntry,
    notifyWaitlistUpdated,
  ])

  const handleLeaveWaitlist = useCallback(async () => {
    if (!waitlistEntry?.id) return
    setWaitlistLoading(true)
    setWaitlistError(null)
    try {
      const params = new URLSearchParams({ waitlist: '1', entryId: waitlistEntry.id })
      if (waitlistEntry.restaurantId) params.set('restaurantId', waitlistEntry.restaurantId)
      const res = await fetch(`/api/tables?${params.toString()}`, { method: 'DELETE' })
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Could not leave waitlist')
      }
      appliedAssignmentKeyRef.current = null
      setWaitlistEntry(null)
      setAssignedWaitlistInfo(null)
      setWaitlistNotificationBanner(null)
      setWaitlistPosition(null)
      setWaitlistTotal(Number(json.data?.totalWaiting || 0))
      persistWaitlistEntry(null, customerAuth?.id || null)
      notifyWaitlistUpdated()
      loadLiveTables(true)
    } catch (err: any) {
      setWaitlistError(err?.message || 'Could not leave waitlist')
    } finally {
      setWaitlistLoading(false)
    }
  }, [waitlistEntry, customerAuth?.id, persistWaitlistEntry, notifyWaitlistUpdated, loadLiveTables])

  const renderWaitlistSection = () => {
    const allTablesBooked = diningTables.length > 0 && availableDiningTables.length === 0
    const liveAvailableCount =
      diningTables.length > 0 ? availableDiningTables.length : (waitlistAvailableTables ?? 0)

    if (waitlistEntry) {
      const assignedNum = waitlistEntry.assignedTableNumber || waitlistEntry.offeredTableNumber
      const isNotified =
        (waitlistEntry.status === 'assigned' || waitlistEntry.status === 'notified') &&
        Boolean(assignedNum)
      const assignedTableLabel = assignedNum ? formatTableLabel(assignedNum) : 'Table'
      const assignedMessage =
        waitlistEntry.notificationMessage ||
        `Your table is now available! ${assignedTableLabel} assigned to you.`

      return (
        <div
          className={cn(
            'rounded-xl border p-3 space-y-2 text-left',
            isNotified
              ? 'border-emerald-500/50 bg-emerald-500/10'
              : 'border-amber-500/40 bg-amber-500/10'
          )}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-1.5 min-w-0">
              <span
                className={cn(
                  'inline-flex size-2 rounded-full animate-pulse shrink-0 mt-1',
                  isNotified ? 'bg-emerald-500' : 'bg-amber-500'
                )}
              />
              <span
                className={cn(
                  'text-[11px] font-extrabold leading-snug break-words',
                  isNotified
                    ? 'text-emerald-800 dark:text-emerald-300'
                    : 'text-amber-800 dark:text-amber-300'
                )}
              >
                {isNotified
                  ? assignedMessage
                  : `You are #${waitlistPosition || 1} in the waiting list (${waitlistEntry.ticketNumber}${waitlistEntry.preferredTable ? ` · ${formatTableLabel(waitlistEntry.preferredTable)}` : ''})`}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => fetchWaitlistStatus(undefined, true)}
                className="text-[10px] font-bold text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
              >
                Refresh
              </button>
              <button
                type="button"
                disabled={waitlistLoading}
                onClick={handleLeaveWaitlist}
                className="text-[10px] font-bold text-destructive hover:underline cursor-pointer"
              >
                Leave
              </button>
            </div>
          </div>

          {isNotified ? (
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <p className="text-[10px] text-emerald-700 dark:text-emerald-300 font-semibold">
                {waitlistEntry.customerName} · {waitlistEntry.partySize} guests · Auto-assigned, ready to order
              </p>
              <Badge className="h-6 px-2.5 rounded-lg text-[10px] font-extrabold bg-emerald-600 text-white shrink-0">
                {assignedTableLabel} Assigned
              </Badge>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-background/70 border border-border/50 px-2 py-1.5 text-[10px]">
              <div>
                <span className="block text-muted-foreground">Position</span>
                <span className="font-extrabold text-foreground">#{waitlistPosition || 1}</span>
              </div>
              <div>
                <span className="block text-muted-foreground">Est. Wait</span>
                <span className="font-extrabold text-foreground">
                  {waitlistEtaLabel || `~${waitlistEtaMins} mins`}
                </span>
              </div>
              <div>
                <span className="block text-muted-foreground">Waiting List</span>
                <span className="font-extrabold text-foreground">
                  {waitlistTotal} {waitlistTotal === 1 ? 'Person Waiting' : 'People Waiting'}
                </span>
              </div>
            </div>
          )}
        </div>
      )
    }

    if (!allTablesBooked && !showWaitlistForm && !tableSelectionError) {
      return null
    }

    if (showWaitlistForm) {
      return (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/[0.06] p-2.5 space-y-2 text-left">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold text-foreground">
              Join Table Waitlist {waitlistTotal > 0 ? `(${waitlistTotal} waiting)` : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                setShowWaitlistForm(false)
                setWaitlistError(null)
              }}
              className="text-[10px] font-semibold text-muted-foreground hover:text-foreground cursor-pointer"
            >
              Cancel
            </button>
          </div>
          {waitlistError && (
            <p className="text-[10px] font-semibold text-destructive">{waitlistError}</p>
          )}
          <div className="grid grid-cols-2 gap-1.5">
            <Input
              placeholder="Your Name *"
              value={waitlistName}
              onChange={(e) => setWaitlistName(e.target.value)}
              className="h-8 text-[11px] rounded-lg bg-background"
            />
            <Input
              placeholder="Phone (optional)"
              value={waitlistPhone}
              onChange={(e) => setWaitlistPhone(e.target.value)}
              className="h-8 text-[11px] rounded-lg bg-background"
            />
          </div>
          <Input
            placeholder="Table No. for waitlist (e.g. T2, Table 4)"
            value={waitlistTableNumber}
            onChange={(e) => setWaitlistTableNumber(e.target.value)}
            className="h-8 text-[11px] rounded-lg bg-background"
          />
          {diningTables.some((t) => !isTableAvailableStatus(t.status)) && (
            <div className="flex items-center gap-1 flex-wrap">
              <span className="text-[10px] font-semibold text-muted-foreground">Wait for:</span>
              {diningTables
                .filter((t) => !isTableAvailableStatus(t.status))
                .slice(0, 6)
                .map((t) => {
                  const isPicked =
                    Boolean(waitlistTableNumber.trim()) &&
                    normalizeTableLookupKey(waitlistTableNumber) ===
                    normalizeTableLookupKey(t.tableNumber)
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setWaitlistTableNumber(t.tableNumber)}
                      className={cn(
                        'px-2 py-0.5 rounded-md text-[10px] font-bold border cursor-pointer',
                        isPicked
                          ? 'bg-amber-500 text-white border-amber-500'
                          : 'bg-background border-border text-foreground hover:bg-muted'
                      )}
                    >
                      {formatTableLabel(t.tableNumber)}
                    </button>
                  )
                })}
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <span className="text-[10px] font-semibold text-muted-foreground">Guests:</span>
              {['2', '4', '6', '10'].map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setWaitlistPartySize(sz)}
                  className={cn(
                    'px-2 py-0.5 rounded-md text-[10px] font-bold border cursor-pointer',
                    waitlistPartySize === sz
                      ? 'bg-amber-500 text-white border-amber-500'
                      : 'bg-background border-border text-foreground'
                  )}
                >
                  {sz}
                </button>
              ))}
              <Input
                type="number"
                min={1}
                max={100}
                value={waitlistPartySize}
                onChange={(e) => setWaitlistPartySize(e.target.value)}
                className="h-6 w-12 text-[10px] px-1.5 rounded-md bg-background"
              />
            </div>
            <Button
              type="button"
              size="sm"
              disabled={waitlistLoading}
              onClick={handleJoinWaitlist}
              className="h-7 px-3 rounded-lg text-[11px] font-extrabold bg-amber-500 hover:bg-amber-600 text-white cursor-pointer shrink-0"
            >
              {waitlistLoading ? 'Adding...' : 'Join Waitlist'}
            </Button>
          </div>
        </div>
      )
    }

    return (
      <div
        className={cn(
          'flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left',
          allTablesBooked
            ? 'border-amber-500/45 bg-amber-500/10'
            : 'border-border/70 bg-muted/30'
        )}
      >
        <div className="min-w-0">
          <p className="text-[11px] font-bold text-foreground truncate">
            {allTablesBooked ? 'All tables are currently booked!' : 'Preferred table occupied?'}
          </p>
          <p className="text-[10px] text-muted-foreground truncate">
            {waitlistTotal > 0
              ? `${waitlistTotal} ${waitlistTotal === 1 ? 'person' : 'people'} waiting · Available: ${liveAvailableCount} · Est. ${waitlistEtaLabel || `~${waitlistEtaMins} mins`}`
              : `Available Tables: ${liveAvailableCount} · Auto-calculates wait time`}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant={allTablesBooked ? 'default' : 'outline'}
          onClick={() => {
            setWaitlistError(null)
            if (!waitlistTableNumber && manualTableInput.trim()) {
              setWaitlistTableNumber(manualTableInput.trim())
            }
            setShowWaitlistForm(true)
          }}
          className={cn(
            'h-7 px-2.5 rounded-lg text-[11px] font-bold cursor-pointer shrink-0',
            allTablesBooked
              ? 'bg-amber-500 hover:bg-amber-600 text-white'
              : 'border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10'
          )}
        >
          Add to Waitlist
        </Button>
      </div>
    )
  }

  // Active table / car delivery key for live orders polling
  const activeTableKey = useMemo(() => {
    if (orderMode === 'drive_in') {
      return locationData.vehicleNumber
        ? `🚗 ${locationData.vehicleNumber.trim().toUpperCase()}`
        : '🚗 Car Delivery'
    }
    return tableNumber
  }, [orderMode, locationData.vehicleNumber, tableNumber])

  // Poll active table orders so customer sees live queue & cooking updates in real time
  const fetchTableOrders = useCallback(async () => {
    if (!activeTableKey) return
    try {
      const res = await fetch(`/api/orders?table=${encodeURIComponent(activeTableKey)}`, {
        cache: 'no-store',
      })
      if (res.ok) {
        const json = await res.json()
        if (json.success && Array.isArray(json.data)) {
          if (typeof json.serverTime === 'number') {
            setServerTimeDelta(json.serverTime - Date.now())
          }
          if (typeof json.windowSeconds === 'number' && json.windowSeconds >= 5) {
            setLiveWindowSeconds(json.windowSeconds)
          }
          setTableOrders(json.data)
        }
      }
    } catch (err) {
      console.warn('Error fetching live table orders:', err)
    }
  }, [activeTableKey])

  // Clear cart items from a different restaurant when switching restaurant menus
  useEffect(() => {
    if (!urlRestaurantId) return
    setCart((prev) => {
      const entries = Object.entries(prev)
      if (entries.length === 0) return prev
      let changed = false
      const next: { [cartKey: string]: CartItem } = {}
      for (const [key, item] of entries) {
        if (!item.menuItem.restaurantId || item.menuItem.restaurantId === urlRestaurantId) {
          next[key] = item
        } else {
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [urlRestaurantId])

  useEffect(() => {
    if (isExploreView) {
      const delay = searchQuery.trim() ? 220 : 0
      const timer = setTimeout(() => {
        loadExploreData(1, false)
      }, delay)
      return () => {
        clearTimeout(timer)
        loadExploreAbortRef.current?.abort()
      }
    }
    loadMenu()
    loadLiveTables()
  }, [isExploreView, searchQuery, loadExploreData, loadMenu, loadLiveTables])

  // Refresh live table availability when opening table selector, cart drawer, or inline table picker
  useEffect(() => {
    if (showTableModal || isCartOpen || showCartTablePicker) {
      loadLiveTables(true)
    }
  }, [showTableModal, isCartOpen, showCartTablePicker, loadLiveTables])

  // Visibility-aware polling (faster 3s sync while Live Table Orders modal is open)
  useEffect(() => {
    fetchTableOrders()
    const pollIntervalMs = showOrdersModal ? 3000 : 6000
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        fetchTableOrders()
        loadLiveTables()
      }
    }, pollIntervalMs)

    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        fetchTableOrders()
        loadLiveTables()
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility)
    }

    return () => {
      clearInterval(timer)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility)
      }
    }
  }, [fetchTableOrders, loadLiveTables, showOrdersModal])

  // Detect appendOrderId from URL query (only activate if live add-on window is still open)
  useEffect(() => {
    const urlAppendId = searchParams?.get('appendOrderId')
    if (urlAppendId && tableOrders.length > 0) {
      const matched = tableOrders.find((o: any) => o.id === urlAppendId || o.orderNumber === urlAppendId)
      if (matched) {
        if (isLiveOrderAddonAvailable(matched, Date.now() + serverTimeDelta, liveWindowSeconds)) {
          setIsAppendMode(true)
          setAppendTargetOrder(matched)
        } else {
          setIsAppendMode(false)
          setAppendTargetOrder(null)
          setOrderError(
            `Live add-on timer for Order #${matched.orderNumber || matched.id} has expired. You can place a fresh order instead.`
          )
        }
      }
    }
  }, [searchParams, tableOrders, serverTimeDelta, liveWindowSeconds])

  // Auto-expire Append Mode the instant the target order's live add-on timer closes
  useEffect(() => {
    if (!isAppendMode || !appendTargetOrder) return
    const latestOrder =
      tableOrders.find(
        (o: any) =>
          o.id === appendTargetOrder.id ||
          (appendTargetOrder.orderNumber && o.orderNumber === appendTargetOrder.orderNumber)
      ) || appendTargetOrder

    if (latestOrder !== appendTargetOrder) {
      setAppendTargetOrder(latestOrder)
    }

    if (!isLiveOrderAddonAvailable(latestOrder, liveNow, liveWindowSeconds)) {
      setIsAppendMode(false)
      setAppendTargetOrder(null)
      setOrderError(
        `Live add-on window for Order #${latestOrder.orderNumber || latestOrder.id} has closed. Place a new order instead.`
      )
    }
  }, [isAppendMode, appendTargetOrder, tableOrders, liveNow, liveWindowSeconds])

  const selectAvailableTable = useCallback(
    (tableNum: string, tableId?: string | null) => {
      const clean = tableNum.trim()
      if (diningTables.length > 0) {
        const matched = findMatchingTable(diningTables, clean, tableId)
        if (matched && !isTableAvailableStatus(matched.status) && !isTableOwnedByCaller(matched)) {
          setTableSelectionError(formatUnavailableTableMessage(matched.tableNumber, matched.status))
          return
        }
      }
      setTableNumber(clean)
      setSelectedTableId(tableId || null)
      setManualTableInput(clean)
      setOrderMode('dine_in')
      setIsTableLocked(true)
      lastAppliedUrlTableRef.current =
        searchParams?.get('table')?.trim() || searchParams?.get('tableNumber')?.trim() || null
      setTableSelectionError(null)
      setOrderError(null)
      if (typeof window !== 'undefined') {
        localStorage.setItem('rms_customer_table', clean)
        localStorage.setItem('rms_customer_order_mode', 'dine_in')
      }
      setShowTableModal(false)
      setShowCartTablePicker(false)
    },
    [diningTables, isTableOwnedByCaller, searchParams]
  )

  // Handle manual table entry submission with strict occupancy validation
  const handleSetTable = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = manualTableInput.trim()
    if (!clean) return

    if (diningTables.length > 0) {
      const matched = findMatchingTable(diningTables, clean)
      if (!matched) {
        setTableSelectionError(
          `Table "${clean}" was not found. Please select one of the available tables above.`
        )
        return
      }
      if (!isTableAvailableStatus(matched.status) && !isTableOwnedByCaller(matched)) {
        setTableSelectionError(formatUnavailableTableMessage(matched.tableNumber, matched.status))
        return
      }
      selectAvailableTable(matched.tableNumber, matched.id)
      return
    }

    selectAvailableTable(clean)
  }

  // Precomputed O(1) cart quantity lookup per menuItemId
  const cartQtyByItemId = useMemo(() => {
    const map = new Map<string, number>()
    for (const ci of Object.values(cart)) {
      map.set(ci.menuItem.id, (map.get(ci.menuItem.id) || 0) + ci.quantity)
    }
    return map
  }, [cart])

  const getItemQtyInCart = useCallback(
    (itemId: string) => cartQtyByItemId.get(itemId) || 0,
    [cartQtyByItemId]
  )

  // Open Customization Modal (for new item or editing existing cart item)
  const openCustomizeModal = (
    item: CustomerMenuItem,
    cartKey?: string,
    existingCust?: ItemCustomization
  ) => {
    setCustomizingItem(item)
    setEditingCartKey(cartKey || null)

    if (existingCust) {
      setDraftSpice(existingCust.spiceLevel)
      setDraftVeg(existingCust.vegPreference)
      setDraftSauces(existingCust.sauces || [])
      setDraftCheese(existingCust.cheese)
      setDraftCheeseCost(existingCust.cheeseCost || 0)
      setDraftSpecialNote(existingCust.specialNote || '')
    } else {
      setDraftSpice(item.isSpicy ? 'Spicy' : 'Medium')
      setDraftVeg(item.isVeg ? 'Veg' : 'Non-Veg')
      setDraftSauces([])
      setDraftCheese('No Extra Cheese')
      setDraftCheeseCost(0)
      setDraftSpecialNote('')
    }
  }

  const toggleDraftSauce = (sauceId: string) => {
    setDraftSauces((prev) =>
      prev.includes(sauceId) ? prev.filter((s) => s !== sauceId) : [...prev, sauceId]
    )
  }

  const handleSelectCheese = (cheeseOption: { id: string; label: string; cost: number }) => {
    setDraftCheese(cheeseOption.id)
    setDraftCheeseCost(cheeseOption.cost)
  }

  const handleSaveCustomization = () => {
    if (!customizingItem) return

    const customization: ItemCustomization = {
      spiceLevel: draftSpice,
      vegPreference: draftVeg,
      sauces: draftSauces,
      cheese: draftCheese,
      cheeseCost: draftCheeseCost,
      specialNote: draftSpecialNote.trim() || undefined,
    }

    const instructionParts: string[] = []
    instructionParts.push(`Spice: ${draftSpice}`)
    instructionParts.push(draftVeg === 'Veg' ? 'Veg 🟢' : 'Non-Veg 🔴')
    if (draftCheeseCost > 0) {
      instructionParts.push(`${draftCheese} (+₹${draftCheeseCost})`)
    }
    if (draftSauces.length > 0) {
      instructionParts.push(`Sauce: ${draftSauces.join(', ')}`)
    }
    if (draftSpecialNote.trim()) {
      instructionParts.push(`Note: ${draftSpecialNote.trim()}`)
    }
    const specialInstructions = instructionParts.join(' • ')

    const unitPrice = customizingItem.price + draftCheeseCost
    const newKey = generateCartKey(customizingItem.id, customization)

    setCart((prev) => {
      const copy = { ...prev }

      if (editingCartKey && editingCartKey !== newKey) {
        const oldQty = copy[editingCartKey]?.quantity || 1
        delete copy[editingCartKey]
        copy[newKey] = {
          cartKey: newKey,
          menuItem: customizingItem,
          quantity: (copy[newKey]?.quantity || 0) + oldQty,
          unitPrice,
          customization,
          specialInstructions,
        }
      } else if (editingCartKey && editingCartKey === newKey) {
        copy[newKey] = {
          ...copy[newKey],
          unitPrice,
          customization,
          specialInstructions,
        }
      } else {
        copy[newKey] = {
          cartKey: newKey,
          menuItem: customizingItem,
          quantity: (copy[newKey]?.quantity || 0) + 1,
          unitPrice,
          customization,
          specialInstructions,
        }
      }

      return copy
    })

    setCustomizingItem(null)
    setEditingCartKey(null)
  }

  // Quick 1-click add from menu item cards
  const addToCart = (item: CustomerMenuItem) => {
    if (item.isAvailable === false || item.maxServings === 0) {
      const missingText =
        item.missingIngredients && item.missingIngredients.length > 0
          ? ` (${item.missingIngredients.join(', ')} not in inventory)`
          : ''
      setOrderError(`"${item.name}" is currently out of stock${missingText}.`)
      return
    }
    const matchingKey = Object.keys(cart).find((k) => cart[k].menuItem.id === item.id)
    if (matchingKey) {
      setCart((prev) => ({
        ...prev,
        [matchingKey]: {
          ...prev[matchingKey],
          quantity: prev[matchingKey].quantity + 1,
        },
      }))
    } else {
      const defaultCust: ItemCustomization = {
        spiceLevel: item.isSpicy ? 'Spicy' : 'Medium',
        vegPreference: item.isVeg ? 'Veg' : 'Non-Veg',
        sauces: [],
        cheese: 'No Extra Cheese',
        cheeseCost: 0,
      }
      const specialInstructions = `Spice: ${defaultCust.spiceLevel} • ${defaultCust.vegPreference === 'Veg' ? 'Veg 🟢' : 'Non-Veg 🔴'}`
      const newKey = generateCartKey(item.id, defaultCust)
      setCart((prev) => ({
        ...prev,
        [newKey]: {
          cartKey: newKey,
          menuItem: item,
          quantity: 1,
          unitPrice: item.price,
          customization: defaultCust,
          specialInstructions,
        },
      }))
    }
  }

  // Quick decrement from menu item cards
  const decrementCart = (itemId: string) => {
    const matchingKeys = Object.keys(cart).filter((k) => cart[k].menuItem.id === itemId)
    if (matchingKeys.length === 0) return
    const keyToDec = matchingKeys[matchingKeys.length - 1]
    decrementCartKey(keyToDec)
  }

  // Precise cart drawer operations by cartKey
  const decrementCartKey = (key: string) => {
    setCart((prev) => {
      const existing = prev[key]
      if (!existing) return prev
      if (existing.quantity <= 1) {
        const copy = { ...prev }
        delete copy[key]
        return copy
      }
      return {
        ...prev,
        [key]: {
          ...existing,
          quantity: existing.quantity - 1,
        },
      }
    })
  }

  const incrementCartKey = (key: string) => {
    setCart((prev) => {
      const existing = prev[key]
      if (!existing) return prev
      return {
        ...prev,
        [key]: {
          ...existing,
          quantity: existing.quantity + 1,
        },
      }
    })
  }

  const removeFromCartKey = (key: string) => {
    setCart((prev) => {
      const copy = { ...prev }
      delete copy[key]
      return copy
    })
  }

  // Calculate cart totals (using dynamic unitPrice including customization extras)
  const cartItemList = useMemo(() => Object.values(cart), [cart])
  const cartItemCount = useMemo(
    () => cartItemList.reduce((sum, item) => sum + item.quantity, 0),
    [cartItemList]
  )
  const cartSubtotal = useMemo(
    () =>
      cartItemList.reduce(
        (sum, item) => sum + (item.unitPrice ?? item.menuItem.price) * item.quantity,
        0
      ),
    [cartItemList]
  )
  // Dynamic Discount Calculation (First-Time 15%, Existing Customer / Review 10%)
  const isCouponMinOrderMet = cartSubtotal >= appliedCouponMinOrder
  const discountAmount = useMemo(() => {
    if (!appliedCoupon) return 0
    if (!isCouponMinOrderMet) return 0
    const percent = appliedCouponPercent > 0 ? appliedCouponPercent : (appliedCoupon === 'FIRST15' ? 15 : 10)
    return Math.round(cartSubtotal * (percent / 100) * 100) / 100
  }, [appliedCoupon, isCouponMinOrderMet, appliedCouponPercent, cartSubtotal])

  const taxableSubtotal = Math.max(0, cartSubtotal - discountAmount)
  const cartTax = Math.round(taxableSubtotal * 0.05 * 100) / 100
  const cartGrandTotal = Math.round((taxableSubtotal + cartTax) * 100) / 100

  // Coupon validation & application handlers
  const handleApplyCoupon = async (codeToApply?: string) => {
    const code = (codeToApply || couponInput).trim().toUpperCase()
    if (!code) {
      setCouponError('Please enter a coupon code')
      return
    }

    setValidatingCoupon(true)
    setCouponError(null)
    setCouponMessage(null)

    try {
      const res = await fetch('/api/customer/coupon/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ couponCode: code, subtotal: cartSubtotal }),
      })
      const data = await res.json()

      if (!res.ok || !data.success) {
        setCouponError(data.message || 'Invalid coupon code')
        return
      }

      setAppliedCoupon(code)
      setAppliedCouponPercent(data.discountPercent || (code === 'FIRST15' ? 15 : 10))
      setAppliedCouponMinOrder(data.minOrder ?? (code === 'FIRST15' ? 0 : 300))
      setCouponMessage(data.message)
      setCouponError(null)
    } catch (e) {
      // Offline / fallback verification
      if (code === 'FIRST15') {
        if (customerAuth && !customerAuth.isFirstOrder) {
          setCouponError(
            'The 15% discount is only valid on your first order. As an existing customer, you get 10% off on orders above ₹1,000 with EXISTING10 or your review discount!'
          )
        } else {
          setAppliedCoupon(code)
          setAppliedCouponPercent(15)
          setAppliedCouponMinOrder(0)
          setCouponMessage('15% First-Time Customer Discount Applied!')
        }
      } else if (code === 'EXISTING10' || code === 'WELCOME10') {
        setAppliedCoupon(code)
        setAppliedCouponPercent(10)
        setAppliedCouponMinOrder(1000)
        setCouponMessage(
          cartSubtotal >= 1000
            ? '10% Discount Applied on Order above ₹1,000!'
            : `Add ₹${(1000 - cartSubtotal).toFixed(2)} more to unlock 10% discount (Minimum order ₹1,000).`
        )
      } else if (code.startsWith('REVIEW10') || code.includes('REVIEW')) {
        setAppliedCoupon(code)
        setAppliedCouponPercent(10)
        setAppliedCouponMinOrder(300)
        setCouponMessage(
          cartSubtotal >= 300
            ? '10% Discount Applied!'
            : `Add ₹${(300 - cartSubtotal).toFixed(2)} more to unlock 10% discount.`
        )
      } else {
        setCouponError('Could not validate coupon code. Please try again.')
      }
    } finally {
      setValidatingCoupon(false)
    }
  }

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null)
    setAppliedCouponPercent(0)
    setAppliedCouponMinOrder(0)
    setCouponMessage(null)
    setCouponError(null)
  }

  // Derived Table Orders for Live Queue and Preparation
  const queueOrders = useMemo(
    () =>
      tableOrders.filter(
        (o) =>
          o.status === 'pending' ||
          o.status === 'confirmed' ||
          o.status === 'PENDING' ||
          o.status === 'CONFIRMED' ||
          o.status === 'accepted' ||
          o.status === 'ACCEPTED'
      ),
    [tableOrders]
  )

  const prepOrders = useMemo(
    () =>
      tableOrders.filter(
        (o) =>
          o.status === 'preparing' ||
          o.status === 'cooking' ||
          o.status === 'PREPARING'
      ),
    [tableOrders]
  )

  const readyOrServedOrders = useMemo(
    () =>
      tableOrders.filter(
        (o) =>
          o.status === 'ready' ||
          o.status === 'served' ||
          o.status === 'completed' ||
          o.status === 'READY' ||
          o.status === 'SERVED' ||
          o.status === 'COMPLETED'
      ),
    [tableOrders]
  )

  const totalActiveOrders = queueOrders.length + prepOrders.length

  const isSearchFocused = Boolean(searchQuery.trim() || selectedDishId)

  // Filtered Menu Items (single-pass filter + relevance ranking for search queries)
  const filteredItems = useMemo(() => {
    const trimmedQuery = searchQuery.trim().toLowerCase()
    const selectedCatLower = selectedCategory.toLowerCase()
    const scopedRestId =
      urlRestaurantId || (!showAllDishesWithoutRest ? activeRestaurant?.id : '') || ''

    const matched = menuItems.filter((item) => {
      // Strict restaurant scope guard (prevents cross-restaurant items during transitions)
      if (scopedRestId && item.restaurantId && item.restaurantId !== scopedRestId) {
        return false
      }

      // Exact dish selection from top search dropdown
      if (selectedDishId) {
        if (item.id !== selectedDishId) return false
      }

      // Category match
      if (selectedCategory !== 'all') {
        const matchesCat =
          item.categoryId === selectedCategory ||
          (item.category || '').toLowerCase() === selectedCatLower
        if (!matchesCat) return false
      }

      // Dietary match (Veg / Non-Veg)
      if (dietaryFilter === 'veg' && !item.isVeg) return false
      if (dietaryFilter === 'non-veg' && item.isVeg) return false

      // Search match (skipped when exact dishId is selected)
      if (!selectedDishId && trimmedQuery) {
        const matchName = item.name.toLowerCase().includes(trimmedQuery)
        const matchDesc = item.description?.toLowerCase().includes(trimmedQuery)
        const matchCat = item.category?.toLowerCase().includes(trimmedQuery)
        if (!matchName && !matchDesc && !matchCat) return false
      }

      return true
    })

    if (!selectedDishId && trimmedQuery && matched.length > 1) {
      return [...matched].sort((a, b) => {
        const aName = a.name.toLowerCase()
        const bName = b.name.toLowerCase()
        const aRank = aName === trimmedQuery ? 0 : aName.startsWith(trimmedQuery) ? 1 : aName.includes(trimmedQuery) ? 2 : 3
        const bRank = bName === trimmedQuery ? 0 : bName.startsWith(trimmedQuery) ? 1 : bName.includes(trimmedQuery) ? 2 : 3
        return aRank - bRank
      })
    }

    return matched
  }, [
    menuItems,
    selectedCategory,
    dietaryFilter,
    searchQuery,
    selectedDishId,
    urlRestaurantId,
    activeRestaurant?.id,
    showAllDishesWithoutRest,
  ])

  // Reset pagination to page 1 on filter/search change
  useEffect(() => {
    setCurrentPage(1)
  }, [selectedCategory, searchQuery, selectedDishId, dietaryFilter, itemsPerPage])

  // Pagination Calculations
  const totalPages = Math.max(1, Math.ceil(filteredItems.length / itemsPerPage))

  // Paginated slice of filtered items for optimized DOM rendering
  const paginatedItems = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage
    return filteredItems.slice(startIndex, startIndex + itemsPerPage)
  }, [filteredItems, currentPage, itemsPerPage])

  // Group paginated items by category for structured browsing
  const itemsByCategory = useMemo(() => {
    const map = new Map<string, CustomerMenuItem[]>()
    for (const item of paginatedItems) {
      const cat = item.category || 'Specialties'
      if (!map.has(cat)) map.set(cat, [])
      map.get(cat)!.push(item)
    }
    return map
  }, [paginatedItems])

  const handlePageChange = (newPage: number) => {
    const target = Math.max(1, Math.min(newPage, totalPages))
    setCurrentPage(target)
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 160, behavior: 'smooth' })
    }
  }

  const handleBack = useCallback(() => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back()
    } else {
      router.push('/dashboard')
    }
  }, [router])

  // Place Order handler
  const handlePlaceOrder = async () => {
    if (cartItemCount === 0) {
      setOrderError('Your cart is empty. Please add items before placing order.')
      return
    }

    if (orderMode === 'drive_in') {
      if (!locationData.vehicleNumber && !locationData.vehicleName && !locationData.landmarkNote && !isValidCoord(locationData.customerLat, locationData.customerLng)) {
        setIsDriveInModalOpen(true)
        setOrderError('Please enter your car name, vehicle number, or highway parking spot before placing order.')
        return
      }
    } else if (!isAppendMode) {
      if (!tableNumber) {
        setShowCartTablePicker(true)
        setIsCartOpen(true)
        setOrderError('Please select an available table above before confirming your order.')
        return
      }
      if (isSelectedTableUnavailable && matchedSelectedTable) {
        const msg = formatUnavailableTableMessage(
          matchedSelectedTable.tableNumber,
          matchedSelectedTable.status
        )
        setTableSelectionError(msg)
        setOrderError(msg)
        setShowCartTablePicker(true)
        setIsCartOpen(true)
        return
      }
    }

    try {
      setSubmitting(true)
      setOrderError(null)

      const finalTable = orderMode === 'drive_in'
        ? (locationData.vehicleNumber
          ? `🚗 ${locationData.vehicleNumber.trim().toUpperCase()}`
          : locationData.vehicleName
            ? `🚗 ${locationData.vehicleName.trim()}`
            : '🚗 Car Delivery')
        : tableNumber

      // ── Handle Append Mode (Attach to Existing Live Order) ──
      if (isAppendMode && appendTargetOrder) {
        if (!isLiveOrderAddonAvailable(appendTargetOrder, Date.now() + serverTimeDelta, liveWindowSeconds)) {
          setIsAppendMode(false)
          setAppendTargetOrder(null)
          setIsCartOpen(true)
          setOrderError(
            `Live add-on timer for Order #${appendTargetOrder.orderNumber || appendTargetOrder.id} has expired. Place a new order instead.`
          )
          return
        }

        const appendPayload = {
          orderId: appendTargetOrder.id,
          tableNumber: finalTable || appendTargetOrder.tableNumber || '1',
          customerName:
            customerAuth?.name ||
            (typeof window !== 'undefined' ? localStorage.getItem('rms_customer_name') : null) ||
            'Table Guest',
          customerPhone: customerWhatsappPhone.trim() || undefined,
          items: cartItemList.map((ci) => ({
            menuItemId: ci.menuItem.id,
            name: ci.menuItem.name,
            dishName: ci.menuItem.name,
            price: ci.unitPrice ?? ci.menuItem.price,
            quantity: ci.quantity,
            notes: ci.specialInstructions,
            isAddon: true,
          })),
        }

        const res = await fetch('/api/orders/live-addon', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(appendPayload),
        })

        const json = await res.json()
        if (!res.ok || !json.success) {
          if (res.status === 409 || json.code === 'ADDON_WINDOW_LOCKED') {
            setIsAppendMode(false)
            setAppendTargetOrder(null)
            fetchTableOrders()
          }
          if (json.code === 'INSUFFICIENT_INVENTORY' || json.code === 'ITEM_OUT_OF_STOCK') {
            loadMenu()
          }
          throw new Error(json.message || 'Failed to attach items to live order.')
        }

        // Successfully attached! Reset cart and append mode
        if (orderMode === 'dine_in') {
          markSessionOrderTable(
            finalTable || appendTargetOrder.tableNumber,
            matchedSelectedTable?.id || selectedTableId
          )
        }
        setCart({})
        setIsCartOpen(false)
        setIsAppendMode(false)
        setAppendTargetOrder(null)
        setOrderNotes('')
        setShowOrdersModal(true)
        await fetchTableOrders()
        return
      }

      const payload = {
        tableNumber: finalTable,
        tableId:
          orderMode === 'dine_in' ? matchedSelectedTable?.id || selectedTableId || undefined : undefined,
        orderType: orderMode === 'drive_in' ? 'drive_in' : 'dine_in',
        status: 'pending',
        notes: orderNotes.trim() || undefined,
        customerName:
          customerAuth?.name ||
          (typeof window !== 'undefined' ? localStorage.getItem('rms_customer_name') : null) ||
          undefined,
        customerPhone: customerWhatsappPhone.trim() || undefined,
        totalAmount: cartGrandTotal,
        couponCode: appliedCoupon && isCouponMinOrderMet ? appliedCoupon : undefined,
        discountAmount: appliedCoupon && isCouponMinOrderMet ? discountAmount : 0,
        discountPercentage: appliedCoupon && isCouponMinOrderMet ? (appliedCouponPercent || 10) : 0,
        vehicleName: orderMode === 'drive_in' ? (locationData.vehicleName?.trim() || undefined) : undefined,
        vehicleNumber: orderMode === 'drive_in' ? (locationData.vehicleNumber?.trim().toUpperCase() || undefined) : undefined,
        landmarkNote: orderMode === 'drive_in' ? (locationData.landmarkNote?.trim() || undefined) : undefined,
        customerLat: orderMode === 'drive_in' ? locationData.customerLat : undefined,
        customerLng: orderMode === 'drive_in' ? locationData.customerLng : undefined,
        locationAccuracy: orderMode === 'drive_in' ? locationData.locationAccuracy : undefined,
        isLocationLocked: orderMode === 'drive_in' ? true : undefined,
        items: cartItemList.map((ci) => ({
          menuItemId: ci.menuItem.id,
          name: ci.menuItem.name,
          price: ci.unitPrice ?? ci.menuItem.price,
          quantity: ci.quantity,
          specialInstructions: ci.specialInstructions,
        })),
      }

      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          ...(partyGroup?.id ? { partyGroupId: partyGroup.id } : {}),
          ...(partyMemberId ? { partyMemberId } : {}),
          ...(partyMemberName ? { partyMemberName } : {}),
          ...(assignedWaitlistInfo?.entryId || waitlistEntry?.id
            ? { waitlistEntryId: assignedWaitlistInfo?.entryId || waitlistEntry?.id }
            : {}),
          ...(!customerAuth?.id ? { guestSessionId: getGuestWaitlistSessionId() } : {}),
        }),
      })

      const json = await res.json()

      if (!res.ok || !json.success) {
        if (json.code === 'INSUFFICIENT_INVENTORY' || json.code === 'ITEM_OUT_OF_STOCK') {
          loadMenu()
        }
        if (
          res.status === 409 ||
          json.code === 'TABLE_OCCUPIED' ||
          json.code === 'TABLE_UNAVAILABLE' ||
          json.code === 'TABLE_NOT_FOUND'
        ) {
          loadLiveTables()
          setTableSelectionError(
            json.message || 'This table is no longer available. Please pick an available table.'
          )
          setTableNumber('')
          setSelectedTableId(null)
          setManualTableInput('')
          setIsTableLocked(false)
          if (typeof window !== 'undefined') {
            localStorage.removeItem('rms_customer_table')
          }
          setShowCartTablePicker(true)
          setIsCartOpen(true)
        }
        throw new Error(json.message || 'Failed to place order. Please try again.')
      }

      // Order created successfully
      if (orderMode === 'dine_in') {
        markSessionOrderTable(finalTable, matchedSelectedTable?.id || selectedTableId)
      }
      const confirmed: OrderConfirmationData = {
        ...json.data,
        items: cartItemList.map((ci) => ({
          name: ci.menuItem.name,
          quantity: ci.quantity,
          price: ci.unitPrice ?? ci.menuItem.price,
        })),
      }

      setConfirmedOrder(confirmed)
      setLiveStatus(confirmed.status || 'pending')
      setCart({})
      setIsCartOpen(false)
      setOrderNotes('')
      if (waitlistEntry || assignedWaitlistInfo) {
        appliedAssignmentKeyRef.current = null
        setWaitlistEntry(null)
        setAssignedWaitlistInfo(null)
        setWaitlistNotificationBanner(null)
        setWaitlistPosition(null)
        persistWaitlistEntry(null, customerAuth?.id || null)
        notifyWaitlistUpdated()
      }
      // Clear applied, prefilled, and saved coupon state upon order completion
      try {
        localStorage.removeItem('resto_saved_coupon')
      } catch (e) { }
      const usedReviewCoupon = Boolean(
        appliedCoupon && (appliedCoupon.startsWith('REVIEW10') || appliedCoupon.includes('REVIEW'))
      )
      setCouponInput('')
      setAppliedCoupon(null)
      setAppliedCouponPercent(0)
      setAppliedCouponMinOrder(0)
      setSavedReviewCoupon(null)
      setCouponMessage(null)
      setCouponError(null)
      // Optimistically mark customer as existing (no longer eligible for FIRST15) before background sync
      setCustomerAuth((prev) =>
        prev
          ? {
            ...prev,
            isFirstOrder: false,
            totalOrders: (prev.totalOrders || 0) + 1,
            ...(usedReviewCoupon ? { reviewDiscountClaimed: true } : {}),
          }
          : prev
      )
      // Instantly open live order tracker
      setShowOrdersModal(true)
      // Background non-blocking table orders, table availability & auth state refresh
      fetchTableOrders()
      loadLiveTables(true)
      refreshCustomerAuth()
    } catch (err: any) {
      console.error('Order creation failed:', err)
      setOrderError(err.message || 'Network error occurred while sending order. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  // Polling for live status of placed order
  useEffect(() => {
    if (!confirmedOrder?.id) return

    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/orders/${confirmedOrder.id}`)
        if (res.ok) {
          const json = await res.json()
          if (json.success && json.data) {
            setLiveStatus(json.data.status)
          }
        }
      } catch (e) {
        // silent retry
      }
    }, 4000)

    return () => clearInterval(interval)
  }, [confirmedOrder?.id])

  // Clean description helper to remove internal warehouse/SKU text
  const getCleanDescription = (desc?: string) => {
    if (!desc) return ''
    if (/sku:/i.test(desc) || /in stock:/i.test(desc)) {
      const stripped = desc
        .replace(/sku:\s*[^\s|]+\s*\|?\s*/gi, '')
        .replace(/in\s*stock:\s*[^|]+\s*\|?\s*/gi, '')
        .trim()
      return stripped
    }
    return desc
  }

  // Helper format table / vehicle badge (e.g. T12, Table 01, 🚗 DL 01 AB 1234)
  const displayTableBadge = useMemo(() => {
    if (orderMode === 'drive_in') {
      if (locationData.vehicleNumber) {
        return `🚗 ${locationData.vehicleNumber.trim().toUpperCase()}`
      }
      if (locationData.vehicleName) {
        return `🚗 ${locationData.vehicleName.trim()}`
      }
      return '🚗 Car Delivery'
    }
    if (!tableNumber) return 'No Table'
    let s = String(tableNumber).trim()
    if (/^tt\d+/i.test(s)) s = s.replace(/^tt(\d+)/i, 'T$1')
    if (/^t\d+/i.test(s)) return s.toUpperCase()
    if (/^\d+$/.test(s)) return `Table ${s.padStart(2, '0')}`
    return s
  }, [orderMode, locationData.vehicleName, locationData.vehicleNumber, tableNumber])

  // Single-pass O(N) category count index + active categories
  const categoryItemCounts = useMemo(() => {
    const byId = new Map<string, number>()
    const byName = new Map<string, number>()
    for (const item of menuItems) {
      if (item.categoryId) {
        byId.set(item.categoryId, (byId.get(item.categoryId) || 0) + 1)
      }
      const catName = (item.category || '').toLowerCase()
      if (catName) {
        byName.set(catName, (byName.get(catName) || 0) + 1)
      }
    }
    return { byId, byName }
  }, [menuItems])

  const getCategoryItemCount = useCallback(
    (cat: { id: string; name: string }) => {
      return (
        categoryItemCounts.byId.get(cat.id) ??
        categoryItemCounts.byName.get(cat.name.toLowerCase()) ??
        0
      )
    },
    [categoryItemCounts]
  )

  const activeCategories = useMemo(() => {
    return categories.filter((cat) => getCategoryItemCount(cat) > 0)
  }, [categories, getCategoryItemCount])

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-background text-foreground flex flex-col antialiased selection:bg-primary/20 transition-colors duration-200">
      {/* 1. TOP CUSTOMER HEADER */}
      <header className="sticky top-0 z-30 w-full bg-background/90 backdrop-blur-xl border-b border-border/70 px-3 sm:px-4 py-2.5 sm:py-3 shadow-xs">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2 sm:gap-3 min-w-0">
          {/* Back Button + Brand */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 sm:flex-initial">
            <Button
              variant="outline"
              size="sm"
              onClick={handleBack}
              className="h-8 sm:h-9 px-2 sm:px-3 rounded-xl border-border/80 hover:bg-muted text-foreground font-semibold gap-1.5 cursor-pointer shadow-2xs transition-all active:scale-95 shrink-0"
              title="Go Back"
              aria-label="Go Back"
            >
              <ArrowLeft className="size-4" />
              <span className="hidden sm:inline text-xs font-bold">Back</span>
            </Button>

            <Link href="/" className="flex items-center gap-2 sm:gap-3 hover:opacity-90 transition-opacity cursor-pointer min-w-0" title="Go to Home Page">
              <div className="size-9 sm:size-10 rounded-xl sm:rounded-2xl bg-gradient-to-tr from-primary to-indigo-600 text-primary-foreground flex items-center justify-center font-bold shadow-md shadow-primary/25 shrink-0">
                <UtensilsCrossed className="size-4 sm:size-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="text-sm sm:text-base font-black tracking-tight leading-none text-foreground truncate">
                    {isExploreView ? 'Explore Restaurants' : activeRestaurant?.name || 'RestoSphere'}
                  </h1>
                </div>
                <p className="text-[11px] text-muted-foreground font-medium mt-0.5 truncate">
                  {isExploreView
                    ? 'Discover restaurants & popular dishes before ordering'
                    : activeRestaurant?.cuisineType
                      ? `${activeRestaurant.cuisineType} · ${orderMode === 'drive_in' ? 'Drive-In' : 'Dine-In Menu'}`
                      : orderMode === 'drive_in'
                        ? 'Highway Food Cart / Car Ordering'
                        : 'Table Self-Ordering Menu'}
                </p>
              </div>
            </Link>
          </div>

          {/* Right Header Actions: Mode Toggle (Dine-In & Drive-In) + Live Orders + Cart */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto justify-end min-w-0">
            {/* 1. Dine-In Option (Editable Table Number) */}
            {!isExploreView && (
            <Button
              type="button"
              variant={orderMode === 'dine_in' ? 'default' : 'outline'}
              size="sm"
              onClick={() => {
                setOrderMode('dine_in')
                if (typeof window !== 'undefined') {
                  localStorage.setItem('rms_customer_order_mode', 'dine_in')
                }
                setManualTableInput(tableNumber || '')
                setShowTableModal(true)
              }}
              className={cn(
                'h-8 sm:h-9 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold gap-1 sm:gap-1.5 shadow-2xs cursor-pointer transition-all shrink-0',
                orderMode === 'dine_in'
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 shadow-emerald-600/20'
                  : 'border-border/80 text-muted-foreground hover:text-foreground hover:bg-muted/50'
              )}
              title="Dine-In - Click to select or edit table"
            >
              <UtensilsCrossed className="size-3.5 shrink-0" />
              <span>Dine-In</span>
              {tableNumber ? (
                <span className={cn(
                  'text-[10px] px-1.5 py-0.5 rounded-md font-extrabold flex items-center gap-0.5',
                  orderMode === 'dine_in'
                    ? 'bg-white/20 text-white'
                    : 'bg-muted text-foreground'
                )}>
                  {tableNumber.toLowerCase().startsWith('table') ? tableNumber : `Table ${tableNumber}`}
                  <Edit3 className="size-2.5 opacity-80" />
                </span>
              ) : (
                <span className="text-[10px] opacity-75 font-normal hidden sm:inline">(Set Table)</span>
              )}
            </Button>
            )}

            {/* 2. Drive-In Option (Compact Car Icon Button) */}
            {!isExploreView && (
            <Button
              type="button"
              variant={orderMode === 'drive_in' ? 'default' : 'outline'}
              size="icon"
              onClick={() => {
                setOrderMode('drive_in')
                if (typeof window !== 'undefined') {
                  localStorage.setItem('rms_customer_order_mode', 'drive_in')
                }
                setIsDriveInModalOpen(true)
              }}
              className={cn(
                'h-8 w-8 sm:h-9 sm:w-9 shrink-0 rounded-xl shadow-2xs cursor-pointer transition-all',
                orderMode === 'drive_in'
                  ? 'bg-amber-600 hover:bg-amber-700 text-white border-amber-600 shadow-amber-600/20'
                  : 'border-border/80 text-muted-foreground hover:text-foreground hover:bg-muted/50'
              )}
              aria-label="Drive-In (Car Spot)"
              title={
                locationData.vehicleNumber || locationData.vehicleName
                  ? `Drive-In (${locationData.vehicleNumber || locationData.vehicleName}) - Click to edit`
                  : 'Drive-In - Click to set vehicle / car spot'
              }
            >
              <Car className="size-4" />
            </Button>
            )}

            {/* Party Group / Host Limit Button (Dine-In) */}
            {!isExploreView && orderMode === 'dine_in' && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setPartyError(null)
                  setIsEditingPartyLimit(false)
                  loadLiveTables()
                  if (!partyHostName && customerAuth?.name) {
                    setPartyHostName(customerAuth.name)
                  }
                  if (!partyHostPhone && customerWhatsappPhone) {
                    setPartyHostPhone(customerWhatsappPhone)
                  }
                  if (partyGroup) {
                    setEditPartyLimitInput(String(partyGroup.perPersonLimit ?? 200))
                    setEditPartyGuestCount(String(partyGroup.expectedGuestCount ?? 10))
                    setEditPartyLimitType(partyGroup.limitType === 'hard' ? 'hard' : 'soft')
                    setPartyModalTab(partyMemberId ? 'qr' : 'join')
                  } else {
                    setPartyModalTab('host')
                  }
                  setShowPartyModal(true)
                }}
                className={cn(
                  'h-8 sm:h-9 px-2 sm:px-3 rounded-xl font-extrabold gap-1.5 shadow-xs cursor-pointer shrink-0',
                  partyGroup
                    ? 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
                    : 'border-border/80 text-muted-foreground hover:text-foreground'
                )}
                title="Party Host Limit & Group QR"
              >
                <Users className="size-3.5 shrink-0" />
                <span className="hidden sm:inline">
                  {partyGroup
                    ? partyGroup.billingMode === 'self_pay'
                      ? 'Party · Self-Pay'
                      : `Party · ₹${partyGroup.perPersonLimit || 0}/p`
                    : 'Party Host'}
                </span>
                {partyGroup && partyMemberId && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-amber-500/20 font-black">
                    ₹{myPartySpend.toFixed(0)}
                  </span>
                )}
              </Button>
            )}

            {/* Live Orders Button - Always prominent & blinking like home page */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowOrdersModal(true)}
              className="animate-live-blink h-8 sm:h-9 px-2.5 sm:px-3 rounded-xl text-[11px] sm:text-xs font-extrabold gap-1.5 border-[#E23744]/40 bg-[#E23744]/10 hover:bg-[#E23744]/20 text-[#E23744] dark:text-rose-400 shadow-xs cursor-pointer relative shrink-0"
              title="Track live table orders and kitchen status"
            >
              <span className="relative flex size-2 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#E23744] opacity-75" />
                <span className="relative inline-flex rounded-full size-2 bg-[#E23744]" />
              </span>
              <span>Live Orders</span>
              {tableOrders.length > 0 && (
                <span
                  className={cn(
                    'flex size-4.5 sm:size-5 items-center justify-center rounded-full text-[10px] font-black shadow-xs',
                    totalActiveOrders > 0
                      ? 'bg-[#E23744] text-white animate-pulse'
                      : 'bg-muted text-muted-foreground'
                  )}
                >
                  {tableOrders.length}
                </span>
              )}
            </Button>

            {/* Bring Bill / Pay Button (Desktop; mobile uses bottom dock) */}
            {!isExploreView && tableOrders.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowBillModal(true)}
                className="hidden sm:inline-flex h-9 px-3 rounded-xl font-extrabold gap-1.5 border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 shadow-xs cursor-pointer shrink-0"
                title="View itemized bill, tip waiter, or pay online"
              >
                <Receipt className="size-3.5 text-emerald-500" />
                <span>Bill & Tip</span>
              </Button>
            )}

            {/* Cart Icon Button with Counter (Desktop; mobile uses bottom dock) */}
            {!isExploreView && (
            <Button
              variant="default"
              size="sm"
              onClick={() => setIsCartOpen(true)}
              className="hidden sm:inline-flex relative h-9 px-3.5 rounded-xl font-extrabold gap-2 shadow-md shadow-primary/25 cursor-pointer shrink-0"
            >
              <ShoppingBag className="size-4" />
              <span>Cart</span>
              {cartItemCount > 0 && (
                <span className="flex size-5 items-center justify-center rounded-full bg-white text-primary text-[11px] font-black shadow-sm">
                  {cartItemCount}
                </span>
              )}
            </Button>
            )}

            {/* Mobile / Customer Light-Dark Theme Toggle */}
            <ThemeToggle showLabel={false} className="h-8 w-8 sm:h-9 sm:w-9 p-0 rounded-xl shrink-0" />
          </div>
        </div>
      </header>

      {/* ── WAITLIST TABLE AUTO-ASSIGNED NOTIFICATION BANNER ──────────────────────── */}
      {waitlistNotificationBanner && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[70] w-[calc(100%-2rem)] max-w-lg p-3.5 bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-600 text-white shadow-2xl rounded-2xl border border-white/25 flex items-center justify-between gap-3 animate-in slide-in-from-top-2"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="size-9 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
              <BellRing className="size-4.5 animate-bounce" />
            </div>
            <div className="min-w-0 text-xs">
              <p className="font-extrabold leading-snug">
                {waitlistNotificationBanner.message}
              </p>
              <p className="text-[11px] text-white/90 truncate">
                Automatically assigned — you can browse menu or place your order right away.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {cartItemCount > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsCartOpen(true)}
                className="h-8 px-3 text-xs font-bold bg-white text-emerald-700 border-white hover:bg-white/90 cursor-pointer shadow-sm"
              >
                View Cart
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setWaitlistNotificationBanner(null)}
              aria-label="Dismiss table notification"
              className="size-7 rounded-full text-white hover:bg-white/20 cursor-pointer"
            >
              <X className="size-4" />
            </Button>
          </div>
        </div>
      )}

      {/* ── APPEND MODE ACTIVE BANNER ──────────────────────── */}
      {isAppendMode && appendTargetOrder && (
        <div className="sticky top-16 z-30 p-3.5 bg-gradient-to-r from-orange-500 via-amber-500 to-orange-600 text-white shadow-xl rounded-2xl mx-4 my-2 flex items-center justify-between gap-3 animate-in slide-in-from-top-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="size-8 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
              <Flame className="size-4 animate-bounce" />
            </div>
            <div className="min-w-0 text-xs">
              <p className="font-extrabold truncate">
                Append Mode Active: Adding to Live Order #{appendTargetOrder.orderNumber || appendTargetOrder.id}
              </p>
              <p className="text-[11px] text-white/90 truncate">
                Newly selected dishes attach directly to your existing running table bill
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setIsAppendMode(false)
              setAppendTargetOrder(null)
            }}
            className="h-8 px-3 text-xs font-bold bg-white text-orange-600 border-white hover:bg-white/90 shrink-0 cursor-pointer shadow-sm"
          >
            Cancel Append
          </Button>
        </div>
      )}

      {/* 2. LIVE ORDER CONFIRMATION MODAL / SCREEN */}
      {confirmedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md p-4 overflow-y-auto animate-in fade-in">
          <div className="relative w-full max-w-lg bg-card border border-border shadow-2xl rounded-3xl overflow-hidden p-6 text-center space-y-5">
            {/* Success icon */}
            <div className="mx-auto size-16 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border-2 border-emerald-500/30">
              <CheckCircle2 className="size-9 animate-bounce" />
            </div>

            <div>
              <Badge className="mb-2 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 text-xs px-3 py-1">
                Order Received by Kitchen
              </Badge>
              <h2 className="text-2xl font-extrabold tracking-tight">Order Confirmed!</h2>
              <p className="text-xs text-muted-foreground mt-1">
                Your order has been sent to the kitchen display screen.
              </p>
            </div>

            {/* Reference Number & Table Details Card */}
            <div className="bg-muted/40 p-4 rounded-2xl border border-border/80 text-left space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-border/60">
                <span className="text-xs text-muted-foreground">Order Reference</span>
                <span className="font-mono font-bold text-sm text-primary">
                  {confirmedOrder.orderNumber}
                </span>
              </div>
              <div className="flex items-center justify-between pb-2 border-b border-border/60">
                <span className="text-xs text-muted-foreground">Dining Table</span>
                <span className="font-extrabold text-sm text-foreground flex items-center gap-1.5">
                  <Lock className="size-3 text-muted-foreground" />
                  {displayTableBadge}
                </span>
              </div>
              <div className="flex items-center justify-between pb-2 border-b border-border/60">
                <span className="text-xs text-muted-foreground">Live Status</span>
                <Badge
                  variant="outline"
                  className={`text-xs capitalize font-bold px-2.5 py-0.5 ${liveStatus === 'confirmed' || liveStatus === 'accepted'
                    ? 'border-blue-500/40 bg-blue-500/10 text-blue-600'
                    : liveStatus === 'preparing' || liveStatus === 'cooking'
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-600 animate-pulse'
                      : liveStatus === 'ready' || liveStatus === 'served'
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600'
                        : 'border-neutral-400 bg-neutral-100 dark:bg-neutral-800 text-foreground'
                    }`}
                >
                  <ChefHat className="size-3 mr-1" />
                  {liveStatus}
                </Badge>
              </div>
              <div className="flex items-center justify-between font-bold pt-1">
                <span className="text-sm">Total Amount</span>
                <span className="text-base text-primary">₹{confirmedOrder.totalAmount.toFixed(2)}</span>
              </div>
            </div>

            {/* Items Summary */}
            {confirmedOrder.items && confirmedOrder.items.length > 0 && (
              <div className="text-left text-xs bg-muted/20 p-3 rounded-xl border border-border/60 max-h-36 overflow-y-auto space-y-1.5">
                <p className="font-semibold text-muted-foreground mb-1">Ordered Items:</p>
                {confirmedOrder.items.map((it, idx) => (
                  <div key={idx} className="flex justify-between items-center text-foreground">
                    <span>
                      {it.quantity}x {it.name}
                    </span>
                    <span className="text-muted-foreground">₹{(it.price * it.quantity).toFixed(2)}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Status Timeline */}
            <div className="py-2">
              <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground px-2">
                <span className={liveStatus ? 'text-primary font-bold' : ''}>1. Received</span>
                <span className={liveStatus === 'preparing' || liveStatus === 'served' ? 'text-primary font-bold' : ''}>2. Preparing</span>
                <span className={liveStatus === 'served' || liveStatus === 'completed' ? 'text-emerald-600 font-bold' : ''}>3. Served</span>
              </div>
              <div className="w-full bg-muted h-2 rounded-full mt-1.5 overflow-hidden">
                <div
                  className="bg-primary h-full transition-all duration-500 rounded-full"
                  style={{
                    width:
                      liveStatus === 'completed' || liveStatus === 'served'
                        ? '100%'
                        : liveStatus === 'preparing' || liveStatus === 'ready'
                          ? '66%'
                          : '33%',
                  }}
                />
              </div>
            </div>

            {/* Actions */}
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => setConfirmedOrder(null)}
                className="flex-1 font-semibold rounded-xl h-11"
              >
                Order More Items
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 3. DINE-IN TABLE SELECTION / EDIT MODAL */}
      {showTableModal && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto animate-in fade-in"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowTableModal(false)
            }
          }}
        >
          <div className="relative w-full max-w-sm max-h-[90dvh] overflow-y-auto bg-card border border-border shadow-2xl rounded-3xl p-5 sm:p-6 text-center space-y-3.5 my-auto">
            <div className="flex justify-end absolute top-4 right-4">
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setShowTableModal(false)}
                className="size-7 rounded-full text-muted-foreground hover:text-foreground"
              >
                <X className="size-4" />
              </Button>
            </div>
            <div className="size-12 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto border border-emerald-500/20">
              <UtensilsCrossed className="size-6" />
            </div>
            <div>
              <h2 className="text-lg font-black text-foreground">Select Dine-In Table</h2>
              <p className="text-xs text-muted-foreground mt-1">
                Only available tables can be booked. Occupied tables are disabled.
              </p>
            </div>

            {tableSelectionError && (
              <div className="p-2.5 rounded-xl bg-destructive/10 border border-destructive/25 text-destructive text-xs font-semibold flex items-center justify-between gap-2 text-left">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertCircle className="size-4 shrink-0 mt-0.5" />
                  <span className="leading-snug">{tableSelectionError}</span>
                </div>
                {!waitlistEntry && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      setWaitlistError(null)
                      setShowWaitlistForm(true)
                    }}
                    className="h-7 px-2.5 rounded-lg text-[11px] font-bold bg-amber-500 hover:bg-amber-600 text-white cursor-pointer shrink-0"
                  >
                    Add to Waitlist
                  </Button>
                )}
              </div>
            )}

            {/* Live Table Selection Grid */}
            <div className="space-y-2 text-left pt-1">
              <div className="flex items-center justify-between px-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Restaurant Tables ({availableDiningTables.length} Available)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    loadLiveTables(true)
                    fetchWaitlistStatus(undefined, true)
                  }}
                  className="text-[10px] font-bold text-primary hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="size-2.5" />
                  Refresh
                </button>
              </div>

              {tablesLoading && diningTables.length === 0 ? (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  Checking live table availability...
                </div>
              ) : diningTables.length > 0 ? (
                <div
                  className={cn(
                    'grid grid-cols-2 gap-2 overflow-y-auto pr-0.5',
                    showWaitlistForm || waitlistEntry ? 'max-h-40' : 'max-h-52'
                  )}
                >
                  {diningTables.map((t) => {
                    const isOwnedByMe = isTableOwnedByCaller(t)
                    const isAvailable = isTableAvailableStatus(t.status) || isOwnedByMe
                    const isSelected =
                      Boolean(tableNumber) &&
                      (selectedTableId === t.id ||
                        t.tableNumber.toLowerCase() === tableNumber.toLowerCase())
                    const statusLabel =
                      isOwnedByMe && !isTableAvailableStatus(t.status)
                        ? t.status === 'occupied'
                          ? 'Your Table'
                          : 'Assigned'
                        : t.status === 'occupied'
                          ? 'Occupied'
                          : t.status === 'reserved'
                            ? 'Reserved'
                            : t.status === 'cleaning'
                              ? 'Cleaning'
                              : isAvailable
                                ? 'Available'
                                : 'Unavailable'

                    return (
                      <button
                        key={t.id}
                        type="button"
                        disabled={!isAvailable}
                        onClick={() => selectAvailableTable(t.tableNumber, t.id)}
                        title={
                          isAvailable
                            ? `Select ${t.tableNumber} (${t.capacity} seats)`
                            : formatUnavailableTableMessage(t.tableNumber, t.status)
                        }
                        className={cn(
                          'flex flex-col items-start gap-1 p-2.5 rounded-xl border text-left transition-all',
                          isAvailable
                            ? isSelected
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs cursor-pointer'
                              : 'bg-emerald-500/5 hover:bg-emerald-500/15 text-foreground border-emerald-500/30 cursor-pointer'
                            : 'bg-muted/40 text-muted-foreground border-border/60 opacity-60 cursor-not-allowed'
                        )}
                      >
                        <div className="w-full flex items-center justify-between gap-1">
                          <span className="text-xs font-extrabold truncate">{t.tableNumber}</span>
                          <span
                            className={cn(
                              'text-[9px] font-bold px-1.5 py-0.5 rounded-md shrink-0',
                              isSelected
                                ? 'bg-white/20 text-white'
                                : isAvailable
                                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                  : 'bg-destructive/15 text-destructive'
                            )}
                          >
                            {statusLabel}
                          </span>
                        </div>
                        <span
                          className={cn(
                            'text-[10px]',
                            isSelected ? 'text-white/85' : 'text-muted-foreground'
                          )}
                        >
                          Seats {t.capacity}
                        </span>
                      </button>
                    )
                  })}
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5 justify-center">
                  {['1', '2', '3', '4', '5', '6', '7', '8'].map((t) => {
                    const isSelected = manualTableInput === t || tableNumber === t
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => selectAvailableTable(t)}
                        className={cn(
                          'px-2.5 py-1 text-xs font-bold rounded-lg border transition-all cursor-pointer',
                          isSelected
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                            : 'bg-muted/60 hover:bg-muted text-foreground border-border/70'
                        )}
                      >
                        Table {t}
                      </button>
                    )
                  })}
                </div>
              )}

              {renderWaitlistSection()}

              {diningTables.length > 0 && availableDiningTables.length === 0 && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold text-center pt-1">
                  All dine-in tables are currently occupied. Please wait or use Car Drive-In.
                </p>
              )}
            </div>

            {!showWaitlistForm && (() => {
              const allTablesBooked = diningTables.length > 0 && availableDiningTables.length === 0
              const isManualInputDisabled = Boolean(waitlistEntry) || allTablesBooked
              return (
                <form
                  onSubmit={(e) => {
                    if (isManualInputDisabled) {
                      e.preventDefault()
                      return
                    }
                    handleSetTable(e)
                  }}
                  className={cn('space-y-3 pt-1', isManualInputDisabled && 'opacity-50')}
                >
                  <Input
                    type="text"
                    disabled={isManualInputDisabled}
                    placeholder={
                      waitlistEntry
                        ? waitlistEntry.preferredTable
                          ? `Waitlist active for ${formatTableLabel(waitlistEntry.preferredTable)}`
                          : 'Waitlist active — table auto-assigns'
                        : allTablesBooked
                        ? 'No tables available right now'
                        : 'Or enter available table (e.g. T2, Table 4)'
                    }
                    value={isManualInputDisabled ? '' : manualTableInput}
                    onChange={(e) => {
                      if (isManualInputDisabled) return
                      setManualTableInput(e.target.value)
                      setTableSelectionError(null)
                    }}
                    autoFocus={!isManualInputDisabled}
                    className={cn(
                      'text-center font-bold text-base h-11 rounded-xl',
                      isManualInputDisabled && 'cursor-not-allowed bg-muted/50'
                    )}
                  />
                  <Button
                    type="submit"
                    disabled={isManualInputDisabled || !manualTableInput.trim()}
                    className={cn(
                      'w-full h-11 rounded-xl font-bold bg-emerald-600 hover:bg-emerald-700 text-white',
                      isManualInputDisabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
                    )}
                  >
                    Confirm Available Table
                  </Button>
                </form>
              )
            })()}

            <div className="relative my-2">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t border-border" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-card px-2 text-muted-foreground text-[10px] font-bold">OR SWITCH MODE</span>
              </div>
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setShowTableModal(false)
                setOrderMode('drive_in')
                if (typeof window !== 'undefined') {
                  localStorage.setItem('rms_customer_order_mode', 'drive_in')
                }
                setIsDriveInModalOpen(true)
              }}
              className="w-full h-11 rounded-xl font-bold text-xs gap-2 border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 cursor-pointer"
            >
              <Car className="size-4" />
              <span>🚗 Switch to Highway Car Drive-In</span>
            </Button>
          </div>
        </div>
      )}

      {/* 4. LIVE TABLE ORDERS & REAL-TIME 5-STEP TRACKER MODAL */}
      {showOrdersModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md p-3 sm:p-4 overflow-hidden animate-in fade-in">
          <div className="relative w-full max-w-xl bg-card border border-border shadow-2xl rounded-3xl overflow-hidden flex flex-col max-h-[92vh] sm:max-h-[88vh] text-left">
            {/* Header */}
            <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-border/70 shrink-0 bg-muted/20 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="size-9 sm:size-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center font-bold shadow-xs shrink-0">
                  <Clock className="size-4.5 sm:size-5" />
                </div>
                <div>
                  <h2 className="text-sm sm:text-base font-extrabold text-foreground flex items-center gap-2">
                    Live Table Orders
                    {totalActiveOrders > 0 && (
                      <span className="size-2 rounded-full bg-emerald-500 animate-ping" />
                    )}
                  </h2>
                  <p className="text-[11px] sm:text-xs text-muted-foreground">
                    Live status tracking for {displayTableBadge} · updates automatically
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 rounded-xl text-muted-foreground hover:text-foreground cursor-pointer"
                  onClick={() => fetchTableOrders()}
                  title="Refresh Orders"
                >
                  <RefreshCw className="size-4" />
                </Button>
                <button
                  onClick={() => setShowOrdersModal(false)}
                  className="p-1.5 rounded-xl hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
                  aria-label="Close modal"
                >
                  <X className="size-5" />
                </button>
              </div>
            </div>

            {/* Orders List with Stepper */}
            <div className="overflow-y-auto flex-1 px-3.5 py-3 sm:px-6 sm:py-4 space-y-3 min-h-0 overscroll-contain">
              {tableOrders.length === 0 ? (
                <div className="py-14 text-center text-muted-foreground space-y-3">
                  <div className="size-12 rounded-2xl bg-muted/50 text-muted-foreground flex items-center justify-center mx-auto">
                    <ShoppingBag className="size-6 opacity-60" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-foreground">No orders placed yet for this table</p>
                    <p className="text-xs text-muted-foreground mt-1 max-w-xs mx-auto">
                      Explore the menu, add your favorite dishes to the cart, and place an order to track live progress here.
                    </p>
                  </div>
                  <Button
                    size="sm"
                    className="rounded-xl font-bold text-xs mt-2"
                    onClick={() => setShowOrdersModal(false)}
                  >
                    Browse Menu
                  </Button>
                </div>
              ) : (
                tableOrders.map((ord: any) => {
                  const stepInfo = getOrderLifecycleInfo(ord.status)
                  const itemsList = ord.items || []
                  const s = String(ord.status || '').toLowerCase().trim()
                  const isServed = s === 'served' || s === 'completed'
                  const canAddOnLiveOrder = isLiveOrderAddonAvailable(ord, liveNow, liveWindowSeconds)
                  // Show only 4 steps until staff marks it served! "Served" step only appears when served.
                  const activeSteps = isServed ? LIFECYCLE_STEPS : LIFECYCLE_STEPS.slice(0, 4)
                  const currentActiveIndex = isServed
                    ? 4
                    : Math.max(0, Math.min(activeSteps.length - 1, stepInfo.step - 1))
                  const progressPercent =
                    activeSteps.length > 1
                      ? (currentActiveIndex / (activeSteps.length - 1)) * 100
                      : 0

                  return (
                    <div
                      key={ord.id || ord.orderNumber}
                      className="p-3 sm:p-4 rounded-2xl bg-card border border-border/80 shadow-xs space-y-2.5 sm:space-y-3 hover:border-primary/40 transition-colors"
                    >
                      {/* Ticket Header */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                            <span className="font-mono font-bold text-xs sm:text-sm text-foreground truncate">
                              {ord.orderNumber || ord.id}
                            </span>
                            <Badge
                              variant="outline"
                              className={cn(
                                'text-[10px] font-extrabold capitalize px-2 py-0.5 shrink-0',
                                stepInfo.badgeColor
                              )}
                            >
                              {stepInfo.label}
                            </Badge>
                          </div>
                          <span className="text-[11px] text-muted-foreground font-medium block mt-0.5">
                            Placed {ord.createdAt ? new Date(ord.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'recently'}
                          </span>
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <div className="text-right leading-tight">
                            <span className="text-sm sm:text-base font-extrabold text-primary block">
                              ₹{Number(ord.totalAmount || ord.total || 0).toFixed(2)}
                            </span>
                            <span className="text-[10px] text-muted-foreground capitalize">
                              {ord.paymentStatus || 'Pending'}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap justify-end">
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => {
                                setSelectedOrderIdForBill(ord.fullId || ord.id || ord.orderNumber)
                                setShowOrdersModal(false)
                                setShowBillModal(true)
                              }}
                              className="h-6.5 px-2 text-[10px] sm:text-[11px] font-extrabold gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs cursor-pointer z-20 pointer-events-auto"
                              title="Bill only this specific order"
                            >
                              <Receipt className="size-3" />
                              <span>Bill</span>
                            </Button>
                            {canAddOnLiveOrder && (
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => {
                                  setIsAppendMode(true)
                                  setAppendTargetOrder(ord)
                                  setShowOrdersModal(false)
                                  setIsCartOpen(false)
                                }}
                                className="h-6.5 px-2 text-[10px] sm:text-[11px] font-extrabold gap-1 rounded-lg bg-orange-500 hover:bg-orange-600 text-white shadow-xs cursor-pointer z-20 pointer-events-auto"
                                title="Add dishes directly to this live order"
                              >
                                <Plus className="size-3" />
                                <span>Add on Live Order</span>
                              </Button>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* ── Visual Stepper Tracker (Compact & Responsive) ── */}
                      <div className="py-2.5 px-2.5 sm:px-3 bg-muted/30 rounded-xl sm:rounded-2xl border border-border/50">
                        <div className="flex items-center justify-between relative px-2 sm:px-4">
                          {/* Connector line container with strict bounds and overflow-hidden */}
                          <div className="absolute top-3 left-4 right-4 h-0.5 sm:h-1 z-0 overflow-hidden rounded-full bg-muted-foreground/20">
                            <div
                              className="h-full bg-gradient-to-r from-warning via-primary to-emerald-500 transition-all duration-500 rounded-full"
                              style={{
                                width: `${Math.max(0, Math.min(100, progressPercent))}%`,
                              }}
                            />
                          </div>

                          {activeSteps.map((st) => {
                            const isDone = isServed ? true : stepInfo.step > st.step
                            const isCurrent = isServed ? st.step === 5 : stepInfo.step === st.step
                            const StepIcon = st.icon

                            return (
                              <div key={st.step} className="flex flex-col items-center z-10 gap-1">
                                <div
                                  className={cn(
                                    'size-6 sm:size-7 rounded-full flex items-center justify-center text-[10px] font-bold transition-all duration-300',
                                    isDone && !isCurrent
                                      ? 'bg-emerald-500 text-black shadow-xs font-black'
                                      : isCurrent
                                        ? 'bg-primary text-primary-foreground ring-2 sm:ring-4 ring-primary/20 animate-pulse shadow-md font-black scale-105 sm:scale-110'
                                        : 'bg-card border border-border text-muted-foreground/60'
                                  )}
                                >
                                  {isDone && !isCurrent ? (
                                    <Check className="size-3 sm:size-3.5 stroke-[3]" />
                                  ) : (
                                    <StepIcon className="size-3 sm:size-3.5" />
                                  )}
                                </div>
                                <span
                                  className={cn(
                                    'text-[9px] sm:text-[10px] tracking-tight text-center leading-tight',
                                    isCurrent
                                      ? 'font-black text-foreground'
                                      : isDone
                                        ? 'font-bold text-emerald-600 dark:text-emerald-400'
                                        : 'text-muted-foreground/60 font-medium'
                                  )}
                                >
                                  {st.shortLabel}
                                </span>
                              </div>
                            )
                          })}
                        </div>

                        {/* Status Description Explainer */}
                        <div className="mt-2 sm:mt-2.5 p-2 rounded-lg sm:rounded-xl bg-background/90 border border-border/60 text-xs flex items-center gap-2">
                          <span className="font-bold text-foreground shrink-0 text-[10px] sm:text-[11px] uppercase tracking-wide">
                            Live Update:
                          </span>
                          <span className={cn('text-[11px] sm:text-xs font-semibold leading-snug', stepInfo.badgeColor.split(' ')[2])}>
                            {stepInfo.description}
                          </span>
                        </div>
                      </div>

                      {/* Real-time Prep Countdown & Live Add-on Window (Synced with Live Order Tracker) */}
                      {!['cancelled', 'refunded'].includes(s) && (
                        <OrderLiveTimingStrip
                          status={ord.status}
                          nowMs={liveNow}
                          estimatedPrepMinutes={ord.estimatedPrepMinutes}
                          cookingStartedAt={ord.cookingStartedAt}
                          estimatedCompletionTime={ord.estimatedCompletionTime}
                          preparedAt={ord.preparedAt}
                          liveBatch={ord.liveBatch}
                          defaultWindowSeconds={liveWindowSeconds}
                          onAppendClick={
                            canAddOnLiveOrder
                              ? () => {
                                  setIsAppendMode(true)
                                  setAppendTargetOrder(ord)
                                  setShowOrdersModal(false)
                                  setIsCartOpen(false)
                                }
                              : undefined
                          }
                        />
                      )}

                      {/* Car / Spot Delivery Badge in ticket */}
                      {(ord.vehicleNumber || ord.landmarkNote || isValidCoord(ord.customerLat, ord.customerLng)) && (
                        <div className="flex items-center justify-between p-2.5 rounded-xl bg-primary/10 border border-primary/25 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <Car className="size-4 text-primary shrink-0" />
                            <div className="min-w-0">
                              <span className="font-bold text-foreground block truncate">
                                {ord.vehicleNumber ? `Car: ${ord.vehicleNumber}` : 'Highway Car Delivery'}
                              </span>
                              {ord.landmarkNote && (
                                <span className="text-[11px] text-muted-foreground block truncate">
                                  📍 Spot: {ord.landmarkNote}
                                </span>
                              )}
                            </div>
                          </div>
                          {isValidCoord(ord.customerLat, ord.customerLng) && (
                            <a
                              href={`https://www.google.com/maps/dir/?api=1&destination=${ord.customerLat},${ord.customerLng}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[11px] text-primary hover:underline flex items-center gap-1 shrink-0 font-bold bg-background/80 px-2 py-1 rounded-lg border border-primary/20"
                            >
                              <Navigation className="size-3 text-primary" />
                              <span>Map</span>
                            </a>
                          )}
                        </div>
                      )}

                      {/* Ordered Items List with Real-Time Preparation Timing & Status */}
                      <div className="space-y-1.5 pt-1 text-xs border-t border-border/50">
                        <div className="flex items-center justify-between text-[11px] font-bold text-muted-foreground uppercase tracking-wider px-0.5">
                          <span>Ordered Items ({itemsList.length})</span>
                          <span className="text-[10px] font-normal lowercase text-muted-foreground/75">live status</span>
                        </div>
                        {itemsList.map((it: any, i: number) => {
                          const dishPrepMinutes = Number(it.prepTime || it.preparationTimeMinutes || 15)
                          const cookStartTime = ord.cookingStartedAt
                            ? new Date(ord.cookingStartedAt).getTime()
                            : ord.createdAt
                              ? new Date(ord.createdAt).getTime()
                              : liveNow
                          const elapsedMins = Math.max(0, Math.floor((liveNow - cookStartTime) / 60000))
                          const remainingMins = Math.max(1, dishPrepMinutes - elapsedMins)

                          const ordStatus = String(ord.status || '').toLowerCase().trim()
                          const isDishPending = ordStatus === 'pending'
                          const isDishAccepted = ordStatus === 'accepted' || ordStatus === 'confirmed'
                          const isDishCooking = ordStatus === 'preparing' || ordStatus === 'cooking'
                          const isDishReady = ordStatus === 'ready'
                          const isDishServed = ordStatus === 'served' || ordStatus === 'completed'

                          return (
                            <div key={i} className="p-2 sm:p-2.5 rounded-xl bg-muted/20 border border-border/40 space-y-1">
                              <div className="flex justify-between items-center text-foreground font-medium gap-2">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="size-5 rounded-md bg-primary/10 text-primary flex items-center justify-center font-bold text-[10px] shrink-0">
                                    {it.quantity}x
                                  </span>
                                  <span className="font-semibold text-xs text-foreground truncate">
                                    {it.name}
                                  </span>
                                </div>
                                <span className="text-foreground font-mono font-bold text-xs shrink-0">
                                  ₹{Number(it.total || (it.price || 0) * it.quantity).toFixed(2)}
                                </span>
                              </div>

                              {/* Real-time Dish Timing & Status Badge */}
                              <div className="flex items-center justify-between gap-1.5 flex-wrap">
                                <div className="flex items-center gap-1.5">
                                  {isDishPending && (
                                    <Badge variant="outline" className="text-[9px] font-bold bg-amber-500/15 text-amber-500 border-amber-500/30 gap-1 px-1.5 py-0 h-4">
                                      <Clock className="size-2 animate-spin text-amber-500" />
                                      <span>Pending Approval</span>
                                    </Badge>
                                  )}
                                  {isDishAccepted && (
                                    <Badge variant="outline" className="text-[9px] font-bold bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30 gap-1 px-1.5 py-0 h-4">
                                      <CheckCircle2 className="size-2 text-blue-500" />
                                      <span>Accepted · In Queue</span>
                                    </Badge>
                                  )}
                                  {isDishCooking && (
                                    <Badge variant="outline" className="text-[9px] font-extrabold bg-orange-500/15 text-orange-600 dark:text-orange-400 border-orange-500/30 gap-1 px-1.5 py-0 h-4">
                                      <Flame className="size-2 text-orange-500 animate-pulse" />
                                      <span>Cooking ({remainingMins}m left)</span>
                                    </Badge>
                                  )}
                                  {isDishReady && (
                                    <Badge variant="outline" className="text-[9px] font-bold bg-emerald-500/15 text-emerald-500 border-emerald-500/30 gap-1 px-1.5 py-0 h-4">
                                      <Sparkles className="size-2 text-emerald-500" />
                                      <span>Ready to Serve</span>
                                    </Badge>
                                  )}
                                  {isDishServed && (
                                    <Badge variant="outline" className="text-[9px] font-bold bg-sky-500/15 text-sky-500 border-sky-500/30 gap-1 px-1.5 py-0 h-4">
                                      <UtensilsCrossed className="size-2 text-sky-500" />
                                      <span>Served</span>
                                    </Badge>
                                  )}
                                </div>
                                <span className="text-[10px] text-muted-foreground font-mono">
                                  Prep ~{dishPrepMinutes}m
                                </span>
                              </div>

                              {(it.notes || it.specialInstructions) && (
                                <p className="text-[10px] text-amber-600 dark:text-amber-400 font-medium pl-1 truncate">
                                  ↳ {it.notes || it.specialInstructions}
                                </p>
                              )}
                            </div>
                          )
                        })}
                      </div>

                      {/* Order Special Notes */}
                      {ord.notes && (
                        <div className="text-[11px] text-muted-foreground bg-muted/30 p-2 rounded-xl border border-border/50 flex items-start gap-1.5">
                          <span className="font-semibold text-foreground">Note:</span>
                          <span>{ord.notes}</span>
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>

            {/* Footer */}
            <div className="px-4 py-2.5 sm:px-6 sm:py-3 border-t border-border/70 bg-card shrink-0 space-y-1.5">
              {tableOrders.length > 0 ? (
                <>
                  <div className="grid grid-cols-2 gap-2 sm:gap-2.5 w-full">
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full h-9 sm:h-9.5 rounded-xl font-semibold text-xs gap-1.5 border border-amber-500/40 bg-amber-500/5 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15 shadow-2xs cursor-pointer transition-all active:scale-[0.98] px-2.5 truncate"
                      onClick={() => {
                        if (tableOrders.length === 1 && !partyGroup) {
                          setSelectedOrderIdForBill(tableOrders[0].fullId || tableOrders[0].id || tableOrders[0].orderNumber)
                        } else {
                          setSelectedOrderIdForBill(null)
                        }
                        setShowOrdersModal(false)
                        setShowBillModal(true)
                      }}
                    >
                      <BellRing className="size-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span className="truncate">Ask for Bill</span>
                    </Button>

                    <Button
                      type="button"
                      variant="default"
                      className="w-full h-9 sm:h-9.5 rounded-xl font-bold text-xs bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 shadow-2xs shadow-emerald-600/20 cursor-pointer transition-all active:scale-[0.98] px-2.5 truncate"
                      onClick={() => {
                        if (tableOrders.length === 1 && !partyGroup) {
                          setSelectedOrderIdForBill(tableOrders[0].fullId || tableOrders[0].id || tableOrders[0].orderNumber)
                        } else {
                          setSelectedOrderIdForBill(null)
                        }
                        setShowOrdersModal(false)
                        setShowBillModal(true)
                      }}
                    >
                      <Receipt className="size-3.5 shrink-0" />
                      <span className="truncate">Settle Bill & Tip</span>
                    </Button>
                  </div>

                  <div className="flex items-center justify-center pt-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      className="w-auto px-4 h-7.5 rounded-full font-medium text-xs text-muted-foreground hover:text-foreground hover:bg-muted/60 border border-border/50 transition-all cursor-pointer shadow-2xs gap-1.5"
                      onClick={() => setShowOrdersModal(false)}
                    >
                      <ArrowLeft className="size-3 text-muted-foreground" />
                      <span>Continue Browsing Menu</span>
                    </Button>
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-center">
                  <Button
                    type="button"
                    variant="default"
                    className="w-auto px-5 h-8.5 rounded-xl font-bold text-xs cursor-pointer shadow-xs gap-1.5"
                    onClick={() => setShowOrdersModal(false)}
                  >
                    <ArrowLeft className="size-3" />
                    <span>Browse Menu</span>
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 4b. CUSTOMIZE DISH MODAL (Spices, Veg/Non-Veg, Sauces, Cheese, Chef Notes) */}
      {customizingItem && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 backdrop-blur-md p-4 overflow-y-auto animate-in fade-in"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setCustomizingItem(null)
              setEditingCartKey(null)
            }
          }}
        >
          <div className="relative w-full max-w-lg bg-card border border-border shadow-2xl rounded-3xl overflow-hidden p-5 sm:p-6 text-left space-y-4 max-h-[92vh] flex flex-col">
            {/* Modal Header */}
            <div className="flex items-start justify-between pb-3 border-b border-border/70">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-primary uppercase tracking-wide">
                    {editingCartKey ? 'Edit Customisation' : 'Customise Dish'}
                  </span>
                </div>
                <h2 className="text-lg font-black text-foreground mt-0.5">
                  {customizingItem.name}
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Base: ₹{customizingItem.price.toFixed(2)}
                  {draftCheeseCost > 0 && (
                    <span className="text-emerald-500 font-bold ml-1.5">
                      + ₹{draftCheeseCost} cheese
                    </span>
                  )}
                </p>
              </div>
              <button
                onClick={() => {
                  setCustomizingItem(null)
                  setEditingCartKey(null)
                }}
                className="p-1.5 rounded-xl hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="size-5" />
              </button>
            </div>

            {/* Scrollable Customization Options */}
            <div className="overflow-y-auto flex-1 space-y-4 pr-1">
              {/* 1. Veg / Non-Veg Preference */}
              <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <span>Dietary Preference</span>
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setDraftVeg('Veg')}
                    className={cn(
                      'flex items-center justify-center gap-2 p-3 rounded-2xl border text-xs font-bold transition-all cursor-pointer',
                      draftVeg === 'Veg'
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 ring-2 ring-emerald-500/30'
                        : 'border-border/80 hover:bg-muted text-muted-foreground'
                    )}
                  >
                    <span className="size-3.5 border-2 border-emerald-600 dark:border-emerald-500 rounded-sm flex items-center justify-center p-0.5">
                      <span className="size-1.5 bg-emerald-600 dark:bg-emerald-500 rounded-full" />
                    </span>
                    <span>Pure Veg 🟢</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDraftVeg('Non-Veg')}
                    className={cn(
                      'flex items-center justify-center gap-2 p-3 rounded-2xl border text-xs font-bold transition-all cursor-pointer',
                      draftVeg === 'Non-Veg'
                        ? 'border-rose-500 bg-rose-500/15 text-rose-600 dark:text-rose-400 ring-2 ring-rose-500/30'
                        : 'border-border/80 hover:bg-muted text-muted-foreground'
                    )}
                  >
                    <span className="size-3.5 border-2 border-rose-600 dark:border-rose-500 rounded-sm flex items-center justify-center p-0.5">
                      <span className="size-1.5 bg-rose-600 dark:border-rose-500 rounded-full" />
                    </span>
                    <span>Non-Veg 🔴</span>
                  </button>
                </div>
              </div>

              {/* 2. Spices Level */}
              <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Flame className="size-3.5 text-amber-500" />
                  <span>Spice Level</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {SPICE_OPTIONS.map((sp) => {
                    const isSelected = draftSpice === sp.id
                    return (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() => setDraftSpice(sp.id as any)}
                        className={cn(
                          'p-3 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-1',
                          isSelected
                            ? 'border-primary bg-primary/10 text-primary ring-2 ring-primary/25 shadow-xs'
                            : 'border-border/80 hover:bg-muted text-foreground'
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-extrabold text-xs">{sp.label}</span>
                          {isSelected && <Check className="size-3.5 text-primary stroke-[3]" />}
                        </div>
                        <span className="text-[10px] text-muted-foreground font-medium leading-tight">
                          {sp.desc}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* 3. Cheese Options */}
              <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <span>Cheese Customisation</span>
                </label>
                <div className="space-y-1.5">
                  {CHEESE_OPTIONS.map((ch) => {
                    const isSelected = draftCheese === ch.id
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => handleSelectCheese(ch)}
                        className={cn(
                          'w-full flex items-center justify-between p-2.5 rounded-2xl border text-left transition-all cursor-pointer',
                          isSelected
                            ? 'border-amber-500 bg-amber-500/10 text-amber-600 dark:text-amber-400 ring-2 ring-amber-500/25'
                            : 'border-border/80 hover:bg-muted text-foreground'
                        )}
                      >
                        <div className="flex items-center gap-2.5">
                          <div
                            className={cn(
                              'size-4 rounded-full border flex items-center justify-center transition-all',
                              isSelected
                                ? 'border-amber-500 bg-amber-500 text-black'
                                : 'border-muted-foreground/40'
                            )}
                          >
                            {isSelected && <span className="size-1.5 bg-black rounded-full" />}
                          </div>
                          <span className="text-xs font-bold">{ch.label}</span>
                        </div>
                        <span className="text-xs font-black text-primary">
                          {ch.cost > 0 ? `+₹${ch.cost}` : 'Included'}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* 4. Sauces & Dips (Multi-select) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-black uppercase tracking-wider text-muted-foreground">
                    Complimentary Sauces & Dips
                  </label>
                  <span className="text-[10px] text-muted-foreground font-semibold">
                    (Multi-select)
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {SAUCE_OPTIONS.map((sc) => {
                    const isChecked = draftSauces.includes(sc.id)
                    return (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => toggleDraftSauce(sc.id)}
                        className={cn(
                          'p-2.5 rounded-2xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2',
                          isChecked
                            ? 'border-emerald-500/60 bg-emerald-500/10 text-foreground ring-1 ring-emerald-500/30'
                            : 'border-border/80 hover:bg-muted text-muted-foreground'
                        )}
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-foreground leading-snug">
                            {sc.label}
                          </p>
                          <p className="text-[10px] text-muted-foreground truncate">{sc.desc}</p>
                        </div>
                        <div
                          className={cn(
                            'size-4 rounded-md border flex items-center justify-center shrink-0 transition-all',
                            isChecked
                              ? 'border-emerald-500 bg-emerald-500 text-black'
                              : 'border-muted-foreground/40'
                          )}
                        >
                          {isChecked && <Check className="size-3 stroke-[3]" />}
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* 5. Special Notes / Chef Instruction */}
              <div className="space-y-1.5">
                <label className="text-xs font-black uppercase tracking-wider text-muted-foreground">
                  Special Cooking Instructions (Optional)
                </label>
                <Textarea
                  placeholder="e.g. Extra crispy, less oil, separate chutney..."
                  value={draftSpecialNote}
                  onChange={(e) => setDraftSpecialNote(e.target.value)}
                  rows={2}
                  className="text-xs resize-none rounded-xl"
                />
              </div>
            </div>

            {/* Modal Footer with Live Dynamic Price and Save/Add Action */}
            <div className="pt-3 border-t border-border flex items-center justify-between gap-3">
              <div>
                <span className="text-[11px] text-muted-foreground block font-medium">
                  Item Total
                </span>
                <span className="text-base font-black text-foreground">
                  ₹{(customizingItem.price + draftCheeseCost).toFixed(2)}
                </span>
              </div>

              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    setCustomizingItem(null)
                    setEditingCartKey(null)
                  }}
                  className="rounded-xl font-bold text-xs h-10"
                >
                  Cancel
                </Button>
                <Button
                  onClick={handleSaveCustomization}
                  className="rounded-xl font-extrabold text-xs h-10 px-4 gap-2 shadow-md cursor-pointer"
                >
                  <Check className="size-4" />
                  <span>
                    {editingCartKey ? 'Update Item' : 'Add to Order'} · ₹
                    {(customizingItem.price + draftCheeseCost).toFixed(2)}
                  </span>
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4c. READ-ONLY DISH DETAILS MODAL (Tap any dish to inspect before ordering) */}
      {detailDish && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 backdrop-blur-md p-4 overflow-y-auto animate-in fade-in"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setDetailDish(null)
            }
          }}
        >
          <div className="relative w-full max-w-lg bg-card border border-border shadow-2xl rounded-3xl overflow-hidden text-left flex flex-col max-h-[90vh]">
            {/* Dish Cover Image */}
            <div className="relative h-52 sm:h-60 w-full bg-gradient-to-br from-orange-500/15 via-muted/40 to-background overflow-hidden shrink-0">
              {detailDish.image ? (
                <img
                  src={detailDish.image}
                  alt={detailDish.name}
                  className="size-full object-cover"
                />
              ) : (
                <div className="size-full flex flex-col items-center justify-center gap-2 text-muted-foreground">
                  <UtensilsCrossed className="size-12 text-[#E23744]/40" />
                  <span className="text-xs font-bold uppercase tracking-wider">
                    {detailDish.category || 'Chef Special'}
                  </span>
                </div>
              )}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/70 to-transparent" />

              <button
                type="button"
                onClick={() => setDetailDish(null)}
                aria-label="Close dish details"
                className="absolute top-3 right-3 size-9 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center backdrop-blur-sm transition-colors cursor-pointer"
              >
                <X className="size-4" />
              </button>

              <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold backdrop-blur-md',
                      detailDish.isVeg
                        ? 'bg-emerald-600/90 text-white'
                        : 'bg-rose-600/90 text-white'
                    )}
                  >
                    {detailDish.isVeg ? 'Veg' : 'Non-Veg'}
                  </span>
                  {detailDish.isSpicy && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/90 px-2.5 py-0.5 text-[11px] font-bold text-white">
                      <Flame className="size-3" />
                      Spicy
                    </span>
                  )}
                  {detailDish.isVegan && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-teal-600/90 px-2.5 py-0.5 text-[11px] font-bold text-white">
                      <Leaf className="size-3" />
                      Vegan
                    </span>
                  )}
                </div>

                <span className="inline-flex items-center gap-1 rounded-full bg-black/65 backdrop-blur-sm px-2.5 py-0.5 text-[11px] font-bold text-white">
                  <Clock className="size-3 text-amber-300" />
                  {detailDish.prepTime || 15} mins
                </span>
              </div>
            </div>

            {/* Dish Info Body */}
            <div className="p-5 sm:p-6 space-y-4 overflow-y-auto">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <span className="inline-block text-[11px] font-bold uppercase tracking-wider text-[#E23744]">
                    {detailDish.category || 'Popular Dish'}
                  </span>
                  <h2 className="text-xl font-black text-foreground leading-tight capitalize">
                    {detailDish.name}
                  </h2>
                </div>
                <span className="shrink-0 font-mono text-xl font-black text-[#E23744]">
                  ₹{Number(detailDish.price || 0).toFixed(2)}
                </span>
              </div>

              <p className="text-sm text-muted-foreground leading-relaxed">
                {getCleanDescription(detailDish.description) ||
                  'Freshly prepared to order by our kitchen team using authentic spices and quality ingredients.'}
              </p>

              {detailDish.allergens && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-300">
                  <strong className="font-bold">Allergen Info:</strong> {detailDish.allergens}
                </div>
              )}

              {detailDish.restaurantName && (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-border/70 bg-muted/40 p-3.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="size-9 rounded-xl bg-[#E23744]/10 text-[#E23744] flex items-center justify-center shrink-0">
                      <Store className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium text-muted-foreground">Served by</p>
                      <p className="text-sm font-extrabold text-foreground truncate">
                        {detailDish.restaurantName}
                      </p>
                    </div>
                  </div>
                  {detailDish.restaurantId && urlRestaurantId !== detailDish.restaurantId && (
                    <span className="text-[11px] font-bold text-[#E23744] shrink-0">
                      Explore Menu
                    </span>
                  )}
                </div>
              )}

              {/* Modal Actions */}
              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-border/60">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDetailDish(null)}
                  className="h-10 px-4 rounded-xl text-xs font-bold cursor-pointer"
                >
                  Close
                </Button>

                {detailDish.restaurantId && (isExploreView || urlRestaurantId !== detailDish.restaurantId) ? (
                  <Button
                    type="button"
                    onClick={() => handleOpenRestaurantMenu(detailDish.restaurantId!)}
                    className="h-10 px-5 rounded-xl text-xs font-extrabold gap-1.5 bg-[#E23744] hover:bg-[#CB202D] text-white shadow-md cursor-pointer"
                  >
                    <span>View {detailDish.restaurantName || 'Restaurant'} Menu</span>
                    <ArrowRight className="size-3.5" />
                  </Button>
                ) : detailDish.isAvailable !== false ? (
                  <Button
                    type="button"
                    onClick={() => {
                      addToCart(detailDish)
                      setDetailDish(null)
                    }}
                    className="h-10 px-5 rounded-xl text-xs font-extrabold gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white shadow-md cursor-pointer"
                  >
                    <Plus className="size-4" />
                    <span>Add to Cart · ₹{Number(detailDish.price || 0).toFixed(2)}</span>
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5. MAIN CONTENT AREA */}
      <main className="flex-1 max-w-5xl w-full mx-auto p-3 sm:p-4 space-y-4 sm:space-y-5 pb-28 min-w-0">
        {isExploreView ? (
          /* ── EXPLORE DISCOVERY VIEW (Restaurants + Popular Dishes — Zero Auto Cart) ── */
          <div className="space-y-6">
            {/* Search & Dietary Filter Row for Exploring */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <div className="relative flex-1">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search restaurants or popular dishes..."
                  className="pl-10 h-11 rounded-2xl bg-card border border-border/70 text-xs sm:text-sm shadow-2xs"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-1 cursor-pointer"
                    aria-label="Clear explore search"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setDietaryFilter((prev) => (prev === 'veg' ? 'all' : 'veg'))}
                  aria-pressed={dietaryFilter === 'veg'}
                  className={cn(
                    'flex items-center gap-2 h-11 px-3.5 rounded-2xl border text-xs font-bold transition-all shadow-2xs cursor-pointer',
                    dietaryFilter === 'veg'
                      ? 'bg-emerald-500/10 border-emerald-500/60 text-emerald-700 dark:text-emerald-400 font-extrabold'
                      : 'bg-card border-border/70 text-muted-foreground hover:text-foreground'
                  )}
                >
                  <span className="size-2.5 rounded-full bg-emerald-600 shrink-0" />
                  <span>Pure Veg</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDietaryFilter((prev) => (prev === 'non-veg' ? 'all' : 'non-veg'))}
                  aria-pressed={dietaryFilter === 'non-veg'}
                  className={cn(
                    'flex items-center gap-2 h-11 px-3.5 rounded-2xl border text-xs font-bold transition-all shadow-2xs cursor-pointer',
                    dietaryFilter === 'non-veg'
                      ? 'bg-rose-500/10 border-rose-500/60 text-rose-700 dark:text-rose-400 font-extrabold'
                      : 'bg-card border-border/70 text-muted-foreground hover:text-foreground'
                  )}
                >
                  <span className="size-2.5 rounded-full bg-rose-600 shrink-0" />
                  <span>Non-Veg</span>
                </button>
              </div>
            </div>

            {exploreError && (
              <div className="py-10 px-6 text-center bg-card rounded-3xl border border-destructive/20 space-y-3">
                <AlertCircle className="size-8 text-destructive mx-auto" />
                <h3 className="font-bold text-sm">Unable to load restaurants</h3>
                <p className="text-xs text-muted-foreground">{exploreError}</p>
                <Button size="sm" onClick={() => loadExploreData(1, false)} className="gap-1.5 rounded-xl cursor-pointer">
                  <RefreshCw className="size-3.5" /> Retry
                </Button>
              </div>
            )}

            {/* Section 1: Restaurants */}
            <section className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-extrabold tracking-tight text-foreground flex items-center gap-2">
                    <span>Restaurants</span>
                    {!exploreLoading && (
                      <Badge className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 text-[10px] font-bold">
                        {exploreTotalRestaurants || exploreRestaurants.length} Open
                      </Badge>
                    )}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Tap a restaurant card to explore its dedicated menu
                  </p>
                </div>
              </div>

              {exploreLoading && exploreRestaurants.length === 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {Array.from({ length: 2 }).map((_, idx) => (
                    <div key={idx} className="h-48 rounded-2xl border border-border/60 bg-card animate-pulse" />
                  ))}
                </div>
              ) : exploreRestaurants.length === 0 ? (
                <div className="rounded-2xl border border-border/70 bg-card p-6 text-center text-xs text-muted-foreground">
                  No restaurants matched your search.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {exploreRestaurants.map((rest) => {
                    const coverImage = rest.bannerUrl || rest.logoUrl
                    return (
                      <button
                        key={rest.id}
                        type="button"
                        onClick={() => handleOpenRestaurantMenu(rest.id)}
                        className="group text-left flex flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-xs hover:shadow-xl hover:border-[#E23744]/50 hover:-translate-y-0.5 transition-all duration-200 cursor-pointer"
                      >
                        <div className="relative h-36 w-full overflow-hidden bg-gradient-to-br from-[#2B090E] via-[#59121B] to-[#1A0D10]">
                          {coverImage ? (
                            <img
                              src={coverImage}
                              alt={rest.name}
                              loading="lazy"
                              className="size-full object-cover group-hover:scale-105 transition-transform duration-300"
                            />
                          ) : (
                            <div className="size-full flex items-center justify-center">
                              <Store className="size-10 text-white/30" />
                            </div>
                          )}
                          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />

                          <div className="absolute top-3 left-3">
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-black/55 backdrop-blur-md px-2.5 py-0.5 text-[10px] font-bold text-white border border-white/15">
                              <span className="size-1.5 rounded-full bg-emerald-400" />
                              Open Now
                            </span>
                          </div>

                          <div className="absolute bottom-3 left-3 right-3 flex items-center gap-2.5">
                            {rest.logoUrl ? (
                              <img
                                src={rest.logoUrl}
                                alt={rest.name}
                                className="size-10 rounded-xl object-cover border-2 border-white/80 bg-white shrink-0 shadow-md"
                              />
                            ) : (
                              <div className="size-10 rounded-xl bg-[#E23744] text-white flex items-center justify-center border-2 border-white/70 shrink-0 shadow-md">
                                <Store className="size-5" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="text-sm sm:text-base font-extrabold text-white truncate">
                                {rest.name}
                              </p>
                              <p className="text-[11px] text-white/85 truncate">
                                {rest.cuisineType || 'Multi-Cuisine Dining'}
                              </p>
                            </div>
                          </div>
                        </div>

                        <div className="p-3.5 flex-1 flex flex-col justify-between gap-3 w-full">
                          <div className="space-y-1">
                            {rest.address && (
                              <p className="text-xs text-muted-foreground flex items-center gap-1.5 truncate">
                                <MapPin className="size-3.5 text-[#E23744] shrink-0" />
                                <span className="truncate">{rest.address}</span>
                              </p>
                            )}
                            {rest.description && (
                              <p className="text-xs text-muted-foreground line-clamp-1">
                                {rest.description}
                              </p>
                            )}
                          </div>

                          <div className="pt-2.5 border-t border-border/60 flex items-center justify-between gap-2 w-full">
                            <span className="text-[11px] font-semibold text-muted-foreground">
                              {typeof rest.dishCount === 'number'
                                ? `${rest.dishCount} dishes available`
                                : 'View live menu'}
                            </span>
                            <span className="inline-flex items-center gap-1 h-8 px-3 rounded-xl text-xs font-bold bg-[#E23744]/10 text-[#E23744] group-hover:bg-[#E23744] group-hover:text-white transition-colors">
                              <span>Open Menu</span>
                              <ArrowRight className="size-3.5" />
                            </span>
                          </div>
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}

              {exploreHasMore && (
                <div className="flex justify-center pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={exploreLoading}
                    onClick={() => loadExploreData(explorePage + 1, true)}
                    className="h-9 px-5 rounded-xl text-xs font-bold cursor-pointer"
                  >
                    {exploreLoading ? 'Loading...' : 'Load More Restaurants'}
                  </Button>
                </div>
              )}
            </section>

            {/* Section 2: Popular Dishes (Photo + Price + Restaurant Badge — Tap for Details) */}
            <section className="space-y-3.5">
              <div>
                <h2 className="text-lg font-extrabold tracking-tight text-foreground flex items-center gap-2">
                  <Sparkles className="size-4 text-[#E23744]" />
                  <span>Popular Dishes</span>
                </h2>
                <p className="text-xs text-muted-foreground">
                  Famous dishes across restaurants — tap any dish to view full details
                </p>
              </div>

              {exploreLoading && exploreDishes.length === 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <div key={idx} className="h-56 rounded-2xl border border-border/60 bg-card animate-pulse" />
                  ))}
                </div>
              ) : exploreDishes.length === 0 ? (
                <div className="rounded-2xl border border-border/70 bg-card p-6 text-center text-xs text-muted-foreground">
                  No matching popular dishes found. Try clearing your filter or selecting a restaurant above.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {exploreDishes.map((dish) => (
                    <button
                      key={dish.id}
                      type="button"
                      onClick={() => setDetailDish(dish)}
                      className="group text-left flex flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-xs hover:shadow-xl hover:border-[#E23744]/40 hover:-translate-y-0.5 transition-all duration-200 cursor-pointer"
                    >
                      {/* Dish Photo */}
                      <div className="relative h-36 w-full overflow-hidden bg-gradient-to-br from-orange-500/10 via-muted/40 to-background">
                        {dish.image ? (
                          <img
                            src={dish.image}
                            alt={dish.name}
                            loading="lazy"
                            className="size-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        ) : (
                          <div className="size-full flex flex-col items-center justify-center gap-1.5 text-muted-foreground">
                            <UtensilsCrossed className="size-8 text-[#E23744]/40" />
                            <span className="text-[10px] font-bold uppercase tracking-wider">
                              {dish.category || 'Popular'}
                            </span>
                          </div>
                        )}
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/60 to-transparent" />

                        <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                          <span
                            className={cn(
                              'size-4 rounded-sm border-2 bg-white/95 flex items-center justify-center shadow-xs',
                              dish.isVeg ? 'border-emerald-600' : 'border-rose-600'
                            )}
                            title={dish.isVeg ? 'Vegetarian' : 'Non-Vegetarian'}
                          >
                            <span
                              className={cn(
                                'size-2 rounded-full',
                                dish.isVeg ? 'bg-emerald-600' : 'bg-rose-600'
                              )}
                            />
                          </span>
                          {dish.isSpicy && (
                            <span className="rounded-full bg-amber-500/90 px-2 py-0.5 text-[10px] font-bold text-white shadow-xs">
                              Spicy
                            </span>
                          )}
                        </div>

                        {dish.restaurantName && (
                          <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 rounded-full bg-black/65 backdrop-blur-sm px-2.5 py-0.5 text-[10px] font-bold text-white truncate">
                              <Store className="size-2.5 text-rose-300 shrink-0" />
                              <span className="truncate">{dish.restaurantName}</span>
                            </span>
                            <span className="rounded-full bg-black/65 backdrop-blur-sm px-2 py-0.5 text-[10px] font-bold text-white shrink-0">
                              {dish.prepTime || 15}m
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Dish Name & Price */}
                      <div className="p-3.5 flex-1 flex flex-col justify-between gap-2.5 w-full">
                        <div>
                          <h3 className="text-sm font-extrabold text-foreground group-hover:text-[#E23744] transition-colors line-clamp-1 capitalize">
                            {dish.name}
                          </h3>
                          <p className="text-xs text-muted-foreground line-clamp-1 mt-0.5">
                            {dish.description || dish.category || 'Chef special recipe'}
                          </p>
                        </div>

                        <div className="pt-2 border-t border-border/60 flex items-center justify-between gap-2 w-full">
                          <span className="font-mono text-base font-black text-foreground">
                            ₹{Number(dish.price || 0).toLocaleString('en-IN')}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-xl border border-[#E23744]/30 bg-[#E23744]/10 px-2.5 py-1 text-[11px] font-bold text-[#E23744] group-hover:bg-[#E23744] group-hover:text-white transition-colors">
                            <span>View Details</span>
                            <ArrowRight className="size-3" />
                          </span>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>
        ) : (
          <>
        {/* Live 20-Second Chef Preparation & Batch Add-on Banner (hidden during focused dish search) */}
        {!isSearchFocused && (
          <LiveBatchAddonBanner
            currentTableNumber={tableNumber || 'Table 1'}
            customerName="Menu Guest"
            onOrderPlaced={() => {
              if (orderMode === 'dine_in' && tableNumber) {
                markSessionOrderTable(tableNumber, matchedSelectedTable?.id || selectedTableId)
              }
              fetchTableOrders()
              loadLiveTables(true)
            }}
          />
        )}
        {/* Live Orders Status Quick Pill Banner */}
        {totalActiveOrders > 0 && (
          <div
            onClick={() => setShowOrdersModal(true)}
            className="flex items-center justify-between p-3.5 rounded-2xl bg-gradient-to-r from-amber-500/10 via-primary/10 to-emerald-500/10 border border-primary/30 shadow-xs cursor-pointer hover:border-primary transition-all"
          >
            <div className="flex items-center gap-2.5">
              <div className="size-8 rounded-xl bg-primary text-primary-foreground flex items-center justify-center font-bold">
                <ChefHat className="size-4 animate-bounce" />
              </div>
              <div>
                <p className="text-xs font-bold text-foreground">
                  {queueOrders.length > 0 && prepOrders.length > 0
                    ? `${queueOrders.length} in Queue · ${prepOrders.length} in Kitchen Prep`
                    : queueOrders.length > 0
                      ? `${queueOrders.length} order waiting in Kitchen Queue`
                      : `${prepOrders.length} order actively cooking in Kitchen`}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Tap to track live cooking progress & queue orders
                </p>
              </div>
            </div>
            <Button size="sm" variant="outline" className="h-7 text-xs font-bold rounded-lg border-primary/40">
              Track <ChevronRight className="size-3.5 ml-1" />
            </Button>
          </div>
        )}

        {/* Active Restaurant Banner (when viewing a specific restaurant's menu) */}
        {activeRestaurant && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-2xl border border-[#E23744]/25 bg-[#E23744]/5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="size-8 rounded-xl bg-[#E23744]/15 text-[#E23744] flex items-center justify-center shrink-0">
                <UtensilsCrossed className="size-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-foreground truncate">
                  Showing menu for {activeRestaurant.name}
                </p>
                <p className="text-[11px] text-muted-foreground truncate">
                  {[activeRestaurant.cuisineType, activeRestaurant.address]
                    .filter(Boolean)
                    .join(' · ') || `${menuItems.length} dishes available`}
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleClearRestaurantFilter}
              className="h-7 px-2.5 rounded-xl text-[11px] font-bold border-[#E23744]/30 text-[#E23744] hover:bg-[#E23744] hover:text-white cursor-pointer shrink-0"
            >
              All Restaurants
            </Button>
          </div>
        )}

        {/* Search & Vegetarian Filter Row */}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-2.5 w-full min-w-0">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => {
                const val = e.target.value
                setSearchQuery(val)
                if (selectedDishId) setSelectedDishId('')
                if (!val.trim() && (urlSearch || urlDishId)) {
                  clearUrlFilters(false)
                }
              }}
              placeholder="Search dishes, drinks, ingredients..."
              className="pl-10 h-11 rounded-2xl bg-card border border-border/70 text-xs sm:text-sm shadow-2xs focus-visible:ring-2 focus-visible:ring-primary/20"
            />
            {(searchQuery || selectedDishId) && (
              <button
                type="button"
                onClick={handleClearSearch}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-1 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>

          {/* Dietary Filter (Veg & Non-Veg) */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Veg Toggle */}
            <button
              type="button"
              onClick={() => setDietaryFilter((prev) => (prev === 'veg' ? 'all' : 'veg'))}
              aria-pressed={dietaryFilter === 'veg'}
              className={cn(
                'flex items-center gap-2 h-11 px-3 sm:px-3.5 rounded-2xl border text-xs font-bold transition-all shadow-2xs cursor-pointer select-none shrink-0',
                dietaryFilter === 'veg'
                  ? 'bg-emerald-500/10 border-emerald-500/60 text-emerald-700 dark:text-emerald-400 font-extrabold shadow-emerald-500/10'
                  : 'bg-card border-border/70 text-muted-foreground hover:text-foreground hover:border-border'
              )}
            >
              <span
                className={cn(
                  'size-2.5 rounded-full transition-all shrink-0',
                  dietaryFilter === 'veg'
                    ? 'bg-emerald-500 ring-4 ring-emerald-500/20'
                    : 'bg-emerald-600/60'
                )}
              />
              <span>Veg</span>
            </button>

            {/* Non-Veg Toggle */}
            <button
              type="button"
              onClick={() => setDietaryFilter((prev) => (prev === 'non-veg' ? 'all' : 'non-veg'))}
              aria-pressed={dietaryFilter === 'non-veg'}
              className={cn(
                'flex items-center gap-2 h-11 px-3 sm:px-3.5 rounded-2xl border text-xs font-bold transition-all shadow-2xs cursor-pointer select-none shrink-0',
                dietaryFilter === 'non-veg'
                  ? 'bg-rose-500/10 border-rose-500/60 text-rose-700 dark:text-rose-400 font-extrabold shadow-rose-500/10'
                  : 'bg-card border-border/70 text-muted-foreground hover:text-foreground hover:border-border'
              )}
            >
              <span
                className={cn(
                  'size-2.5 rounded-full transition-all shrink-0',
                  dietaryFilter === 'non-veg'
                    ? 'bg-rose-500 ring-4 ring-rose-500/20'
                    : 'bg-rose-600/60'
                )}
              />
              <span>Non-Veg</span>
            </button>
          </div>
        </div>

        {/* Focused Search Banner OR Full Category Pills Bar */}
        {isSearchFocused ? (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-2xl bg-primary/5 border border-primary/25">
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground min-w-0">
              <Search className="size-3.5 text-primary shrink-0" />
              <span className="truncate">
                Showing <strong className="font-black text-primary">{filteredItems.length}</strong>{' '}
                {filteredItems.length === 1 ? 'dish' : 'dishes'}
                {searchQuery.trim() ? ` for “${searchQuery.trim()}”` : ''}
              </span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleResetAllFilters}
              className="h-7 px-3 rounded-xl text-xs font-bold border-primary/30 hover:bg-primary hover:text-primary-foreground cursor-pointer shrink-0"
            >
              Show Full Menu
            </Button>
          </div>
        ) : (
          <div className="sticky top-[64px] z-20 -mx-3 sm:-mx-4 px-3 sm:px-4 py-2.5 bg-background/90 backdrop-blur-xl border-b border-border/50 flex items-center gap-2 overflow-x-auto no-scrollbar">
            <button
              onClick={() => setSelectedCategory('all')}
              className={cn(
                'px-4 py-2 rounded-full text-xs font-extrabold whitespace-nowrap transition-all cursor-pointer select-none',
                selectedCategory === 'all'
                  ? 'bg-primary text-primary-foreground shadow-sm shadow-primary/25'
                  : 'bg-card border border-border/70 text-muted-foreground hover:text-foreground hover:border-border'
              )}
            >
              All Items ({menuItems.length})
            </button>
            {activeCategories.map((cat) => {
              const count = getCategoryItemCount(cat)
              return (
                <button
                  key={cat.id}
                  onClick={() => setSelectedCategory(cat.id)}
                  className={cn(
                    'px-4 py-2 rounded-full text-xs font-extrabold whitespace-nowrap transition-all cursor-pointer select-none',
                    selectedCategory === cat.id
                      ? 'bg-primary text-primary-foreground shadow-sm shadow-primary/25'
                      : 'bg-card border border-border/70 text-muted-foreground hover:text-foreground hover:border-border'
                  )}
                >
                  {cat.name} ({count})
                </button>
              )
            })}
          </div>
        )}

        {/* Loading / Error States */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-32 rounded-2xl border border-border/60 bg-card/60 p-4 animate-pulse flex justify-between"
              >
                <div className="space-y-2.5 flex-1 pr-4">
                  <div className="h-4 w-12 bg-muted rounded" />
                  <div className="h-5 w-32 bg-muted rounded" />
                  <div className="h-3 w-48 bg-muted rounded" />
                  <div className="h-5 w-16 bg-muted rounded pt-1" />
                </div>
                <div className="size-24 rounded-2xl bg-muted shrink-0" />
              </div>
            ))}
          </div>
        ) : fetchError ? (
          <div className="py-12 px-6 text-center bg-card rounded-3xl border border-destructive/20 space-y-3">
            <AlertCircle className="size-8 text-destructive mx-auto" />
            <h3 className="font-bold text-sm">Unable to load menu</h3>
            <p className="text-xs text-muted-foreground">{fetchError}</p>
            <Button size="sm" onClick={loadMenu} className="gap-1.5 rounded-xl">
              <RefreshCw className="size-3.5" /> Retry
            </Button>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="py-16 text-center bg-card rounded-3xl border border-border/80 p-8 space-y-3">
            <UtensilsCrossed className="size-10 text-muted-foreground mx-auto opacity-50" />
            <h3 className="font-bold text-base">No available items found</h3>
            <p className="text-xs text-muted-foreground max-w-xs mx-auto">
              We couldn't find any dishes matching your filters. Try clearing search or selecting a different category.
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={handleResetAllFilters}
              className="rounded-xl text-xs cursor-pointer"
            >
              Reset Filters
            </Button>
          </div>
        ) : (
          /* Structured Dishes Grid */
          <div className="space-y-8 pt-2">
            {Array.from(itemsByCategory.entries()).map(([catName, items]) => (
              <section key={catName} className="space-y-3.5">
                <div className="flex items-center justify-between border-b border-border/70 pb-2">
                  <div className="flex items-center gap-2.5">
                    <span className="size-2 rounded-full bg-primary ring-4 ring-primary/20" />
                    <h2 className="text-sm font-black uppercase tracking-wider text-foreground">
                      {catName}
                    </h2>
                    <span className="text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-primary/10 text-primary">
                      {items.length} {items.length === 1 ? 'dish' : 'dishes'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {items.map((item) => {
                    const inCartQty = getItemQtyInCart(item.id)
                    const desc = getCleanDescription(item.description)
                    const isNonVeg = !item.isVeg || NON_VEG_NAME_REGEX.test(item.name || '')
                    const isOutOfStock = item.isAvailable === false || item.maxServings === 0
                    const missingList = item.missingIngredients || []
                    const isLowServings =
                      !isOutOfStock &&
                      item.maxServings !== null &&
                      item.maxServings !== undefined &&
                      item.maxServings <= 5

                    return (
                      <div
                        key={item.id}
                        className={cn(
                          'group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-border/70 bg-card p-4 shadow-2xs transition-all duration-300',
                          isOutOfStock
                            ? 'opacity-75 bg-muted/30 border-destructive/25'
                            : 'hover:bg-card/90 hover:shadow-xl hover:border-primary/40 hover:-translate-y-0.5'
                        )}
                      >
                        <div className="flex gap-3 sm:gap-4 items-start min-w-0">
                          {/* Left: Info */}
                          <div className="flex-1 min-w-0 flex flex-col h-full justify-between space-y-1.5">
                            <div>
                              {/* Dietary badge & prep time */}
                              <div className="flex items-center gap-2 flex-wrap mb-1">
                                {!isNonVeg ? (
                                  <span
                                    className="size-4 border-2 border-emerald-600 dark:border-emerald-500 rounded-sm flex items-center justify-center p-0.5 shrink-0 bg-emerald-50 dark:bg-emerald-950/40"
                                    title="Pure Vegetarian"
                                  >
                                    <span className="size-2 bg-emerald-600 dark:bg-emerald-500 rounded-full" />
                                  </span>
                                ) : (
                                  <span
                                    className="size-4 border-2 border-rose-600 dark:border-rose-500 rounded-sm flex items-center justify-center p-0.5 shrink-0 bg-rose-50 dark:bg-rose-950/40"
                                    title="Non-Vegetarian"
                                  >
                                    <span className="size-2 bg-rose-600 dark:border-rose-500 rounded-full" />
                                  </span>
                                )}

                                {item.isSpicy && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                                    <Flame className="size-3" />
                                    Spicy
                                  </span>
                                )}

                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                                  <Clock className="size-3" />
                                  {item.prepTime || 15}m
                                </span>

                                <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-amber-600 dark:text-amber-400 bg-amber-500/10 px-1.5 py-0.5 rounded-md">
                                  <Star className="size-2.5 fill-amber-500 text-amber-500" />
                                  {item.rating ? item.rating.toFixed(1) : '4.8'}
                                </span>

                                {isOutOfStock ? (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-destructive/10 text-destructive border border-destructive/25">
                                    <AlertCircle className="size-2.5" />
                                    {missingList.length > 0
                                      ? `Out of Stock (${missingList.slice(0, 2).join(', ')} missing)`
                                      : 'Out of Stock'}
                                  </span>
                                ) : isLowServings ? (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/25">
                                    Only {item.maxServings} left
                                  </span>
                                ) : null}
                              </div>

                              {/* Dish Name (tap to inspect details) */}
                              <button
                                type="button"
                                onClick={() =>
                                  setDetailDish({
                                    ...item,
                                    restaurantName: activeRestaurant?.name,
                                  })
                                }
                                className="text-left cursor-pointer group/title"
                              >
                                <h3 className="font-extrabold text-base text-foreground group-hover/title:text-primary transition-colors leading-snug capitalize tracking-tight">
                                  {item.name}
                                </h3>
                              </button>

                              {/* Clean Description / Tagline */}
                              {desc ? (
                                <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed mt-1">
                                  {desc}
                                </p>
                              ) : (
                                <p className="text-[11px] text-muted-foreground/75 italic line-clamp-1 mt-0.5">
                                  Chef prepared fresh with authentic ingredients
                                </p>
                              )}
                            </div>

                            {/* Price */}
                            <div className="pt-2">
                              <span className="text-base sm:text-lg font-black text-foreground font-mono tracking-tight">
                                ₹{item.price.toFixed(2)}
                              </span>
                            </div>
                          </div>

                          {/* Right: Dish Image / Add Button */}
                          <div className="flex flex-col items-center justify-between shrink-0 w-24 sm:w-28 gap-2">
                            {/* Image container (tap to inspect dish details) */}
                            <button
                              type="button"
                              onClick={() =>
                                setDetailDish({
                                  ...item,
                                  restaurantName: activeRestaurant?.name,
                                })
                              }
                              className="relative size-22 sm:size-26 rounded-2xl overflow-hidden bg-muted/30 border border-border/80 shadow-xs group-hover:shadow-md transition-all cursor-pointer block"
                              aria-label={`View details for ${item.name}`}
                            >
                              {item.image ? (
                                <img
                                  src={item.image}
                                  alt={item.name}
                                  className={cn(
                                    'size-full object-cover transition-transform duration-300',
                                    isOutOfStock ? 'grayscale opacity-60' : 'group-hover:scale-105'
                                  )}
                                  onError={(e) => {
                                    ; (e.target as HTMLElement).style.display = 'none'
                                  }}
                                />
                              ) : (
                                <div className="size-full flex flex-col items-center justify-center bg-gradient-to-br from-primary/10 via-muted/30 to-background p-2 text-center">
                                  <UtensilsCrossed className="size-7 text-primary/40 mb-1" />
                                  <span className="text-[10px] font-bold text-muted-foreground/60 uppercase tracking-wider">
                                    {item.category?.slice(0, 8) || 'Fresh'}
                                  </span>
                                </div>
                              )}
                            </button>

                            {/* Controls: Add or Quantity increment/decrement + Customise */}
                            <div className="w-full space-y-1">
                              {isOutOfStock ? (
                                <Button
                                  size="sm"
                                  disabled
                                  className="w-full h-8.5 rounded-xl bg-muted border border-border text-muted-foreground font-bold text-[11px] cursor-not-allowed"
                                >
                                  Unavailable
                                </Button>
                              ) : inCartQty === 0 ? (
                                <Button
                                  size="sm"
                                  onClick={() => addToCart(item)}
                                  className="w-full h-8.5 rounded-xl bg-white dark:bg-card border-2 border-emerald-600 dark:border-emerald-500 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white font-black text-xs shadow-xs hover:shadow-md active:scale-95 transition-all cursor-pointer flex items-center justify-center gap-1"
                                >
                                  <span>ADD</span>
                                  <Plus className="size-3.5 stroke-[3]" />
                                </Button>
                              ) : (
                                <div className="flex items-center justify-between w-full h-8.5 bg-emerald-600 text-white rounded-xl px-1.5 shadow-md shadow-emerald-600/25 font-bold">
                                  <button
                                    onClick={() => decrementCart(item.id)}
                                    className="size-6 flex items-center justify-center rounded-lg hover:bg-white/20 active:scale-90 transition-all cursor-pointer"
                                    aria-label="Decrease quantity"
                                  >
                                    <Minus className="size-3.5" />
                                  </button>
                                  <span className="font-black text-xs px-1 font-mono">
                                    {inCartQty}
                                  </span>
                                  <button
                                    onClick={() => addToCart(item)}
                                    className="size-6 flex items-center justify-center rounded-lg hover:bg-white/20 active:scale-90 transition-all cursor-pointer"
                                    aria-label="Increase quantity"
                                  >
                                    <Plus className="size-3.5" />
                                  </button>
                                </div>
                              )}

                              {!isOutOfStock && (
                                <button
                                  type="button"
                                  onClick={() => openCustomizeModal(item)}
                                  className="w-full text-[10px] font-bold text-muted-foreground hover:text-emerald-600 dark:hover:text-emerald-400 flex items-center justify-center gap-1 transition-colors cursor-pointer py-0.5"
                                  title="Customise Spices, Veg/Non-Veg, Sauces & Cheese"
                                >
                                  <SlidersHorizontal className="size-2.5 text-emerald-600 dark:text-emerald-400" />
                                  <span>Customisable</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            ))}
          </div>
        )}

        {/* 4b. PAGINATION CONTROLS */}
        {!loading && !fetchError && filteredItems.length > 0 && (
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-6 pb-2 border-t border-border/60">
            {/* Range info and items per page selector */}
            <div className="flex items-center gap-3 text-xs text-muted-foreground font-medium flex-wrap">
              <span>
                Showing{' '}
                <strong className="text-foreground font-bold">
                  {Math.min((currentPage - 1) * itemsPerPage + 1, filteredItems.length)}
                </strong>
                –
                <strong className="text-foreground font-bold">
                  {Math.min(currentPage * itemsPerPage, filteredItems.length)}
                </strong>{' '}
                of <strong className="text-foreground font-bold">{filteredItems.length}</strong> dishes
              </span>

              {/* Items per page selector */}
              <div className="flex items-center gap-1 pl-2 border-l border-border/60">
                <span className="text-[11px] text-muted-foreground hidden sm:inline">Per page:</span>
                {[6, 8, 12, 24].map((size) => (
                  <button
                    key={size}
                    onClick={() => setItemsPerPage(size)}
                    className={cn(
                      'px-2 py-0.5 rounded-md text-[11px] font-bold transition-all cursor-pointer',
                      itemsPerPage === size
                        ? 'bg-primary text-primary-foreground shadow-2xs'
                        : 'hover:bg-muted text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {size}
                  </button>
                ))}
              </div>
            </div>

            {/* Page navigation buttons */}
            {totalPages > 1 && (
              <div className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handlePageChange(currentPage - 1)}
                  disabled={currentPage === 1}
                  className="h-8 px-2.5 rounded-xl text-xs font-bold gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="size-3.5" />
                  <span className="hidden sm:inline">Prev</span>
                </Button>

                <div className="flex items-center gap-1">
                  {Array.from({ length: totalPages }, (_, i) => i + 1)
                    .filter((p) => {
                      return p === 1 || p === totalPages || Math.abs(p - currentPage) <= 1
                    })
                    .map((p, idx, arr) => {
                      const prev = arr[idx - 1]
                      const showEllipsis = prev && p - prev > 1

                      return (
                        <React.Fragment key={p}>
                          {showEllipsis && (
                            <span className="text-muted-foreground text-xs px-1 select-none">…</span>
                          )}
                          <button
                            onClick={() => handlePageChange(p)}
                            className={cn(
                              'size-8 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center select-none',
                              currentPage === p
                                ? 'bg-primary text-primary-foreground shadow-xs scale-105'
                                : 'border border-border/80 hover:bg-muted text-muted-foreground hover:text-foreground'
                            )}
                          >
                            {p}
                          </button>
                        </React.Fragment>
                      )
                    })}
                </div>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handlePageChange(currentPage + 1)}
                  disabled={currentPage === totalPages}
                  className="h-8 px-2.5 rounded-xl text-xs font-bold gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <span className="hidden sm:inline">Next</span>
                  <ChevronRight className="size-3.5" />
                </Button>
              </div>
            )}
          </div>
        )}
          </>
        )}
      </main>

      {/* 5. STICKY BOTTOM CART FLOATING BAR (DESKTOP) - Mobile uses the unified bottom action dock */}
      {!isExploreView && cartItemCount > 0 && !isCartOpen && (
        <div className="hidden sm:block fixed bottom-5 inset-x-4 max-w-lg mx-auto z-40 animate-in slide-in-from-bottom-5 duration-300">
          <button
            onClick={() => setIsCartOpen(true)}
            className="w-full flex items-center justify-between px-5 py-3.5 bg-primary text-primary-foreground rounded-2xl shadow-2xl hover:brightness-105 active:scale-[0.99] transition-all cursor-pointer font-bold border border-primary-foreground/20"
          >
            <div className="flex items-center gap-3">
              <div className="size-9 rounded-xl bg-white/20 flex items-center justify-center text-xs font-black shadow-inner">
                {cartItemCount}
              </div>
              <div className="text-left leading-tight">
                <p className="text-[11px] font-semibold text-primary-foreground/85 uppercase tracking-wide">
                  {cartItemCount === 1 ? '1 Dish' : `${cartItemCount} Dishes`} Added
                </p>
                <p className="text-base font-extrabold tracking-tight">
                  ₹{cartGrandTotal.toFixed(2)}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 text-xs font-black bg-white/20 px-3.5 py-1.5 rounded-xl">
              <span>View Cart</span>
              <ArrowRight className="size-4" />
            </div>
          </button>
        </div>
      )}

      {/* 6. CART DRAWER / SIDE SHEET */}
      {isCartOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="relative w-full max-w-full sm:max-w-md bg-card border-l border-border h-full flex flex-col shadow-2xl animate-in slide-in-from-right duration-200 min-w-0">
            {/* Drawer Header */}
            <div className="p-4 border-b border-border flex items-center justify-between bg-muted/30">
              <div className="flex items-center gap-2">
                <ShoppingBag className="size-5 text-primary" />
                <h2 className="font-extrabold text-base">Your Order</h2>
              </div>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsCartOpen(false)}
                className="size-8 rounded-full"
              >
                <X className="size-4" />
              </Button>
            </div>

            {/* Mode Switcher: Table Dine-In vs Highway Car Drive-In */}
            <div className="px-4 pt-3 pb-2 bg-muted/20 border-b border-border/50">
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-muted/50 rounded-xl border border-border/80">
                <button
                  type="button"
                  onClick={() => {
                    setOrderMode('dine_in')
                    if (typeof window !== 'undefined') {
                      localStorage.setItem('rms_customer_order_mode', 'dine_in')
                    }
                  }}
                  className={cn(
                    'flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer',
                    orderMode === 'dine_in'
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <UtensilsCrossed className="size-3.5" />
                  <span>Table Dine-In</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOrderMode('drive_in')
                    if (typeof window !== 'undefined') {
                      localStorage.setItem('rms_customer_order_mode', 'drive_in')
                    }
                    if (!locationData.vehicleNumber && !locationData.landmarkNote) {
                      setIsDriveInModalOpen(true)
                    }
                  }}
                  className={cn(
                    'flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer',
                    orderMode === 'drive_in'
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <Car className="size-3.5" />
                  <span>🚗 Car Drive-In</span>
                </button>
              </div>
            </div>

            {/* Table Number or Drive-In Spot Details */}
            {orderMode === 'drive_in' ? (
              <div className="p-4 bg-primary/10 border-b border-primary/20 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="size-8 rounded-xl bg-primary text-primary-foreground flex items-center justify-center shrink-0 shadow-xs">
                      <Car className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] text-muted-foreground font-medium">Highway Delivery For</p>
                      <p className="text-sm font-extrabold text-foreground truncate">
                        {locationData.vehicleName && locationData.vehicleNumber
                          ? `🚗 ${locationData.vehicleName} (${locationData.vehicleNumber})`
                          : locationData.vehicleNumber
                            ? `🚗 ${locationData.vehicleNumber}`
                            : locationData.vehicleName
                              ? `🚗 ${locationData.vehicleName}`
                              : 'Car Spot Unset'}
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setIsDriveInModalOpen(true)}
                    className="h-7 text-xs font-bold px-2.5 gap-1.5 border-primary/40 text-primary hover:bg-primary/10 cursor-pointer shrink-0"
                  >
                    <Edit3 className="size-3" />
                    <span>{locationData.vehicleName || locationData.vehicleNumber || locationData.landmarkNote ? 'Edit Spot' : 'Set Spot'}</span>
                  </Button>
                </div>

                {/* Spot / Pre-set note point & GPS Status Badge */}
                <div className="p-2.5 rounded-xl bg-card border border-border/80 space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between gap-1 text-muted-foreground">
                    <span className="flex items-center gap-1 font-semibold text-foreground">
                      <MapPin className="size-3 text-primary shrink-0" />
                      Local Note Point:
                    </span>
                    <span className="font-bold text-foreground text-right truncate max-w-[190px]">
                      {locationData.landmarkNote || 'Not chosen (Tap Edit to choose)'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-1 text-muted-foreground">
                    <span className="flex items-center gap-1 font-semibold text-foreground">
                      <Compass className="size-3 text-primary shrink-0" />
                      GPS Tracking:
                    </span>
                    {isValidCoord(locationData.customerLat, locationData.customerLng) ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-extrabold">
                        <CheckCircle2 className="size-3" />
                        Acquired ({locationData.locationAccuracy ? `±${locationData.locationAccuracy}m` : 'Active'})
                      </span>
                    ) : (
                      <span className="text-muted-foreground/70 italic">GPS optional (tap Edit to capture)</span>
                    )}
                  </div>

                  <p className="text-[10px] text-muted-foreground/80 pt-1 border-t border-border/40">
                    Waiters will deliver food directly to your vehicle outside.
                  </p>
                </div>
              </div>
            ) : (
              <div className="p-4 bg-primary/5 border-b border-primary/10 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {tableNumber && !isSelectedTableUnavailable ? (
                      <Lock className="size-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <AlertCircle className="size-4 text-amber-500 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-[11px] text-muted-foreground font-medium">
                        {isAppendMode ? 'Appending to Table' : 'Select Available Table'}
                      </p>
                      <p className="text-sm font-extrabold text-foreground truncate">
                        {tableNumber && !isSelectedTableUnavailable
                          ? displayTableBadge
                          : 'Choose a table to confirm order'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {tableNumber && !isSelectedTableUnavailable && (
                      <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30">
                        {isAssignedWaitlistTable ? 'Assigned' : 'Available'}
                      </Badge>
                    )}
                    {!isAppendMode && (
                      <Button
                        type="button"
                        variant={tableNumber && !isSelectedTableUnavailable ? 'ghost' : 'outline'}
                        size="sm"
                        onClick={() => {
                          loadLiveTables(true)
                          setShowCartTablePicker((prev) => !prev)
                        }}
                        className="h-6 text-[10px] px-2 text-primary hover:bg-primary/10 cursor-pointer"
                      >
                        {tableNumber && !isSelectedTableUnavailable
                          ? showCartTablePicker
                            ? 'Done'
                            : 'Change'
                          : showCartTablePicker
                            ? 'Hide'
                            : 'Tables'}
                      </Button>
                    )}
                  </div>
                </div>

                {/* Inline Available Table Selector inside Cart */}
                {!isAppendMode && (!tableNumber || isSelectedTableUnavailable || showCartTablePicker) && (
                  <div className="rounded-xl border border-border/80 bg-card p-2.5 space-y-2">
                    <div className="flex items-center justify-between px-0.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Restaurant Tables ({availableDiningTables.length} Available)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          loadLiveTables(true)
                          fetchWaitlistStatus(undefined, true)
                        }}
                        className="text-[10px] font-bold text-primary hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className="size-2.5" />
                        Refresh
                      </button>
                    </div>

                    {tableSelectionError && (
                      <div className="flex items-center justify-between gap-2 rounded-lg bg-destructive/10 border border-destructive/25 px-2.5 py-1.5">
                        <p className="text-[11px] text-destructive font-medium leading-snug">
                          {tableSelectionError}
                        </p>
                        {!waitlistEntry && (
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => {
                              setWaitlistError(null)
                              setShowWaitlistForm(true)
                            }}
                            className="h-6 px-2 rounded-md text-[10px] font-bold bg-amber-500 hover:bg-amber-600 text-white cursor-pointer shrink-0"
                          >
                            Add to Waitlist
                          </Button>
                        )}
                      </div>
                    )}

                    {tablesLoading && diningTables.length === 0 ? (
                      <p className="text-[11px] text-muted-foreground py-2 text-center">
                        Checking live table availability...
                      </p>
                    ) : diningTables.length > 0 ? (
                      <>
                        {availableDiningTables.length === 0 && (
                          <p className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold py-1 text-center">
                            All dine-in tables are currently occupied. Please wait or switch to Car Drive-In.
                          </p>
                        )}
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-44 overflow-y-auto pr-0.5">
                          {diningTables.map((t) => {
                            const isOwnedByMe = isTableOwnedByCaller(t)
                            const isAvailable = isTableAvailableStatus(t.status) || isOwnedByMe
                            const isSelected =
                              Boolean(tableNumber) &&
                              (selectedTableId === t.id ||
                                t.tableNumber.toLowerCase() === tableNumber.toLowerCase())
                            const statusLabel =
                              isOwnedByMe && !isTableAvailableStatus(t.status)
                                ? t.status === 'occupied'
                                  ? 'Your Table'
                                  : 'Assigned'
                                : t.status === 'occupied'
                                  ? 'Occupied'
                                  : t.status === 'reserved'
                                    ? 'Reserved'
                                    : t.status === 'cleaning'
                                      ? 'Cleaning'
                                      : isAvailable
                                        ? 'Available'
                                        : 'Unavailable'

                            return (
                              <button
                                key={t.id}
                                type="button"
                                disabled={!isAvailable}
                                onClick={() => selectAvailableTable(t.tableNumber, t.id)}
                                title={
                                  isAvailable
                                    ? `Select ${t.tableNumber} (${t.capacity} seats)`
                                    : formatUnavailableTableMessage(t.tableNumber, t.status)
                                }
                                className={cn(
                                  'flex flex-col items-start gap-0.5 px-2 py-1.5 rounded-lg border text-left transition-all',
                                  isAvailable
                                    ? isSelected
                                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs cursor-pointer'
                                      : 'bg-emerald-500/5 hover:bg-emerald-500/15 text-foreground border-emerald-500/30 cursor-pointer'
                                    : 'bg-muted/40 text-muted-foreground border-border/60 opacity-60 cursor-not-allowed'
                                )}
                              >
                                <div className="w-full flex items-center justify-between gap-1">
                                  <span className="text-[11px] font-extrabold truncate">
                                    {t.tableNumber}
                                  </span>
                                </div>
                                <div className="w-full flex items-center justify-between gap-1">
                                  <span
                                    className={cn(
                                      'text-[9px]',
                                      isSelected ? 'text-white/85' : 'text-muted-foreground'
                                    )}
                                  >
                                    {t.capacity} seats
                                  </span>
                                  <span
                                    className={cn(
                                      'text-[8px] font-bold uppercase tracking-wide px-1 py-0.5 rounded',
                                      isSelected
                                        ? 'bg-white/20 text-white'
                                        : isAvailable
                                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                                          : 'bg-destructive/15 text-destructive'
                                    )}
                                  >
                                    {statusLabel}
                                  </span>
                                </div>
                              </button>
                            )
                          })}
                        </div>
                      </>
                    ) : (
                      <p className="text-[11px] text-muted-foreground py-2 text-center">
                        No dine-in tables available right now. Please tap Refresh or switch to Car Drive-In.
                      </p>
                    )}

                    {renderWaitlistSection()}
                  </div>
                )}

                {/* Highway / Food Cart Drive-in Callout Button */}
                <button
                  type="button"
                  onClick={() => {
                    setOrderMode('drive_in')
                    if (typeof window !== 'undefined') {
                      localStorage.setItem('rms_customer_order_mode', 'drive_in')
                    }
                    setIsDriveInModalOpen(true)
                  }}
                  className="w-full text-left p-2.5 rounded-xl border border-dashed border-primary/40 bg-card hover:bg-primary/5 transition-all flex items-center justify-between gap-2 group cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="size-7 rounded-lg bg-primary/15 text-primary flex items-center justify-center shrink-0">
                      <Car className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] font-bold text-foreground group-hover:text-primary transition-colors truncate">
                        Parked nearby in a Car or on Highway?
                      </p>
                      <p className="text-[10px] text-muted-foreground truncate">
                        Click to enter Vehicle # & GPS spot for window delivery
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="size-4 text-primary shrink-0 group-hover:translate-x-0.5 transition-transform" />
                </button>
              </div>
            )}

            {/* Error banner inside drawer if any */}
            {orderError && (
              <div className="mx-4 mt-3 p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-xs font-medium flex items-center gap-2">
                <AlertCircle className="size-4 shrink-0" />
                <span>{orderError}</span>
              </div>
            )}

            {/* Cart Items List */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {cartItemList.length === 0 ? (
                <div className="py-20 text-center space-y-3">
                  <ShoppingBag className="size-10 text-muted-foreground mx-auto opacity-40" />
                  <p className="text-xs text-muted-foreground font-medium">Your cart is empty</p>
                </div>
              ) : (
                cartItemList.map((item) => (
                  <div
                    key={item.cartKey}
                    className="p-3.5 rounded-2xl bg-muted/30 border border-border/70 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <h4 className="font-extrabold text-xs text-foreground truncate">
                          {item.menuItem.name}
                        </h4>
                        <p className="text-[11px] text-muted-foreground font-medium">
                          ₹{item.unitPrice.toFixed(2)} each
                        </p>

                        {/* Customization Details Badges */}
                        {item.customization && (
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                              <Flame className="size-2.5" />
                              {item.customization.spiceLevel}
                            </span>
                            <span
                              className={cn(
                                'inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold border',
                                item.customization.vegPreference === 'Veg'
                                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                                  : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20'
                              )}
                            >
                              {item.customization.vegPreference === 'Veg' ? 'Veg 🟢' : 'Non-Veg 🔴'}
                            </span>
                            {item.customization.cheeseCost > 0 && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-primary/10 text-primary border border-primary/20">
                                {item.customization.cheese}
                              </span>
                            )}
                            {item.customization.sauces.length > 0 && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-muted text-muted-foreground border border-border">
                                {item.customization.sauces.join(', ')}
                              </span>
                            )}
                            {item.customization.specialNote && (
                              <span className="text-[10px] text-muted-foreground italic block w-full mt-0.5">
                                Note: "{item.customization.specialNote}"
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {/* Edit Customization Trigger */}
                        <button
                          type="button"
                          onClick={() => openCustomizeModal(item.menuItem, item.cartKey, item.customization)}
                          className="px-2 py-1 rounded-lg hover:bg-primary/15 text-primary font-bold text-[10px] flex items-center gap-1 border border-primary/25 bg-primary/5 cursor-pointer transition-colors"
                          title="Edit Customisation"
                        >
                          <Edit3 className="size-3" />
                          <span>Edit</span>
                        </button>

                        <button
                          onClick={() => removeFromCartKey(item.cartKey)}
                          className="text-muted-foreground/60 hover:text-destructive p-1 rounded-lg hover:bg-muted cursor-pointer transition-colors"
                          title="Remove item"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Quantity controls & item total */}
                    <div className="flex items-center justify-between pt-1 border-t border-border/40">
                      <div className="flex items-center bg-background border border-border rounded-xl">
                        <button
                          onClick={() => decrementCartKey(item.cartKey)}
                          className="size-7 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                          aria-label="Decrease quantity"
                        >
                          <Minus className="size-3" />
                        </button>
                        <span className="font-bold text-xs px-2">{item.quantity}</span>
                        <button
                          onClick={() => incrementCartKey(item.cartKey)}
                          className="size-7 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                          aria-label="Increase quantity"
                        >
                          <Plus className="size-3" />
                        </button>
                      </div>

                      <span className="font-black text-xs text-foreground font-mono">
                        ₹{(item.unitPrice * item.quantity).toFixed(2)}
                      </span>
                    </div>
                  </div>
                ))
              )}

              {/* WhatsApp Number & Special Instructions */}
              {cartItemList.length > 0 && (
                <div className="pt-2 space-y-2.5">
                  <div>
                    <label className="text-xs font-semibold text-muted-foreground mb-1 flex items-center justify-between">
                      <span>WhatsApp Number for Digital Bill (optional)</span>
                      {customerWhatsappPhone.trim() && (
                        <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold">
                          Bill Ready
                        </span>
                      )}
                    </label>
                    <Input
                      type="tel"
                      inputMode="tel"
                      placeholder="+91 98XXXXXXXX (to receive WhatsApp bill)"
                      value={customerWhatsappPhone}
                      onChange={(e) => {
                        const val = e.target.value
                        setCustomerWhatsappPhone(val)
                        try {
                          if (val.trim()) {
                            localStorage.setItem('rms_customer_phone', val.trim())
                          } else {
                            localStorage.removeItem('rms_customer_phone')
                          }
                        } catch { }
                      }}
                      className="h-9 text-xs rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-muted-foreground mb-1 block">
                      Special Instructions (optional)
                    </label>
                    <Textarea
                      placeholder="e.g. Less spicy, allergy to peanuts, extra lime..."
                      value={orderNotes}
                      onChange={(e) => setOrderNotes(e.target.value)}
                      rows={2}
                      className="text-xs resize-none rounded-xl"
                    />
                  </div>
                </div>
              )}

              {/* Coupon / Promo Code Section */}
              {cartItemList.length > 0 && (
                <div className="pt-3 border-t border-border/60 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-extrabold flex items-center gap-1.5 text-foreground">
                      <Gift className="size-3.5 text-orange-500" />
                      <span>Have a Coupon Code?</span>
                    </label>
                    {appliedCoupon && (
                      <button
                        type="button"
                        onClick={handleRemoveCoupon}
                        className="text-[11px] font-bold text-destructive hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>

                  {/* 1-Click First Order (15%) or Review/Existing Customer (10%) Coupon Badge */}
                  {!appliedCoupon && (
                    <>
                      {customerAuth?.isFirstOrder ? (
                        <div className="p-2.5 rounded-xl bg-gradient-to-r from-orange-500/15 to-amber-500/15 border border-orange-500/30 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-orange-600 dark:text-orange-400 flex items-center gap-1 truncate">
                              <span>🎉</span>
                              <span className="font-mono">FIRST15</span>
                              <span className="font-semibold text-[11px]">• Extra 15% First Order Special</span>
                            </p>
                            <p className="text-[10px] text-muted-foreground">
                              Exclusive 15% discount for your very first order!
                            </p>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => {
                              setCouponInput('FIRST15')
                              handleApplyCoupon('FIRST15')
                            }}
                            disabled={validatingCoupon}
                            className="h-7 px-2.5 text-[11px] font-extrabold rounded-lg bg-orange-600 hover:bg-orange-700 text-white shrink-0 cursor-pointer shadow-2xs"
                          >
                            {validatingCoupon ? <RefreshCw className="size-3 animate-spin" /> : 'Apply 15%'}
                          </Button>
                        </div>
                      ) : savedReviewCoupon ? (
                        <div className="p-2.5 rounded-xl bg-orange-500/10 border border-orange-500/30 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-orange-600 dark:text-orange-400 flex items-center gap-1 truncate">
                              <span>🎁</span>
                              <span className="font-mono">{savedReviewCoupon}</span>
                              <span className="font-semibold text-[11px]">(10% Review Discount)</span>
                            </p>
                            <p className="text-[10px] text-muted-foreground">
                              1-time 10% discount from your dining review (Min. ₹300)
                            </p>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => {
                              setCouponInput(savedReviewCoupon)
                              handleApplyCoupon(savedReviewCoupon)
                            }}
                            disabled={validatingCoupon}
                            className="h-7 px-2.5 text-[11px] font-extrabold rounded-lg bg-orange-600 hover:bg-orange-700 text-white shrink-0 cursor-pointer"
                          >
                            {validatingCoupon ? <RefreshCw className="size-3 animate-spin" /> : 'Apply 10%'}
                          </Button>
                        </div>
                      ) : customerAuth && !customerAuth.isFirstOrder ? (
                        cartSubtotal >= 1000 ? (
                          <div className="p-2.5 rounded-xl bg-muted/40 border border-border/60 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-foreground flex items-center gap-1 truncate">
                                <span>✨</span>
                                <span className="font-mono">EXISTING10</span>
                                <span className="font-semibold text-[11px]">• 10% Off on Orders Above ₹1,000</span>
                              </p>
                              <p className="text-[10px] text-muted-foreground">
                                Enjoy 10% off on your dining order (Min. order ₹1,000)
                              </p>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => {
                                setCouponInput('EXISTING10')
                                handleApplyCoupon('EXISTING10')
                              }}
                              disabled={validatingCoupon}
                              className="h-7 px-2.5 text-[11px] font-semibold rounded-lg shrink-0 cursor-pointer"
                            >
                              {validatingCoupon ? <RefreshCw className="size-3 animate-spin" /> : 'Apply 10%'}
                            </Button>
                          </div>
                        ) : (
                          <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-amber-700 dark:text-amber-400 flex items-center gap-1">
                                <span>✨</span>
                                <span>Add ₹{(1000 - cartSubtotal).toFixed(0)} more to unlock 10% discount!</span>
                              </p>
                              <p className="text-[10px] text-muted-foreground">
                                10% off for valued guests on orders of ₹1,000 or more
                              </p>
                            </div>
                          </div>
                        )
                      ) : null}
                    </>
                  )}

                  {/* Coupon Input Box */}
                  {!appliedCoupon ? (
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <Tag className="absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
                        <Input
                          placeholder="Enter coupon (e.g. REVIEW10-...)"
                          value={couponInput}
                          onChange={(e) => {
                            setCouponInput(e.target.value.toUpperCase())
                            setCouponError(null)
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              handleApplyCoupon()
                            }
                          }}
                          className="h-9 pl-8 text-xs uppercase font-mono font-bold rounded-xl"
                        />
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => handleApplyCoupon()}
                        disabled={validatingCoupon || !couponInput.trim()}
                        className="h-9 px-3.5 text-xs font-bold rounded-xl cursor-pointer"
                      >
                        {validatingCoupon ? <RefreshCw className="size-3 animate-spin" /> : 'Apply'}
                      </Button>
                    </div>
                  ) : (
                    /* Active Coupon Status */
                    <div
                      className={cn(
                        'p-2.5 rounded-xl border text-xs flex items-center justify-between gap-2',
                        isCouponMinOrderMet
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                          : 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400'
                      )}
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5 font-bold">
                          {isCouponMinOrderMet ? <Check className="size-3.5" /> : <AlertCircle className="size-3.5" />}
                          <span className="font-mono">{appliedCoupon}</span>
                          <span>{isCouponMinOrderMet ? `• ${appliedCouponPercent}% Discount Active` : '• Condition not met'}</span>
                        </div>
                        {isCouponMinOrderMet ? (
                          <p className="text-[11px] opacity-90">
                            🎉 {appliedCouponPercent}% discount applied! You save ₹{discountAmount.toFixed(2)}.
                          </p>
                        ) : (
                          <p className="text-[11px] font-semibold opacity-90">
                            ⚠️ Add ₹{(appliedCouponMinOrder - cartSubtotal).toFixed(2)} more items to unlock {appliedCouponPercent}% discount (Min. order ₹{appliedCouponMinOrder})!
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={handleRemoveCoupon}
                        className="text-[11px] font-bold underline hover:opacity-80 shrink-0 cursor-pointer"
                      >
                        Change
                      </button>
                    </div>
                  )}

                  {couponError && (
                    <p className="text-[11px] text-destructive font-medium flex items-center gap-1">
                      <AlertCircle className="size-3 shrink-0" />
                      <span>{couponError}</span>
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Bill Summary & Place Order Footer */}
            {cartItemList.length > 0 && (
              <div className="p-4 border-t border-border bg-card space-y-3">
                <div className="space-y-1.5 text-xs">
                  <div className="flex justify-between text-muted-foreground">
                    <span>Subtotal</span>
                    <span>₹{cartSubtotal.toFixed(2)}</span>
                  </div>
                  {discountAmount > 0 && (
                    <div className="flex justify-between font-bold text-emerald-600 dark:text-emerald-400">
                      <span className="flex items-center gap-1">
                        <Gift className="size-3" />
                        <span>{appliedCoupon === 'FIRST15' ? 'First Order Discount' : 'Discount'} ({appliedCouponPercent || 10}%)</span>
                      </span>
                      <span>-₹{discountAmount.toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-muted-foreground">
                    <span>GST (5%)</span>
                    <span>₹{cartTax.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between font-extrabold text-sm text-foreground pt-1 border-t border-border/60">
                    <span>Grand Total</span>
                    <span className="text-primary">₹{cartGrandTotal.toFixed(2)}</span>
                  </div>
                </div>

                {(() => {
                  const partyLimitVal = Number(partyGroup?.perPersonLimit || 0)
                  const isHardCapBlocked =
                    Boolean(partyGroup) &&
                    partyGroup.billingMode !== 'self_pay' &&
                    partyGroup.limitType === 'hard' &&
                    partyLimitVal > 0 &&
                    !isPartyHost &&
                    myPartySpend + cartGrandTotal > partyLimitVal
                  const remainingBudget = Math.max(0, partyLimitVal - myPartySpend)
                  return (
                    <>
                      {isHardCapBlocked && (
                        <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-bold">
                          Hard Cap ₹{partyLimitVal}/person exceeded! Remaining budget: ₹{remainingBudget.toFixed(0)}. Please remove items to place order.
                        </div>
                      )}
                      <Button
                        onClick={handlePlaceOrder}
                        disabled={submitting || cartItemCount === 0 || isHardCapBlocked}
                        className={cn(
                          'w-full h-12 rounded-xl font-extrabold text-sm shadow-md cursor-pointer transition-all',
                          isAppendMode
                            ? 'bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white'
                            : ''
                        )}
                      >
                        {submitting ? (
                          <span className="flex items-center gap-2">
                            <RefreshCw className="size-4 animate-spin" />
                            {isAppendMode ? 'Appending to Live Order...' : 'Sending to Kitchen...'}
                          </span>
                        ) : isHardCapBlocked ? (
                          <span>Limit ₹{partyLimitVal} Exceeded (Reduce Cart)</span>
                        ) : isAppendMode && appendTargetOrder ? (
                          <span className="flex items-center justify-center gap-2 min-w-0 w-full">
                            <Plus className="size-4 shrink-0" />
                            <span className="truncate">
                              Attach to Live Order #{appendTargetOrder.orderNumber || appendTargetOrder.id} (₹{cartGrandTotal.toFixed(2)})
                            </span>
                          </span>
                        ) : (
                          <span className="flex items-center gap-2">
                            Place Order (₹{cartGrandTotal.toFixed(2)})
                            <ArrowRight className="size-4" />
                          </span>
                        )}
                      </Button>
                    </>
                  )
                })()}
              </div>
            )}
          </div>
        </div>
      )}
      {/* Floating Bottom Bar for Mobile / Table QR Customers */}
      {!isExploreView && !isCartOpen && (
      <div className="fixed bottom-3 left-1/2 -translate-x-1/2 w-[calc(100vw-20px)] max-w-md sm:hidden z-40 flex items-center gap-1.5 p-1.5 rounded-2xl bg-card/95 backdrop-blur-xl border border-border/80 shadow-2xl">
        {tableOrders.length > 0 && (
          <Button
            onClick={() => setShowBillModal(true)}
            className="h-10 px-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-[11px] shadow-md flex items-center justify-center gap-1 shrink-0 cursor-pointer"
          >
            <Receipt className="size-3.5 shrink-0" />
            <span>Bill</span>
          </Button>
        )}

        {/* Floating Review & 10% Discount */}
        <Link href={`/customer/feedback?table=${encodeURIComponent(tableNumber || '1')}`} className="shrink-0">
          <Button
            className="size-10 rounded-xl bg-gradient-to-tr from-amber-500 to-orange-500 text-white font-extrabold text-xs shadow-md flex items-center justify-center p-0 shrink-0 cursor-pointer"
            title="Review & Claim 10% Off"
          >
            <Star className="size-4 fill-white" />
          </Button>
        </Link>

        <Button
          onClick={() => setShowOrdersModal(true)}
          className="flex-1 min-w-0 h-10 px-2 rounded-xl bg-muted/60 hover:bg-muted border border-primary/30 text-primary hover:text-primary font-bold text-[11px] shadow-xs flex items-center justify-center gap-1 cursor-pointer"
        >
          <Clock className="size-3.5 text-primary shrink-0" />
          <span className="truncate">Orders</span>
          {tableOrders.length > 0 && (
            <Badge className="bg-primary text-primary-foreground text-[10px] px-1.5 h-4 font-black shrink-0">
              {tableOrders.length}
            </Badge>
          )}
        </Button>

        <Button
          onClick={() => setIsCartOpen(true)}
          className={cn(
            'flex-[1.2] min-w-0 h-10 px-2.5 rounded-xl font-extrabold text-xs shadow-md flex items-center justify-center gap-1 cursor-pointer transition-all',
            cartItemCount > 0
              ? 'bg-primary text-primary-foreground shadow-primary/30'
              : 'bg-muted text-muted-foreground hover:text-foreground'
          )}
        >
          <ShoppingBag className="size-3.5 shrink-0" />
          <span className="truncate">Cart ({cartItemCount})</span>
          {cartItemCount > 0 && (
            <span className="font-mono font-bold shrink-0 hidden min-[380px]:inline">
              · ₹{cartGrandTotal.toFixed(0)}
            </span>
          )}
        </Button>
      </div>
      )}

      {/* 7. DIGITAL BILL & POST-SERVICE TIPPING MODAL */}
      <CustomerBillModal
        open={showBillModal}
        onOpenChange={(open) => {
          setShowBillModal(open)
          if (!open) setSelectedOrderIdForBill(null)
        }}
        tableNumber={orderMode === 'drive_in' ? displayTableBadge : tableNumber}
        tableOrders={tableOrders}
        selectedOrderId={selectedOrderIdForBill}
        defaultCustomerPhone={customerWhatsappPhone}
        defaultCustomerName={customerAuth?.name || ''}
        onSuccess={() => {
          setSelectedOrderIdForBill(null)
          fetchTableOrders()
        }}
      />

      {/* 8. SONG PLAYING REQUEST (DJ SYNC) MODAL */}
      <SongRequestModal
        open={showSongModal}
        onOpenChange={setShowSongModal}
        tableNumber={orderMode === 'drive_in' ? displayTableBadge : tableNumber}
        guestName={typeof window !== 'undefined' ? localStorage.getItem('rms_customer_name') || 'Guest' : 'Guest'}
      />

      {/* 8. HIGHWAY / FOOD CART DRIVE-IN SPOT MODAL */}
      <Dialog open={isDriveInModalOpen} onOpenChange={setIsDriveInModalOpen}>
        <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto rounded-3xl p-5 sm:p-6">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2.5 text-base sm:text-lg font-black">
              <div className="size-8 rounded-xl bg-primary text-primary-foreground flex items-center justify-center shadow-xs">
                <Car className="size-4.5" />
              </div>
              <span>Highway / Food Cart Drive-In</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Order remotely from cars parked nearby. Enter your vehicle number and select a pre-set local note point (or GPS) so waiters deliver directly to your vehicle window.
            </DialogDescription>
          </DialogHeader>

          <div className="py-2">
            <CustomerLocationLock
              data={locationData}
              onChange={(updated) => {
                setLocationData(updated)
                if (typeof window !== 'undefined') {
                  localStorage.setItem('rms_customer_location', JSON.stringify(updated))
                }
              }}
              allowLock={false}
              showToggle={false}
              title="Vehicle Details & Parking Spot"
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-3 border-t border-border">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsDriveInModalOpen(false)}
              className="rounded-xl text-xs"
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={() => {
                const cleanedLocation: CustomerLocationData = {
                  ...locationData,
                  isLocationLocked: false,
                  vehicleName: locationData.vehicleName?.trim().replace(/\s+/g, ' ') || '',
                  vehicleNumber: locationData.vehicleNumber?.trim().toUpperCase().replace(/\s+/g, ' ') || '',
                  landmarkNote: locationData.landmarkNote?.trim() || '',
                }
                setLocationData(cleanedLocation)
                setOrderMode('drive_in')
                if (typeof window !== 'undefined') {
                  localStorage.setItem('rms_customer_order_mode', 'drive_in')
                  localStorage.setItem('rms_customer_location', JSON.stringify(cleanedLocation))
                }
                setIsDriveInModalOpen(false)
              }}
              className="rounded-xl font-bold text-xs gap-1.5 shadow-sm cursor-pointer"
            >
              <Check className="size-3.5" />
              <span>Confirm Vehicle & Spot</span>
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Party Group (Host Limit & QR Join) Modal */}
      <Dialog open={showPartyModal} onOpenChange={setShowPartyModal}>
        <DialogContent className="sm:max-w-md rounded-2xl p-5">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-extrabold">
              <Crown className="size-4 text-amber-500" />
              <span>
                {partyModalTab === 'host'
                  ? 'Are you the Party Host?'
                  : partyModalTab === 'join'
                    ? `Join ${partyGroup?.hostName || 'Host'}'s Party`
                    : 'Party Group QR & Live Controls'}
              </span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              {partyModalTab === 'host'
                ? partyBillingMode === 'self_pay'
                  ? 'Generate a Group QR for friends to scan, order under their own name, and pay their own share.'
                  : 'Set a per-person spending limit and generate a Group QR for friends to scan & order under you.'
                : partyModalTab === 'join'
                  ? partyGroup?.billingMode === 'self_pay'
                    ? 'Everyone pays their own share · Orders stay tagged to your name.'
                    : `Limit: ₹${partyGroup?.perPersonLimit || 0}/person · Orders stay tagged to your name.`
                  : `${String(tableNumber).toLowerCase().startsWith('table') ? tableNumber : `Table ${tableNumber}`} · ${partyGroup?.members?.length || 1}${partyGroup?.expectedGuestCount ? ` / ${partyGroup.expectedGuestCount} guests` : ' member(s)'} joined`}
            </DialogDescription>
          </DialogHeader>

          {partyError && (
            <div className="p-2.5 rounded-xl bg-destructive/10 border border-destructive/30 text-destructive text-xs font-semibold">
              {partyError}
            </div>
          )}

          {partyModalTab === 'host' && (
            <div className="space-y-3 pt-1">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-foreground">Select Table *</label>
                  {tableNumber && (
                    <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                      {String(tableNumber).toLowerCase().startsWith('table') ? tableNumber : `Table ${tableNumber}`}
                    </span>
                  )}
                </div>
                {diningTables.length > 0 ? (() => {
                  const selectableTables = diningTables.filter(
                    (t) =>
                      isTableAvailableStatus(t.status) ||
                      matchedSelectedTable?.id === t.id ||
                      (tableNumber && t.tableNumber.trim().toLowerCase() === tableNumber.trim().toLowerCase())
                  )
                  return (
                    <Select
                      value={matchedSelectedTable?.tableNumber || ''}
                      onValueChange={(val) => {
                        if (!val) return
                        const picked = findMatchingTable(diningTables, String(val))
                        if (picked) {
                          setTableNumber(picked.tableNumber)
                          setSelectedTableId(picked.id)
                          setIsTableLocked(true)
                          setTableSelectionError(null)
                          setPartyError(null)
                          if (typeof window !== 'undefined') {
                            localStorage.setItem('rms_customer_table', picked.tableNumber)
                          }
                        }
                      }}
                    >
                      <SelectTrigger className="w-full h-9.5 text-xs font-semibold rounded-xl bg-background border-border">
                        <SelectValue placeholder={selectableTables.length > 0 ? 'Choose an available table...' : 'No available tables right now'} />
                      </SelectTrigger>
                      <SelectContent className="rounded-xl">
                        {selectableTables.length > 0 ? (
                          selectableTables.map((t) => {
                            const label = String(t.tableNumber).toLowerCase().startsWith('table')
                              ? t.tableNumber
                              : `Table ${t.tableNumber}`
                            return (
                              <SelectItem key={t.id} value={t.tableNumber} className="text-xs font-medium">
                                {label} {t.capacity ? `· ${t.capacity} seats` : ''}
                              </SelectItem>
                            )
                          })
                        ) : (
                          <div className="px-3 py-2 text-xs text-muted-foreground">
                            All tables are currently occupied
                          </div>
                        )}
                      </SelectContent>
                    </Select>
                  )
                })() : (
                  <Input
                    placeholder="Enter Table Number (e.g. Table 5) *"
                    value={tableNumber}
                    onChange={(e) => {
                      const val = e.target.value
                      setTableNumber(val)
                      setSelectedTableId(null)
                      setPartyError(null)
                      if (typeof window !== 'undefined' && val.trim()) {
                        localStorage.setItem('rms_customer_table', val.trim())
                      }
                    }}
                    className="h-9 text-xs rounded-xl"
                  />
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Input
                  placeholder="Host Name *"
                  value={partyHostName}
                  onChange={(e) => setPartyHostName(e.target.value)}
                  className="h-9 text-xs rounded-xl"
                />
                <Input
                  placeholder="Phone (for bill)"
                  value={partyHostPhone}
                  onChange={(e) => setPartyHostPhone(e.target.value)}
                  className="h-9 text-xs rounded-xl"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-foreground">Total Guests Coming (including you) *</label>
                  <span className="text-[11px] font-semibold text-muted-foreground">
                    {partyBillingMode === 'host_limit'
                      ? `Est. budget: ₹${((Number(partyLimitInput) || 0) * Math.max(1, Number(partyGuestCount) || 1)).toLocaleString('en-IN')}`
                      : `${Math.max(1, Number(partyGuestCount) || 1)} guests`}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {['5', '10', '15', '20', '30'].map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => setPartyGuestCount(cnt)}
                      className={cn(
                        'px-2.5 py-1.5 rounded-lg text-xs font-bold border cursor-pointer',
                        partyGuestCount === cnt
                          ? 'bg-primary text-primary-foreground border-primary'
                          : 'bg-muted/40 border-border text-foreground'
                      )}
                    >
                      {cnt}
                    </button>
                  ))}
                  <Input
                    type="number"
                    min={1}
                    max={500}
                    placeholder="Guests"
                    value={partyGuestCount}
                    onChange={(e) => setPartyGuestCount(e.target.value)}
                    className="h-8 w-20 text-xs rounded-lg"
                  />
                </div>
              </div>

              {partyBillingMode === 'host_limit' && (
                <>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-foreground">Limit per person (₹)</label>
                    <div className="flex items-center gap-1.5">
                      {['200', '300', '500', '1000'].map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setPartyLimitInput(amt)}
                          className={cn(
                            'px-2.5 py-1.5 rounded-lg text-xs font-bold border cursor-pointer',
                            partyLimitInput === amt
                              ? 'bg-primary text-primary-foreground border-primary'
                              : 'bg-muted/40 border-border text-foreground'
                          )}
                        >
                          ₹{amt}
                        </button>
                      ))}
                      <Input
                        type="number"
                        value={partyLimitInput}
                        onChange={(e) => setPartyLimitInput(e.target.value)}
                        className="h-8 w-20 text-xs rounded-lg"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPartyLimitType('soft')}
                      className={cn(
                        'p-2.5 rounded-xl border text-left text-xs cursor-pointer',
                        partyLimitType === 'soft' ? 'border-primary bg-primary/10' : 'border-border'
                      )}
                    >
                      <p className="font-bold">Soft Limit</p>
                      <p className="text-[10px] text-muted-foreground">Extra above ₹{partyLimitInput} is self-paid</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPartyLimitType('hard')}
                      className={cn(
                        'p-2.5 rounded-xl border text-left text-xs cursor-pointer',
                        partyLimitType === 'hard' ? 'border-primary bg-primary/10' : 'border-border'
                      )}
                    >
                      <p className="font-bold">Hard Cap</p>
                      <p className="text-[10px] text-muted-foreground">Block orders above ₹{partyLimitInput}</p>
                    </button>
                  </div>
                </>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPartyBillingMode('host_limit')}
                  className={cn(
                    'p-2.5 rounded-xl border text-left text-xs cursor-pointer',
                    partyBillingMode === 'host_limit' ? 'border-amber-500 bg-amber-500/10' : 'border-border'
                  )}
                >
                  <p className="font-bold">Host Covers Limit</p>
                  <p className="text-[10px] text-muted-foreground">Host pays up to ₹{partyLimitInput}/person</p>
                </button>
                <button
                  type="button"
                  onClick={() => setPartyBillingMode('self_pay')}
                  className={cn(
                    'p-2.5 rounded-xl border text-left text-xs cursor-pointer',
                    partyBillingMode === 'self_pay' ? 'border-amber-500 bg-amber-500/10' : 'border-border'
                  )}
                >
                  <p className="font-bold">Everyone Pays Own</p>
                  <p className="text-[10px] text-muted-foreground">Each friend pays their share</p>
                </button>
              </div>

              <Button
                onClick={handleCreatePartyGroup}
                disabled={partyActionLoading}
                className="w-full h-10 rounded-xl font-extrabold text-xs cursor-pointer"
              >
                {partyActionLoading ? 'Creating Group...' : 'Create Party & Generate Group QR'}
              </Button>
            </div>
          )}

          {partyModalTab === 'join' && partyGroup && (
            <div className="space-y-3 pt-1">
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs space-y-1">
                <p className="font-bold text-amber-700 dark:text-amber-300">
                  {partyGroup.billingMode === 'self_pay'
                    ? `Host: ${partyGroup.hostName} · Everyone Pays Own`
                    : `Host: ${partyGroup.hostName} · Limit ₹${partyGroup.perPersonLimit}/person (${partyGroup.limitType === 'hard' ? 'Hard Cap' : 'Soft'})`}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Mode: {partyGroup.billingMode === 'self_pay' ? 'Everyone pays their own share' : `Host covers up to ₹${partyGroup.perPersonLimit}`}
                  {partyGroup.expectedGuestCount ? ` · Party Size: ${partyGroup.expectedGuestCount} guests` : ''}
                </p>
              </div>
              <Input
                placeholder="Your Name *"
                value={partyJoinName}
                onChange={(e) => setPartyJoinName(e.target.value)}
                className="h-9 text-xs rounded-xl"
              />
              <Input
                placeholder="Your Phone (optional)"
                value={partyJoinPhone}
                onChange={(e) => setPartyJoinPhone(e.target.value)}
                className="h-9 text-xs rounded-xl"
              />
              <Button
                onClick={handleJoinPartyGroup}
                disabled={partyActionLoading}
                className="w-full h-10 rounded-xl font-extrabold text-xs cursor-pointer"
              >
                {partyActionLoading ? 'Joining...' : 'Join Party & Start Ordering'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleEndPartyGroup}
                disabled={partyActionLoading}
                className="w-full h-8 rounded-xl text-[11px] font-semibold text-destructive hover:text-destructive hover:bg-destructive/10 cursor-pointer gap-1.5"
              >
                <Trash2 className="size-3" />
                <span>Remove Party from Table</span>
              </Button>
            </div>
          )}

          {partyModalTab === 'qr' && partyGroup && (
            <div className="space-y-3 pt-1 text-center">
              {typeof window !== 'undefined' && (() => {
                const qrTable = partyGroup.tableNumber || tableNumber
                const qrRestaurantId =
                  urlRestaurantId ||
                  activeRestaurant?.id ||
                  partyGroup.restaurantId ||
                  matchedSelectedTable?.restaurantId ||
                  ''
                const qrParams = new URLSearchParams()
                if (qrRestaurantId) qrParams.set('restaurantId', qrRestaurantId)
                qrParams.set('table', qrTable)
                qrParams.set('party', partyGroup.code)
                const inviteUrl = `${window.location.origin}/menu?${qrParams.toString()}`
                return (
                  <>
                    <div className="p-3 rounded-2xl bg-muted/40 border border-border inline-block mx-auto">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(inviteUrl)}`}
                        alt="Party Group QR"
                        className="size-40 rounded-xl bg-white p-1.5 mx-auto"
                      />
                      <p className="text-[11px] font-bold mt-2">
                        Friends scan this QR to join · Code: <span className="font-mono">{partyGroup.code}</span>
                      </p>
                    </div>

                    <div className="flex items-center gap-2 p-2 rounded-xl bg-muted/40 border border-border text-left">
                      <input
                        type="text"
                        readOnly
                        value={inviteUrl}
                        onClick={(e) => (e.target as HTMLInputElement).select()}
                        className="flex-1 bg-transparent text-[11px] font-mono text-muted-foreground outline-none truncate"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant={partyLinkCopied ? 'default' : 'outline'}
                        onClick={() => {
                          navigator.clipboard?.writeText(inviteUrl)
                          setPartyLinkCopied(true)
                          setTimeout(() => setPartyLinkCopied(false), 2000)
                        }}
                        className={cn(
                          'h-8 px-2.5 rounded-lg text-[11px] font-bold gap-1 shrink-0 cursor-pointer',
                          partyLinkCopied && 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        )}
                      >
                        {partyLinkCopied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                        <span>{partyLinkCopied ? 'Copied!' : 'Copy Link'}</span>
                      </Button>
                    </div>
                  </>
                )
              })()}

              <div className="p-2.5 rounded-xl bg-muted/30 border border-border text-left text-xs space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="font-bold">
                      {partyGroup.billingMode === 'self_pay'
                        ? 'Mode: Everyone Pays Own'
                        : `Mode: Host Limit ₹${partyGroup.perPersonLimit}/p (${partyGroup.limitType === 'hard' ? 'Hard' : 'Soft'})`}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      Your Spend: ₹{myPartySpend.toFixed(0)} · Joined: {partyGroup.members?.length || 1}
                      {partyGroup.expectedGuestCount ? ` / ${partyGroup.expectedGuestCount} guests` : ''}
                    </p>
                  </div>
                  {isPartyHost && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {partyGroup.billingMode !== 'self_pay' && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={partyActionLoading}
                          onClick={() => {
                            setEditPartyLimitInput(String(partyGroup.perPersonLimit ?? 200))
                            setEditPartyGuestCount(String(partyGroup.expectedGuestCount ?? 10))
                            setEditPartyLimitType(partyGroup.limitType === 'hard' ? 'hard' : 'soft')
                            setIsEditingPartyLimit((prev) => !prev)
                          }}
                          className="h-8 px-2 text-[11px] font-bold rounded-lg cursor-pointer gap-1"
                          title="Change per-person limit"
                        >
                          <Edit3 className="size-3" />
                          <span>Edit</span>
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={partyActionLoading}
                        onClick={() =>
                          handleSwitchPartyMode(partyGroup.billingMode === 'self_pay' ? 'host_limit' : 'self_pay')
                        }
                        className="h-8 text-[11px] font-bold rounded-lg cursor-pointer"
                      >
                        {partyGroup.billingMode === 'self_pay' ? 'Host Limit' : 'Self-Pay'}
                      </Button>
                    </div>
                  )}
                </div>

                {isPartyHost && partyGroup.billingMode !== 'self_pay' && isEditingPartyLimit && (
                  <div className="pt-2 border-t border-border/70 space-y-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {['200', '300', '500', '1000'].map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setEditPartyLimitInput(amt)}
                          className={cn(
                            'px-2 py-1 rounded-md text-[11px] font-bold border cursor-pointer',
                            editPartyLimitInput === amt
                              ? 'bg-primary text-primary-foreground border-primary'
                              : 'bg-background border-border text-foreground'
                          )}
                        >
                          ₹{amt}
                        </button>
                      ))}
                      <Input
                        type="number"
                        min={0}
                        value={editPartyLimitInput}
                        onChange={(e) => setEditPartyLimitInput(e.target.value)}
                        className="h-7 w-20 text-xs rounded-md"
                      />
                      <div className="flex items-center gap-1 ml-auto">
                        <span className="text-[10px] font-semibold text-muted-foreground">Guests:</span>
                        <Input
                          type="number"
                          min={1}
                          max={500}
                          value={editPartyGuestCount}
                          onChange={(e) => setEditPartyGuestCount(e.target.value)}
                          className="h-7 w-16 text-xs rounded-md"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setEditPartyLimitType('soft')}
                          className={cn(
                            'px-2 py-1 rounded-md text-[11px] font-bold border cursor-pointer',
                            editPartyLimitType === 'soft'
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'border-border text-muted-foreground'
                          )}
                        >
                          Soft Limit
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditPartyLimitType('hard')}
                          className={cn(
                            'px-2 py-1 rounded-md text-[11px] font-bold border cursor-pointer',
                            editPartyLimitType === 'hard'
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'border-border text-muted-foreground'
                          )}
                        >
                          Hard Cap
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setIsEditingPartyLimit(false)}
                          className="h-7 px-2 text-[11px] rounded-md cursor-pointer"
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={partyActionLoading}
                          onClick={handleUpdatePartyLimit}
                          className="h-7 px-2.5 text-[11px] font-bold rounded-md cursor-pointer"
                        >
                          {partyActionLoading ? 'Saving...' : 'Save'}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowPartyModal(false)}
                  className="flex-1 h-9 rounded-xl text-xs font-bold cursor-pointer"
                >
                  Continue Ordering
                </Button>
                <Link href="/customer-dashboard" className="flex-1">
                  <Button size="sm" className="w-full h-9 rounded-xl text-xs font-bold cursor-pointer">
                    Open Dashboard
                  </Button>
                </Link>
              </div>

              {isPartyHost ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={partyActionLoading}
                  onClick={handleEndPartyGroup}
                  className="w-full h-9 rounded-xl text-xs font-bold border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive cursor-pointer gap-1.5"
                >
                  <Trash2 className="size-3.5" />
                  <span>{partyActionLoading ? 'Removing Party...' : 'Remove Party from Table'}</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={partyActionLoading}
                  onClick={handleLeavePartyGroup}
                  className="w-full h-9 rounded-xl text-xs font-bold border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive cursor-pointer gap-1.5"
                >
                  <X className="size-3.5" />
                  <span>{partyActionLoading ? 'Leaving...' : 'Leave Party'}</span>
                </Button>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

