'use client'

import React, { useState, useEffect, useRef, useCallback } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Search,
  X,
  Sparkles,
  UtensilsCrossed,
  ArrowRight,
  ShoppingBag,
  RefreshCw,
  Store,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { QrScannerModal } from '@/components/customer/qr-scanner-modal'
import { cn } from '@/lib/utils'

const GoogleLensScannerIcon = React.memo(function GoogleLensScannerIcon({
  className,
}: {
  className?: string
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn('size-4 shrink-0', className)}
    >
      {/* Top-left bracket */}
      <path
        d="M4 9V6.5C4 5.12 5.12 4 6.5 4H9"
        stroke="#4285F4"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      {/* Top-right bracket */}
      <path
        d="M15 4H17.5C18.88 4 20 5.12 20 6.5V9"
        stroke="#EA4335"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      {/* Bottom-left bracket */}
      <path
        d="M4 15V17.5C4 18.88 5.12 20 6.5 20H9"
        stroke="#FBBC05"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      {/* Bottom-right viewfinder dot */}
      <circle cx="17.5" cy="17.5" r="1.75" fill="#34A853" />
      {/* Center lens circle */}
      <circle
        cx="12"
        cy="12"
        r="3.2"
        stroke="#4285F4"
        strokeWidth="2"
      />
    </svg>
  )
})

interface RestaurantSearchResult {
  id: string
  name: string
  slug: string
  cuisineType?: string | null
  address?: string | null
  logoUrl?: string | null
  status: string
  dishCount?: number
}

interface DishSearchResult {
  id: string
  name: string
  description?: string
  categoryId?: string
  category: string
  price: number
  image?: string
  isVeg?: boolean
  isVegan?: boolean
  isSpicy?: boolean
  isAvailable?: boolean
  prepTime?: number
  restaurantId?: string
  restaurantName?: string
}

interface CustomerTopSearchProps {
  tableNumber?: string
  className?: string
}

const CATEGORY_CHIPS = [
  { id: 'all', label: 'All' },
  { id: 'Starters', label: 'Starters' },
  { id: 'Main Course', label: 'Main Course' },
  { id: 'Fast Food', label: 'Fast Food' },
  { id: 'Beverages', label: 'Beverages' },
  { id: 'Desserts', label: 'Desserts' },
  { id: 'veg', label: 'Pure Veg 🌱' },
]

const SELECTED_RESTAURANT_KEY = 'rms_selected_restaurant'

export function CustomerTopSearch({
  tableNumber,
  className,
}: CustomerTopSearchProps) {
  const router = useRouter()
  const [effectiveTable, setEffectiveTable] = useState<string>(tableNumber || '1')

  // Selected restaurant state (when user picks a restaurant from search results)
  const [selectedRestaurant, setSelectedRestaurant] = useState<RestaurantSearchResult | null>(null)

  // Unified search state (Restaurants + Dishes)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('all')
  const [restaurantResults, setRestaurantResults] = useState<RestaurantSearchResult[]>([])
  const [dishResults, setDishResults] = useState<DishSearchResult[]>([])
  const [isSearching, setIsSearching] = useState(false)
  const [isDropdownOpen, setIsDropdownOpen] = useState(false)
  const [isFocused, setIsFocused] = useState(false)
  const [isMobileExpanded, setIsMobileExpanded] = useState(false)
  const [isScannerOpen, setIsScannerOpen] = useState(false)

  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Preserve customer's active table and selected restaurant from localStorage
  useEffect(() => {
    if (tableNumber && tableNumber.trim()) {
      setEffectiveTable(tableNumber.trim())
    } else {
      try {
        const savedTable = localStorage.getItem('rms_customer_table')
        if (savedTable && savedTable.trim()) {
          setEffectiveTable(savedTable.trim())
        }
      } catch {
        // Ignore storage access errors
      }
    }

    try {
      const savedRest = localStorage.getItem(SELECTED_RESTAURANT_KEY)
      if (savedRest) {
        const parsed = JSON.parse(savedRest) as RestaurantSearchResult
        if (parsed?.id && parsed?.name) {
          setSelectedRestaurant(parsed)
        }
      }
    } catch {
      // Ignore storage access errors
    }
  }, [tableNumber])

  const persistSelectedRestaurant = useCallback((restaurant: RestaurantSearchResult | null) => {
    setSelectedRestaurant(restaurant)
    try {
      if (restaurant) {
        localStorage.setItem(SELECTED_RESTAURANT_KEY, JSON.stringify(restaurant))
      } else {
        localStorage.removeItem(SELECTED_RESTAURANT_KEY)
      }
    } catch {
      // Ignore storage access errors
    }
  }, [])

  const buildMenuUrl = useCallback(
    (options?: {
      search?: string
      dishId?: string
      restaurantId?: string
      includeCategoryFilter?: boolean
    }) => {
      const params = new URLSearchParams()
      const q = (options?.search ?? '').trim()
      if (q) {
        params.set('search', q)
      }
      if (options?.dishId) {
        params.set('dishId', options.dishId)
      }
      const targetRestId = options?.restaurantId ?? selectedRestaurant?.id
      if (targetRestId) {
        params.set('restaurantId', targetRestId)
      }
      if (options?.includeCategoryFilter) {
        if (selectedCategory === 'veg') {
          params.set('dietary', 'veg')
        } else if (selectedCategory !== 'all') {
          params.set('category', selectedCategory)
        }
      }
      params.set('table', effectiveTable)
      return `/menu?${params.toString()}`
    },
    [effectiveTable, selectedCategory, selectedRestaurant]
  )

  // Unified live search (Restaurants + Dishes) with debounce
  useEffect(() => {
    const trimmed = searchQuery.trim()
    if (!trimmed && selectedCategory === 'all' && !isDropdownOpen) {
      return
    }

    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        setIsSearching(true)
        const params = new URLSearchParams()
        if (!trimmed && selectedCategory === 'all') {
          params.set('mode', 'restaurants')
        } else {
          if (trimmed) {
            params.set('q', trimmed)
          }
          if (selectedCategory === 'veg') {
            params.set('dietary', 'veg')
          } else if (selectedCategory !== 'all') {
            params.set('category', selectedCategory)
          }
        }

        const res = await fetch(`/api/customer/search?${params.toString()}`, {
          signal: controller.signal,
        })
        const json = await res.json()
        if (res.ok && json.success && json.data) {
          setRestaurantResults(
            Array.isArray(json.data.restaurants) ? json.data.restaurants : []
          )
          setDishResults(
            Array.isArray(json.data.dishes) ? json.data.dishes : []
          )
          if (trimmed || selectedCategory !== 'all') {
            setIsDropdownOpen(true)
          }
        } else {
          setRestaurantResults([])
          setDishResults([])
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          console.error('Failed to search restaurants and dishes:', err)
          setRestaurantResults([])
          setDishResults([])
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsSearching(false)
        }
      }
    }, trimmed ? 220 : 0)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [searchQuery, selectedCategory, isDropdownOpen])

  // Close dropdowns when clicking outside or pressing Escape
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsDropdownOpen(false)
        setIsFocused(false)
        setIsMobileExpanded(false)
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsDropdownOpen(false)
        setIsFocused(false)
        setIsMobileExpanded(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  // Execute direct search submission
  const handleSubmitSearch = (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    setIsDropdownOpen(false)
    setIsMobileExpanded(false)

    const trimmed = searchQuery.trim().toLowerCase()
    const exactRestaurantMatch = trimmed
      ? restaurantResults.find((r) => r.name.toLowerCase() === trimmed)
      : undefined
    const matchedRestaurant =
      exactRestaurantMatch ||
      (trimmed && restaurantResults.length > 0 && dishResults.length === 0
        ? restaurantResults[0]
        : undefined)

    if (matchedRestaurant) {
      persistSelectedRestaurant(matchedRestaurant)
      router.push(buildMenuUrl({ restaurantId: matchedRestaurant.id }))
      return
    }

    router.push(
      buildMenuUrl({
        search: searchQuery,
        restaurantId: '',
        includeCategoryFilter: true,
      })
    )
  }

  const handleSelectRestaurant = (restaurant: RestaurantSearchResult | null, navigateToMenu = true) => {
    persistSelectedRestaurant(restaurant)
    setIsDropdownOpen(false)
    setIsMobileExpanded(false)

    if (navigateToMenu && restaurant) {
      router.push(buildMenuUrl({ restaurantId: restaurant.id }))
    }
  }

  const handleClear = () => {
    setSearchQuery('')
    setRestaurantResults([])
    setDishResults([])
    setIsDropdownOpen(false)
    if (inputRef.current) {
      inputRef.current.focus()
    }
  }

  const totalResultsCount = restaurantResults.length + dishResults.length

  return (
    <>
      <div
        className={cn(
          'flex items-center gap-1.5 sm:gap-2 w-full min-w-0 max-w-lg md:max-w-2xl lg:max-w-3xl',
          className
        )}
      >
        {/* Zomato-style Split Pill Search Container */}
        <div
          ref={containerRef}
          className={cn(
            'relative flex-1 min-w-0 transition-all duration-200',
            isMobileExpanded &&
              'fixed inset-x-2 top-2.5 z-50 max-w-none shadow-2xl rounded-2xl bg-background'
          )}
        >
          <form
            onSubmit={handleSubmitSearch}
            className={cn(
              'relative flex items-center min-w-0 h-8 sm:h-9 rounded-full border border-border/80 bg-muted/40 hover:bg-muted/60 transition-all shadow-2xs',
              (isFocused || isDropdownOpen) &&
                'bg-background border-[#E23744]/50 ring-1 ring-[#E23744]/20'
            )}
          >
            {/* ── Unified Restaurant & Dish Input ── */}
            <div className="relative flex-1 flex items-center min-w-0 h-full">
              <Search className="ml-3 sm:ml-3.5 size-3.5 sm:size-4 text-muted-foreground shrink-0 pointer-events-none" />

              <input
                ref={inputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  if (!isDropdownOpen) setIsDropdownOpen(true)
                }}
                onFocus={() => {
                  setIsFocused(true)
                  if (window.innerWidth < 640) {
                    setIsMobileExpanded(true)
                  }
                  setIsDropdownOpen(true)
                }}
                placeholder={
                  isMobileExpanded
                    ? 'Search restaurant, cuisine or dish...'
                    : 'Search for restaurant, cuisine or a dish'
                }
                className="w-full min-w-0 h-full bg-transparent px-2.5 text-xs sm:text-sm text-foreground placeholder:text-muted-foreground/80 focus:outline-none"
              />

              {/* Right actions: Clear / Loading / Find button */}
              <div
                className={cn(
                  'items-center gap-1 pr-1 shrink-0',
                  isMobileExpanded ? 'flex' : 'hidden sm:flex'
                )}
              >
                {isSearching ? (
                  <RefreshCw className="size-3.5 text-[#E23744] animate-spin mr-1" />
                ) : searchQuery ? (
                  <button
                    type="button"
                    onClick={handleClear}
                    className="size-5 sm:size-6 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                    title="Clear search"
                  >
                    <X className="size-3" />
                  </button>
                ) : null}

                <Button
                  type="submit"
                  size="sm"
                  className="h-6 sm:h-7 px-2.5 sm:px-3 text-[10px] sm:text-xs font-bold rounded-full bg-[#E23744] text-white hover:bg-[#CB202D] shadow-2xs cursor-pointer"
                >
                  <span>Find</span>
                </Button>

                {isMobileExpanded && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMobileExpanded(false)
                      setIsDropdownOpen(false)
                    }}
                    className="size-6 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground sm:hidden cursor-pointer"
                    aria-label="Close search"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>
            </div>
          </form>

          {/* ── Unified Search Results (Restaurants + Dishes) ── */}
          {isDropdownOpen && (
            <div className="absolute left-0 right-0 top-full mt-1.5 z-50 rounded-2xl border border-border bg-card/95 backdrop-blur-md shadow-2xl overflow-hidden max-h-[80vh] sm:max-h-[420px] flex flex-col animate-in fade-in zoom-in-95 duration-150">
              {/* Category Chips Bar */}
              <div className="p-2 sm:p-2.5 bg-muted/40 border-b border-border/60">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none text-[11px]">
                  {CATEGORY_CHIPS.map((chip) => {
                    const isActive = selectedCategory === chip.id
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => {
                          setSelectedCategory(chip.id)
                          if (!isDropdownOpen) setIsDropdownOpen(true)
                        }}
                        className={cn(
                          'whitespace-nowrap px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-all cursor-pointer border',
                          isActive
                            ? 'bg-[#E23744] text-white border-[#E23744] shadow-2xs font-semibold'
                            : 'bg-background/80 text-muted-foreground border-border/70 hover:bg-muted hover:text-foreground'
                        )}
                      >
                        {chip.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Header Info */}
              <div className="px-3 py-2 bg-muted/20 border-b border-border/40 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Sparkles className="size-3 text-[#E23744]" />
                  <span>
                    {totalResultsCount > 0
                      ? `Results Found (${totalResultsCount})`
                      : searchQuery
                      ? `Searching for "${searchQuery}"`
                      : 'Explore Restaurants & Dishes'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsDropdownOpen(false)}
                  className="text-[11px] text-muted-foreground hover:text-foreground font-medium cursor-pointer"
                >
                  Close
                </button>
              </div>

              {/* Results List */}
              <div className="overflow-y-auto p-1.5 space-y-2">
                {isSearching ? (
                  <div className="p-6 text-center text-xs text-muted-foreground flex flex-col items-center gap-2">
                    <RefreshCw className="size-5 text-[#E23744] animate-spin" />
                    <span>Searching restaurants & dishes...</span>
                  </div>
                ) : totalResultsCount === 0 ? (
                  <div className="p-5 text-center text-xs text-muted-foreground space-y-1.5">
                    {searchQuery ? (
                      <>
                        <p className="font-semibold text-foreground">
                          No restaurants or dishes matching &ldquo;{searchQuery}&rdquo;
                        </p>
                        <p className="text-[11px]">
                          Try searching a restaurant name, cuisine, or dish like &ldquo;biryani&rdquo; or &ldquo;paneer&rdquo;
                        </p>
                      </>
                    ) : (
                      <p className="text-[11px]">
                        Type a restaurant name, cuisine, or dish above
                      </p>
                    )}
                    <div className="pt-1.5">
                      <Link
                        href={buildMenuUrl()}
                        onClick={() => setIsDropdownOpen(false)}
                      >
                        <Button size="sm" variant="outline" className="h-7 text-xs font-medium cursor-pointer">
                          Browse Full Menu Catalog
                        </Button>
                      </Link>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Section 1: Matching Restaurants (Zomato style) */}
                    {restaurantResults.length > 0 && selectedCategory === 'all' && (
                      <div className="space-y-1">
                        <div className="px-2 pt-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                          Restaurants ({restaurantResults.length})
                        </div>
                        <div className="divide-y divide-border/40">
                          {restaurantResults.map((rest) => (
                            <button
                              key={rest.id}
                              type="button"
                              onClick={() => handleSelectRestaurant(rest, true)}
                              className="w-full flex items-center justify-between p-2 rounded-xl hover:bg-muted/60 transition-colors gap-2.5 group text-left cursor-pointer"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                {rest.logoUrl ? (
                                  <img
                                    src={rest.logoUrl}
                                    alt={rest.name}
                                    className="size-10 sm:size-11 rounded-lg object-cover border border-border/60 shrink-0"
                                  />
                                ) : (
                                  <div className="size-10 sm:size-11 rounded-lg bg-[#E23744]/10 text-[#E23744] flex items-center justify-center shrink-0 border border-[#E23744]/20">
                                    <Store className="size-4" />
                                  </div>
                                )}

                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-xs sm:text-sm font-bold text-foreground group-hover:text-[#E23744] transition-colors truncate">
                                      {rest.name}
                                    </span>
                                    <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 font-semibold">
                                      Open
                                    </span>
                                    {rest.cuisineType && (
                                      <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.2 rounded hidden sm:inline">
                                        {rest.cuisineType}
                                      </span>
                                    )}
                                  </div>

                                  <p className="text-[10px] sm:text-[11px] text-muted-foreground truncate">
                                    {rest.address
                                      ? `${rest.address} · ${rest.dishCount ?? 0} dishes`
                                      : `${rest.dishCount ?? 0} dishes on menu`}
                                  </p>
                                </div>
                              </div>

                              <span className="shrink-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11px] font-semibold bg-[#E23744]/10 text-[#E23744] group-hover:bg-[#E23744] group-hover:text-white transition-colors">
                                <span>Menu</span>
                                <ArrowRight className="size-3" />
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Section 2: Matching Dishes */}
                    {dishResults.length > 0 && (
                      <div className="space-y-1">
                        <div className="px-2 pt-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                          Dishes ({dishResults.length})
                        </div>
                        <div className="divide-y divide-border/40">
                          {dishResults.map((dish) => {
                            const dishUrl = buildMenuUrl({
                              search: dish.name,
                              dishId: dish.id,
                              restaurantId: dish.restaurantId,
                            })
                            return (
                              <Link
                                key={dish.id}
                                href={dishUrl}
                                onClick={() => {
                                  setIsDropdownOpen(false)
                                  setIsMobileExpanded(false)
                                }}
                                className="flex items-center justify-between p-2 rounded-xl hover:bg-muted/60 transition-colors gap-2.5 group"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  {dish.image ? (
                                    <img
                                      src={dish.image}
                                      alt={dish.name}
                                      className="size-10 sm:size-11 rounded-lg object-cover border border-border/60 shrink-0"
                                    />
                                  ) : (
                                    <div className="size-10 sm:size-11 rounded-lg bg-orange-500/10 text-orange-500 flex items-center justify-center shrink-0 border border-orange-500/20">
                                      <UtensilsCrossed className="size-4" />
                                    </div>
                                  )}

                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-xs sm:text-sm font-bold text-foreground group-hover:text-[#E23744] transition-colors truncate">
                                        {dish.name}
                                      </span>
                                      {dish.isVeg !== undefined && (
                                        <span
                                          className={cn(
                                            'size-2 rounded-full shrink-0',
                                            dish.isVeg ? 'bg-emerald-500' : 'bg-rose-500'
                                          )}
                                          title={dish.isVeg ? 'Vegetarian' : 'Non-Vegetarian'}
                                        />
                                      )}
                                      {dish.isSpicy && (
                                        <span className="text-[9px] px-1 rounded bg-rose-500/10 text-rose-500 border border-rose-500/20">
                                          🌶️ Spicy
                                        </span>
                                      )}
                                      <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.2 rounded hidden sm:inline">
                                        {dish.category}
                                      </span>
                                    </div>

                                    {dish.restaurantName ? (
                                      <p className="text-[10px] sm:text-[11px] text-muted-foreground truncate">
                                        at <span className="font-medium text-foreground/80">{dish.restaurantName}</span>
                                      </p>
                                    ) : dish.description ? (
                                      <p className="text-[10px] sm:text-[11px] text-muted-foreground line-clamp-1 truncate">
                                        {dish.description}
                                      </p>
                                    ) : null}

                                    <span className="text-xs font-bold text-[#E23744] font-mono block">
                                      ₹{dish.price}
                                    </span>
                                  </div>
                                </div>

                                <span className="shrink-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11px] font-semibold bg-[#E23744] text-white group-hover:bg-[#CB202D] shadow-2xs">
                                  <ShoppingBag className="size-3 hidden xs:inline" />
                                  <span>Order</span>
                                </span>
                              </Link>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Footer link to all menu */}
              <div className="p-2 bg-muted/30 border-t border-border/60 text-center">
                <Link
                  href={buildMenuUrl({ restaurantId: '' })}
                  onClick={() => setIsDropdownOpen(false)}
                  className="text-xs text-[#E23744] font-semibold hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>View Complete Menu Catalog</span>
                  <ArrowRight className="size-3" />
                </Link>
              </div>
            </div>
          )}
        </div>

        {/* ── Google Lens-style QR Scanner Button beside Search Input ── */}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setIsScannerOpen(true)}
          className="size-8 p-0 sm:w-auto sm:h-9 sm:px-3 text-xs font-semibold gap-1.5 shrink-0 rounded-full border-border/80 bg-background hover:bg-muted/80 hover:border-primary/40 transition-all shadow-2xs cursor-pointer"
          title="Scan Table QR with Lens Scanner"
          aria-label="Scan Table QR"
        >
          <GoogleLensScannerIcon className="size-4" />
          <span className="hidden sm:inline">Scan</span>
        </Button>

        {/* ── Blinking Live Orders Pill beside Scan ── */}
        <Link
          href="/customer-orders?view=live"
          onClick={() => {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('rms:open-live-tracker'))
            }
          }}
          aria-label="Live Orders"
          title="View Live Orders Tracker"
          className="animate-live-blink inline-flex items-center gap-1 sm:gap-1.5 h-8 sm:h-9 px-2 sm:px-3 rounded-full border border-[#E23744]/40 bg-[#E23744]/10 hover:bg-[#E23744]/20 text-[#E23744] dark:text-rose-400 text-[11px] sm:text-xs font-bold shrink-0 whitespace-nowrap transition-colors shadow-2xs"
        >
          <span className="relative flex size-2 shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#E23744] opacity-75" />
            <span className="relative inline-flex rounded-full size-2 bg-[#E23744]" />
          </span>
          <span className="sm:hidden">Live</span>
          <span className="hidden sm:inline">Live Orders</span>
        </Link>
      </div>

      {/* ── Real-Time Working QR Scanner Modal ── */}
      <QrScannerModal
        open={isScannerOpen}
        onOpenChange={setIsScannerOpen}
      />
    </>
  )
}
