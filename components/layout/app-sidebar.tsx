'use client'

import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  LayoutDashboard,
  UtensilsCrossed,
  TableProperties,
  CalendarDays,
  ChefHat,
  ShoppingCart,
  Package,
  Settings,
  Zap,
  ChevronDown,
  Building2,
  LogOut,
  Loader2,
  Receipt,
  UserCheck,
  Boxes,
  Truck,
  Globe,
  Disc3,
  Store,
  Upload,
  AlertCircle,
  X,
  Phone,
  Mail,
  MapPin,
  User,
  ScanLine,
  Search,
  UtensilsCrossed as DishIcon,
} from 'lucide-react'
import { MenuScanImportDialog } from '@/components/menu/menu-management'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu'
import { useAuthContext, clearAuthCache } from '@/hooks/useAuthContext'
import { useSidebarCounts } from '@/hooks/useSidebarCounts'
import { clearCustomerClientSessionState } from '@/lib/utils'

const REST_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const INITIAL_RESTAURANT_FORM = {
  name: '',
  cuisineType: '',
  logoUrl: '',
  phone: '',
  email: '',
  address: '',
  ownerName: '',
  ownerEmail: '',
  status: 'active' as 'active' | 'inactive',
}

export function AppSidebar() {
  const pathname = usePathname()
  const router = useRouter()
  const { auth, loading } = useAuthContext()
  const [loggingOut, setLoggingOut] = useState(false)
  const [addRestOpen, setAddRestOpen] = useState(false)
  const [restForm, setRestForm] = useState(INITIAL_RESTAURANT_FORM)
  const [restLogoUploading, setRestLogoUploading] = useState(false)
  const [restSaving, setRestSaving] = useState(false)
  const [restError, setRestError] = useState<string | null>(null)
  const [existingRestaurants, setExistingRestaurants] = useState<
    Array<{
      id: string
      name: string
      cuisineType?: string | null
      logoUrl?: string | null
      address?: string | null
      phone?: string | null
      ownerName?: string | null
      status: string
      dishCount?: number
    }>
  >([])
  const [loadingExistingRests, setLoadingExistingRests] = useState(false)
  const [restSearch, setRestSearch] = useState('')
  const [showExistingRests, setShowExistingRests] = useState(true)
  const [togglingRestId, setTogglingRestId] = useState<string | null>(null)
  const [scanAfterRestOpen, setScanAfterRestOpen] = useState(false)
  const [createdRestForScan, setCreatedRestForScan] = useState<{
    id: string
    name: string
    cuisineType?: string | null
  } | null>(null)
  const restLogoInputRef = useRef<HTMLInputElement>(null)

  const userRole = auth?.role || (loading ? '' : 'STAFF')
  const userRoleUpper = String(userRole).toUpperCase()
  const isDJ = userRoleUpper === 'DJ'
  const isWaiter = userRoleUpper === 'WAITER'
  const isChef = userRoleUpper === 'CHEF'
  const isCustomer = userRoleUpper === 'CUSTOMER'
  const isInventoryManager = userRoleUpper === 'INVENTORY_MANAGER'
  const isVendor = userRoleUpper === 'VENDOR'
  const isSuperAdmin =
    userRoleUpper === 'SUPER_ADMIN' ||
    userRoleUpper === 'SUPERADMIN'
  const isAdmin = userRoleUpper === 'ADMIN' || isSuperAdmin

  // Real-time badge counts from PostgreSQL via Prisma (customer-isolated when role is CUSTOMER)
  const { data: counts } = useSidebarCounts(auth?.branchId || null, isCustomer ? (auth?.id || 'customer') : null)

  // Per-window client-side RBAC route guard (uses this window's isolated auth context)
  useEffect(() => {
    if (loading || !auth?.role || !pathname) return
    const p = pathname
    if (isCustomer) {
      const allowedCustomer =
        p === '/customer-dashboard' ||
        p.startsWith('/customer-dashboard/') ||
        p === '/customer-orders' ||
        p.startsWith('/customer-orders/') ||
        p === '/orders' ||
        p.startsWith('/orders/')
      if (!allowedCustomer) {
        router.replace('/customer-dashboard')
      }
      return
    }
    if (isDJ) {
      const restricted =
        p === '/dashboard' ||
        p === '/settings' || p.startsWith('/settings/') ||
        p === '/dashboard/settings' || p.startsWith('/dashboard/settings/') ||
        p === '/staff' || p.startsWith('/staff/') ||
        p === '/pos' || p.startsWith('/pos/') ||
        p === '/inventory' || p.startsWith('/inventory/') ||
        p === '/inventory-manager' || p.startsWith('/inventory-manager/') ||
        p === '/vendor' || p.startsWith('/vendor/') ||
        p === '/analytics' || p.startsWith('/analytics/') ||
        p === '/billing' || p.startsWith('/billing/') ||
        p === '/crm' || p.startsWith('/crm/') ||
        p === '/kitchen' || p.startsWith('/kitchen/') ||
        p === '/tables' || p.startsWith('/tables/') ||
        p === '/reservations' || p.startsWith('/reservations/')
      if (restricted) router.replace('/dj')
      return
    }
    if (isWaiter || isChef) {
      const fallback = isChef ? '/kitchen' : '/tables'
      const restricted =
        p === '/dashboard' ||
        p === '/settings' || p.startsWith('/settings/') ||
        p === '/dashboard/settings' || p.startsWith('/dashboard/settings/') ||
        p === '/staff' || p.startsWith('/staff/') ||
        p === '/pos' || p.startsWith('/pos/') ||
        (isWaiter && (p === '/inventory' || p.startsWith('/inventory/'))) ||
        p === '/analytics' || p.startsWith('/analytics/') ||
        p === '/crm' || p.startsWith('/crm/') ||
        p === '/dj' || p.startsWith('/dj/') ||
        p === '/dashboard/dj' || p.startsWith('/dashboard/dj/')
      if (restricted) router.replace(fallback)
    }
  }, [loading, auth?.role, pathname, isCustomer, isDJ, isWaiter, isChef, router])

  const handleLogout = async () => {
    try {
      setLoggingOut(true)
      clearAuthCache()
      if (isCustomer) {
        clearCustomerClientSessionState()
        await fetch('/api/customer/auth/logout', { method: 'POST' })
        router.refresh()
        window.location.href = '/customer/login'
      } else {
        await fetch('/api/auth/logout', { method: 'POST' })
        router.refresh()
        window.location.href = '/login'
      }
    } catch (error) {
      console.error('Logout error:', error)
      window.location.href = isCustomer ? '/customer/login' : '/login'
    } finally {
      setLoggingOut(false)
    }
  }

  const handleRestLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    try {
      setRestLogoUploading(true)
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setRestForm((prev) => ({ ...prev, logoUrl: reader.result as string }))
        }
      }
      reader.readAsDataURL(file)

      const formData = new FormData()
      formData.append('file', file)
      const res = await fetch('/api/upload', { method: 'POST', body: formData })
      const json = await res.json()
      if (res.ok && json.success && json.url) {
        setRestForm((prev) => ({ ...prev, logoUrl: json.url }))
      }
    } catch (err) {
      console.warn('Logo upload error, kept data URL preview:', err)
    } finally {
      setRestLogoUploading(false)
      if (restLogoInputRef.current) restLogoInputRef.current.value = ''
    }
  }

  const fetchExistingRestaurants = async () => {
    if (!isSuperAdmin) return
    try {
      setLoadingExistingRests(true)
      const res = await fetch('/api/restaurants?includeInactive=true', { cache: 'no-store' })
      const json = await res.json()
      if (res.ok && json.success && Array.isArray(json.data)) {
        setExistingRestaurants(json.data)
      }
    } catch (err) {
      console.error('Failed to fetch existing restaurants:', err)
    } finally {
      setLoadingExistingRests(false)
    }
  }

  useEffect(() => {
    if (addRestOpen && isSuperAdmin) {
      fetchExistingRestaurants()
    }
  }, [addRestOpen, isSuperAdmin])

  useEffect(() => {
    if (!isSuperAdmin) return
    const onRefreshRestaurants = () => {
      if (addRestOpen) fetchExistingRestaurants()
    }
    window.addEventListener('rms:menu-imported', onRefreshRestaurants)
    return () => window.removeEventListener('rms:menu-imported', onRefreshRestaurants)
  }, [addRestOpen, isSuperAdmin])

  const handleToggleExistingRestStatus = async (rest: { id: string; status: string }) => {
    const nextStatus = rest.status === 'active' ? 'inactive' : 'active'
    setTogglingRestId(rest.id)
    setExistingRestaurants((prev) =>
      prev.map((r) => (r.id === rest.id ? { ...r, status: nextStatus } : r))
    )
    try {
      const res = await fetch('/api/restaurants', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: rest.id, status: nextStatus }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json?.message || 'Failed to update status')
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('rms:restaurant-created', { detail: json.data }))
      }
    } catch {
      setExistingRestaurants((prev) =>
        prev.map((r) => (r.id === rest.id ? { ...r, status: rest.status } : r))
      )
    } finally {
      setTogglingRestId(null)
    }
  }

  const openScannerForExistingRestaurant = (rest: {
    id: string
    name: string
    cuisineType?: string | null
  }) => {
    setCreatedRestForScan({
      id: rest.id,
      name: rest.name,
      cuisineType: rest.cuisineType,
    })
    setAddRestOpen(false)
    setScanAfterRestOpen(true)
  }

  const filteredExistingRestaurants = existingRestaurants.filter((r) => {
    const q = restSearch.trim().toLowerCase()
    if (!q) return true
    return (
      r.name.toLowerCase().includes(q) ||
      (r.cuisineType || '').toLowerCase().includes(q) ||
      (r.address || '').toLowerCase().includes(q) ||
      (r.ownerName || '').toLowerCase().includes(q)
    )
  })

  const submitCreateRestaurant = async (openMenuScannerAfter: boolean) => {
    if (!isSuperAdmin) return

    const trimmedName = restForm.name.trim()
    const trimmedCuisine = restForm.cuisineType.trim()
    const trimmedPhone = restForm.phone.trim()
    const trimmedEmail = restForm.email.trim()
    const trimmedAddress = restForm.address.trim()
    const trimmedOwnerName = restForm.ownerName.trim()
    const trimmedOwnerEmail = restForm.ownerEmail.trim()

    if (!trimmedName) return setRestError('Restaurant name is required.')
    if (!trimmedCuisine) return setRestError('Cuisine type is required.')
    if (!trimmedPhone) return setRestError('Contact number is required.')
    if (trimmedEmail && !REST_EMAIL_REGEX.test(trimmedEmail)) {
      return setRestError('Please enter a valid official email address.')
    }
    if (!trimmedAddress) return setRestError('Address / location is required.')
    if (!trimmedOwnerName) return setRestError('Owner name is required.')
    if (trimmedOwnerEmail && !REST_EMAIL_REGEX.test(trimmedOwnerEmail)) {
      return setRestError('Please enter a valid owner email address.')
    }

    setRestSaving(true)
    setRestError(null)
    try {
      const res = await fetch('/api/restaurants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          cuisineType: trimmedCuisine,
          logoUrl: restForm.logoUrl.trim() || undefined,
          phone: trimmedPhone,
          email: trimmedEmail || undefined,
          address: trimmedAddress,
          ownerName: trimmedOwnerName,
          ownerEmail: trimmedOwnerEmail || undefined,
          status: restForm.status,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Failed to create restaurant')
      }
      if (json.alreadyExists && !openMenuScannerAfter) {
        setRestError(`"${json.data?.name || trimmedName}" already exists in Existing Restaurants above.`)
        await fetchExistingRestaurants()
        return
      }
      setRestForm(INITIAL_RESTAURANT_FORM)
      setAddRestOpen(false)
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('rms:restaurant-created', { detail: json.data }))
      }
      if (json.data?.id) {
        setExistingRestaurants((prev) => {
          const exists = prev.some((r) => r.id === json.data.id)
          return exists ? prev : [{ ...json.data, dishCount: 0 }, ...prev]
        })
      }
      if (openMenuScannerAfter && json.data?.id) {
        setCreatedRestForScan({
          id: json.data.id,
          name: json.data.name,
          cuisineType: json.data.cuisineType,
        })
        setScanAfterRestOpen(true)
      }
      router.refresh()
    } catch (err: any) {
      setRestError(err?.message || 'Failed to create restaurant')
    } finally {
      setRestSaving(false)
    }
  }

  const handleCreateRestaurant = async (e: React.FormEvent) => {
    e.preventDefault()
    await submitCreateRestaurant(false)
  }

  // Dynamic user data
  const isSuperAdminRole = String(auth?.role || '').toUpperCase() === 'SUPER_ADMIN' || String(auth?.role || '').toUpperCase() === 'SUPERADMIN'
  const rawAuthName = auth?.name || ''
  const resolvedName = isSuperAdminRole && (!rawAuthName || rawAuthName.toLowerCase() === 'rajesh')
    ? 'Super Admin'
    : rawAuthName

  const userName = loading
    ? 'Loading...'
    : resolvedName || (isSuperAdminRole ? 'Super Admin' : isCustomer ? 'Customer' : isDJ ? 'DJ' : isWaiter ? 'Waiter' : isChef ? 'Chef' : isVendor ? 'Vendor' : isInventoryManager ? 'Inventory Manager' : isAdmin ? 'Admin' : 'Staff')
  const userEmail = loading ? '' : auth?.email || ''
  const initials =
    userName && userName !== 'Loading...'
      ? userName
          .split(' ')
          .map((n) => n[0])
          .filter(Boolean)
          .join('')
          .substring(0, 2)
          .toUpperCase() || 'U'
      : 'U'

  // Dynamic navigation groups with Role-Based Access Control (RBAC):
  // 1. CHEF: Focused strictly on Kitchen Display, Menu Management, and Tables (Reservations & Live Orders removed).
  // 2. WAITER: Tables, Reservations, Live Orders, Kitchen Display, and Menu Management.
  // 3. CUSTOMER: Customer operations and menu without internal settings
  // 4. ADMIN/SUPER_ADMIN: Full system control across operations, kitchen, and business settings
  const navGroups = (() => {
    if (isDJ) {
      return [
        {
          label: 'DJ BOOTH',
          items: [
            { label: 'DJ Dashboard', href: '/dj', icon: Disc3 },
          ],
        },
      ]
    }

    if (isChef) {
      return [
        {
          label: 'OPERATIONS',
          items: [
            { label: 'Tables', href: '/tables', icon: TableProperties },
          ],
        },
        {
          label: 'KITCHEN & INVENTORY',
          items: [
            {
              label: 'Kitchen Display',
              href: '/kitchen',
              icon: ChefHat,
              badge: counts?.kitchenLive ? 'Live' : undefined,
            },
            { label: 'Menu Management', href: '/admin-menu', icon: UtensilsCrossed },
            { label: 'Inventory', href: '/inventory', icon: Package },
          ],
        },
      ]
    }

    if (isWaiter) {
      return [
        {
          label: 'OPERATIONS',
          items: [
            { label: 'Tables', href: '/tables', icon: TableProperties },
            {
              label: 'Reservations',
              href: '/reservations',
              icon: CalendarDays,
              badge: counts?.reservations ? String(counts.reservations) : undefined,
            },
            {
              label: 'Live Orders',
              href: '/orders',
              icon: Zap,
              badge: counts?.liveOrders ? String(counts.liveOrders) : undefined,
            },
          ],
        },
        {
          label: 'KITCHEN',
          items: [
            {
              label: 'Kitchen Display',
              href: '/kitchen',
              icon: ChefHat,
              badge: counts?.kitchenLive ? 'Live' : undefined,
            },
            { label: 'Menu Management', href: '/admin-menu', icon: UtensilsCrossed },
          ],
        },
      ]
    }

    if (isCustomer) {
      return [
        {
          label: 'OPERATIONS',
          items: [
            {
              label: 'Customer Dashboard',
              href: '/customer-dashboard',
              icon: LayoutDashboard,
            },
            {
              label: 'All Orders',
              href: '/customer-orders',
              icon: Receipt,
              badge: counts?.liveOrders ? String(counts.liveOrders) : undefined,
            },
            {
              label: 'Digital Menu',
              href: '/menu',
              icon: UtensilsCrossed,
            },
          ],
        },
      ]
    }

    if (isVendor) {
      return [
        {
          label: 'VENDOR PORTAL',
          items: [
            { label: 'Vendor Dashboard', href: '/dashboard', icon: LayoutDashboard },
            { label: 'Restock Requests', href: '/vendor/dashboard', icon: Truck },
          ],
        },
      ]
    }

    if (isInventoryManager) {
      return [
        {
          label: 'OPERATIONS',
          items: [
            { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
          ],
        },
        {
          label: 'INVENTORY',
          items: [
            { label: 'Raw Materials', href: '/inventory-manager/inventory', icon: Package },
            { label: 'Vendor Requests', href: '/inventory-manager/vendor-requests', icon: Truck },
          ],
        },
      ]
    }

    return [
      {
        label: 'OPERATIONS',
        items: [
          { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
          { label: 'Tables', href: '/tables', icon: TableProperties },
          {
            label: 'Reservations',
            href: '/reservations',
            icon: CalendarDays,
            badge: counts?.reservations ? String(counts.reservations) : undefined,
          },
          {
            label: 'Live Orders',
            href: '/orders',
            icon: Zap,
            badge: counts?.liveOrders ? String(counts.liveOrders) : undefined,
          },
        ],
      },
      {
        label: 'KITCHEN & INVENTORY',
        items: [
          {
            label: 'Kitchen Display',
            href: '/kitchen',
            icon: ChefHat,
            badge: counts?.kitchenLive ? 'Live' : undefined,
          },
          { label: 'Menu Management', href: '/admin-menu', icon: UtensilsCrossed },
          { label: 'Inventory', href: '/inventory', icon: Package },
          ...(isSuperAdmin
            ? [
                {
                  label: 'Add Restaurant',
                  href: '#add-restaurant',
                  icon: Store,
                  onClick: () => {
                    setRestError(null)
                    setAddRestOpen(true)
                  },
                },
              ]
            : []),
        ],
      },
      {
        label: 'BUSINESS',
        items: [
          { label: 'Billing & Invoices', href: '/billing', icon: Receipt },
          { label: 'Delivery Sync', href: '/integrations', icon: Globe },
          { label: 'Staff & Roles', href: '/staff', icon: UserCheck },
          { label: 'Settings', href: '/dashboard/settings', icon: Settings },
        ],
      },
    ]
  })()

  return (
    <>
    <Sidebar collapsible="icon" className="border-r border-sidebar-border bg-sidebar">
      {/* Header — Brand */}
      <SidebarHeader className="border-b border-sidebar-border p-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              tooltip={isCustomer ? "Go to Home Page" : isWaiter ? "Go to Tables" : isDJ ? "DJ Dashboard" : isVendor ? "Vendor Dashboard" : "Go to Home Page"}
              render={<Link href={isCustomer ? '/' : isWaiter ? '/tables' : isDJ ? '/dj' : isVendor ? '/vendor/dashboard' : '/'} />}
              className="hover:bg-sidebar-accent/50 w-full"
            >
              <div className="flex size-8 items-center justify-center rounded-lg bg-gradient-to-tr from-orange-500 to-amber-500 text-white shrink-0 shadow-sm shadow-orange-500/25">
                <UtensilsCrossed className="size-4" />
              </div>
              <div className="flex flex-col gap-0.5 leading-none min-w-0 text-left">
                <span className="font-bold text-sm tracking-tight">
                  Resto<span className="text-orange-500">Sphere</span>
                </span>
                <span className="text-xs text-muted-foreground truncate">
                  {isCustomer ? 'Customer Portal' : isWaiter ? 'Waiter Console' : isDJ ? 'DJ Console' : isVendor ? 'Vendor Portal' : isInventoryManager ? 'Inventory Portal' : 'Restaurant OS'}
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      {/* Navigation */}
      <SidebarContent className="px-2 py-2">
        {navGroups.map((group) => (
          <SidebarGroup key={group.label} className="py-1">
            <SidebarGroupLabel className="text-[11px] font-semibold text-muted-foreground/80 tracking-wider px-2 uppercase">
              {group.label}
            </SidebarGroupLabel>
            <SidebarMenu>
              {group.items.map((item: { label: string; href: string; icon: any; badge?: string; onClick?: () => void }) => {
                const isActive = item.onClick
                  ? false
                  : item.href === '/dashboard'
                    ? pathname === '/dashboard' || pathname === '/'
                    : pathname.startsWith(item.href)

                return (
                  <SidebarMenuItem key={item.label}>
                    <SidebarMenuButton
                      isActive={isActive}
                      tooltip={item.label}
                      {...(item.onClick
                        ? { onClick: item.onClick, className: 'cursor-pointer' }
                        : { render: <Link href={item.href} /> })}
                    >
                      <item.icon className={cn('size-4 shrink-0', isActive && 'text-primary')} />
                      <span className="truncate">{item.label}</span>
                      {item.badge !== undefined && (
                        <Badge
                          variant={item.badge === 'Live' ? 'default' : 'secondary'}
                          className={cn(
                            'ml-auto h-5 min-w-5 px-1.5 text-[11px] font-medium shrink-0',
                            item.badge === 'Live' && 'bg-success text-success-foreground hover:bg-success'
                          )}
                        >
                          {item.badge === 'Live' ? (
                            <span className="flex items-center gap-1">
                              <span className="size-1.5 rounded-full bg-success-foreground animate-pulse" />
                              Live
                            </span>
                          ) : (
                            item.badge
                          )}
                        </Badge>
                      )}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
          </SidebarGroup>
        ))}
      </SidebarContent>

      {/* Footer — Interactive User Profile Dropdown & Sign Out Flow */}
      <SidebarFooter className="border-t border-sidebar-border p-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <SidebarMenuButton
                    size="lg"
                    className="data-[state=open]:bg-sidebar-accent hover:bg-sidebar-accent/50 w-full cursor-pointer"
                  />
                }
              >
                <Avatar className="size-8 shrink-0 ring-1 ring-primary/20">
                  <AvatarFallback className={cn(
                    "text-xs font-bold",
                    isCustomer ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-primary/15 text-primary"
                  )}>
                    {initials}
                  </AvatarFallback>
                </Avatar>
                <div className="flex flex-col gap-0.5 leading-none min-w-0 text-left">
                  <span className="font-semibold text-sm truncate text-foreground">
                    {userName}
                  </span>
                  <span className="text-xs text-muted-foreground truncate">
                    {userEmail}
                  </span>
                </div>
                <ChevronDown className="ml-auto size-4 text-muted-foreground shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-64 p-1.5" align="start" side="top" sideOffset={8}>
                {/* User details header */}
                <DropdownMenuLabel className="flex flex-col gap-1 pb-2 pt-1 px-2">
                  <div className="font-semibold text-sm text-foreground">{userName}</div>
                  <div className="text-xs text-muted-foreground truncate">{userEmail}</div>
                  <div className="mt-1">
                    <Badge
                      variant="outline"
                      className={cn(
                        "text-[10px] uppercase font-mono tracking-wider",
                        isCustomer
                          ? "border-emerald-500/30 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10"
                          : isWaiter
                          ? "border-amber-500/30 text-amber-500 dark:text-amber-400 bg-amber-500/10"
                          : isChef
                          ? "border-sky-500/30 text-sky-500 dark:text-sky-400 bg-sky-500/10"
                          : isSuperAdmin
                          ? "border-indigo-500/30 text-indigo-400 bg-indigo-500/10"
                          : "border-primary/30 text-primary bg-primary/5"
                      )}
                    >
                      {loading ? '...' : (userRole || 'STAFF')}
                    </Badge>
                  </div>
                </DropdownMenuLabel>
                {/* Divider */}
                <DropdownMenuSeparator className="my-1" />
                {/* Account / Profile Action */}
                {isCustomer ? (
                  <DropdownMenuItem
                    render={<Link href="/orders" />}
                    className="cursor-pointer gap-2 py-2 px-2"
                  >
                    <Zap className="size-4 text-muted-foreground" />
                    <span>Live Orders</span>
                  </DropdownMenuItem>
                ) : isWaiter ? (
                  <DropdownMenuItem
                    render={<Link href="/tables" />}
                    className="cursor-pointer gap-2 py-2 px-2"
                  >
                    <TableProperties className="size-4 text-muted-foreground" />
                    <span>Assigned Tables</span>
                  </DropdownMenuItem>
                ) : isChef ? (
                  <DropdownMenuItem
                    render={<Link href="/kitchen" />}
                    className="cursor-pointer gap-2 py-2 px-2"
                  >
                    <ChefHat className="size-4 text-muted-foreground" />
                    <span>Kitchen Display</span>
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    render={<Link href="/dashboard/settings" />}
                    className="cursor-pointer gap-2 py-2 px-2"
                  >
                    <Settings className="size-4 text-muted-foreground" />
                    <span>Account Settings</span>
                  </DropdownMenuItem>
                )}
                {/* Divider */}
                <DropdownMenuSeparator className="my-1" />
                {/* Sign Out */}
                <DropdownMenuItem
                  variant="destructive"
                  onClick={handleLogout}
                  disabled={loggingOut}
                  className="cursor-pointer gap-2 py-2 px-2 text-destructive focus:bg-destructive/10 focus:text-destructive"
                >
                  {loggingOut ? (
                    <Loader2 className="size-4 animate-spin text-destructive" />
                  ) : (
                    <LogOut className="size-4 text-destructive" />
                  )}
                  <span>{loggingOut ? 'Signing out...' : 'Sign Out'}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>

    {isSuperAdmin && (
      <Dialog
        open={addRestOpen}
        onOpenChange={(open) => {
          setAddRestOpen(open)
          if (!open) setRestError(null)
        }}
      >
        <DialogContent className="w-[calc(100%-1.5rem)] max-w-xl sm:max-w-2xl max-h-[90dvh] flex flex-col gap-0 overflow-hidden p-0 rounded-2xl border-border/80 shadow-2xl">
          <DialogHeader className="px-5 py-4 sm:px-6 border-b bg-gradient-to-r from-orange-500/[0.08] via-amber-500/[0.04] to-transparent shrink-0">
            <div className="flex items-center gap-3.5 pr-6">
              <div className="flex size-10 items-center justify-center rounded-xl bg-gradient-to-tr from-orange-500 to-amber-500 text-white shadow-md shadow-orange-500/25 shrink-0">
                <Store className="size-5" />
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-base sm:text-lg font-bold tracking-tight">
                  Add New Restaurant
                </DialogTitle>
                <DialogDescription className="text-xs sm:text-[13px] text-muted-foreground mt-0.5">
                  Onboard a new branch or partner restaurant to RestoSphere.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <form onSubmit={handleCreateRestaurant} className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6 space-y-4">
              {restError && (
                <div className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs font-medium text-destructive">
                  <AlertCircle className="size-4 shrink-0 mt-0.5" />
                  <span>{restError}</span>
                </div>
              )}

              {/* Existing Restaurants Directory */}
              <div className="rounded-xl border border-border/80 bg-background p-3.5 space-y-2.5 shadow-2xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Existing Restaurants ({existingRestaurants.length})
                    </h3>
                    {loadingExistingRests && <Loader2 className="size-3 animate-spin text-orange-500" />}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowExistingRests((v) => !v)}
                    className="text-[11px] font-semibold text-orange-600 dark:text-orange-400 hover:underline cursor-pointer"
                  >
                    {showExistingRests ? 'Hide list' : 'Show list'}
                  </button>
                </div>

                {showExistingRests && (
                  <>
                    {existingRestaurants.length > 2 && (
                      <div className="relative">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
                        <Input
                          value={restSearch}
                          onChange={(e) => setRestSearch(e.target.value)}
                          placeholder="Search existing restaurants..."
                          className="h-8 pl-8 text-xs bg-muted/20 rounded-lg"
                        />
                      </div>
                    )}

                    {loadingExistingRests && existingRestaurants.length === 0 ? (
                      <div className="py-4 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                        <Loader2 className="size-3.5 animate-spin text-orange-500" />
                        <span>Loading existing restaurants...</span>
                      </div>
                    ) : filteredExistingRestaurants.length === 0 ? (
                      <p className="py-3 text-center text-xs text-muted-foreground">
                        {restSearch.trim()
                          ? `No restaurants match "${restSearch}".`
                          : 'No existing restaurants found yet. Add your first restaurant below.'}
                      </p>
                    ) : (
                      <div className="max-h-48 overflow-y-auto divide-y divide-border/60 rounded-lg border border-border/60 bg-muted/10">
                        {filteredExistingRestaurants.map((rest) => {
                          const isActive = rest.status === 'active'
                          return (
                            <div
                              key={rest.id}
                              className="flex items-center justify-between gap-2.5 px-3 py-2 hover:bg-muted/30 transition-colors"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                {rest.logoUrl ? (
                                  <img
                                    src={rest.logoUrl}
                                    alt={rest.name}
                                    className="size-8 rounded-lg object-cover border border-border shrink-0"
                                  />
                                ) : (
                                  <div className="size-8 rounded-lg bg-orange-500/15 text-orange-600 dark:text-orange-400 flex items-center justify-center text-xs font-bold shrink-0">
                                    {rest.name.slice(0, 2).toUpperCase()}
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-semibold text-foreground truncate">
                                      {rest.name}
                                    </span>
                                    <Badge
                                      variant="outline"
                                      className="text-[10px] h-4 px-1.5 font-normal text-muted-foreground shrink-0"
                                    >
                                      <DishIcon className="size-2.5 mr-0.5" />
                                      {rest.dishCount ?? 0}
                                    </Badge>
                                  </div>
                                  <p className="text-[11px] text-muted-foreground truncate">
                                    {[rest.cuisineType, rest.address || rest.ownerName]
                                      .filter(Boolean)
                                      .join(' · ') || 'No cuisine/address set'}
                                  </p>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={togglingRestId === rest.id}
                                  onClick={() => handleToggleExistingRestStatus(rest)}
                                  title="Click to toggle active/inactive"
                                  className={cn(
                                    'px-2 py-1 rounded-md text-[10px] font-semibold capitalize border transition-colors cursor-pointer',
                                    isActive
                                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20'
                                      : 'bg-muted text-muted-foreground border-border hover:text-foreground'
                                  )}
                                >
                                  {isActive ? 'active' : 'inactive'}
                                </button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => openScannerForExistingRestaurant(rest)}
                                  className="h-7 px-2 text-[11px] font-semibold border-orange-500/40 text-orange-600 dark:text-orange-400 hover:bg-orange-500/10 gap-1 cursor-pointer"
                                >
                                  <ScanLine className="size-3" />
                                  Scan Menu
                                </Button>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Brand Identity Card */}
              <div className="rounded-xl border border-border/70 bg-muted/20 p-4 space-y-3.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Restaurant Identity
                  </h3>
                  <span className="text-[11px] text-muted-foreground">* Required</span>
                </div>

                <div className="flex flex-col sm:flex-row gap-4 items-start">
                  {/* Compact Square Logo Uploader */}
                  <div className="shrink-0">
                    <input
                      ref={restLogoInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/jpg,image/webp"
                      onChange={handleRestLogoUpload}
                      className="hidden"
                    />
                    {restForm.logoUrl ? (
                      <div className="relative group size-24 rounded-2xl overflow-hidden border border-border bg-background shadow-xs">
                        <img
                          src={restForm.logoUrl}
                          alt="Restaurant logo preview"
                          className="size-full object-cover"
                        />
                        <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            disabled={restLogoUploading}
                            onClick={() => restLogoInputRef.current?.click()}
                            className="px-2 py-1 rounded-md bg-white/90 text-[10px] font-semibold text-foreground hover:bg-white cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={restLogoUploading}
                            onClick={() => setRestForm((prev) => ({ ...prev, logoUrl: '' }))}
                            aria-label="Remove logo"
                            className="p-1 rounded-md bg-destructive/90 text-white hover:bg-destructive cursor-pointer"
                          >
                            <X className="size-3" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={restLogoUploading}
                        onClick={() => restLogoInputRef.current?.click()}
                        className="size-24 rounded-2xl border border-dashed border-border/90 bg-background/80 hover:bg-background hover:border-orange-500/60 transition-all flex flex-col items-center justify-center gap-1.5 text-center px-2 cursor-pointer disabled:opacity-50"
                      >
                        {restLogoUploading ? (
                          <Loader2 className="size-5 animate-spin text-orange-500" />
                        ) : (
                          <div className="size-8 rounded-full bg-orange-500/10 text-orange-600 dark:text-orange-400 flex items-center justify-center">
                            <Upload className="size-4" />
                          </div>
                        )}
                        <span className="text-[11px] font-semibold text-foreground leading-tight">
                          {restLogoUploading ? 'Uploading...' : 'Add Logo'}
                        </span>
                        <span className="text-[9px] text-muted-foreground">Optional</span>
                      </button>
                    )}
                  </div>

                  {/* Name & Cuisine */}
                  <div className="flex-1 w-full grid grid-cols-1 gap-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="sidebar-rest-name" className="text-xs font-semibold">
                        Restaurant Name *
                      </Label>
                      <Input
                        id="sidebar-rest-name"
                        value={restForm.name}
                        onChange={(e) => setRestForm((prev) => ({ ...prev, name: e.target.value }))}
                        placeholder="e.g. Spice Garden"
                        required
                        className="h-9 text-sm bg-background rounded-lg"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="sidebar-rest-cuisine" className="text-xs font-semibold">
                        Cuisine Type *
                      </Label>
                      <Input
                        id="sidebar-rest-cuisine"
                        value={restForm.cuisineType}
                        onChange={(e) => setRestForm((prev) => ({ ...prev, cuisineType: e.target.value }))}
                        placeholder="e.g. North Indian, Chinese, Continental"
                        required
                        className="h-9 text-sm bg-background rounded-lg"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Contact & Location Card */}
              <div className="rounded-xl border border-border/70 bg-muted/20 p-4 space-y-3.5">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Contact & Location
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="sidebar-rest-phone" className="text-xs font-semibold flex items-center gap-1.5">
                      <Phone className="size-3.5 text-muted-foreground" />
                      Contact Number *
                    </Label>
                    <Input
                      id="sidebar-rest-phone"
                      type="tel"
                      value={restForm.phone}
                      onChange={(e) => setRestForm((prev) => ({ ...prev, phone: e.target.value }))}
                      placeholder="+91 XXXXX XXXXX"
                      required
                      className="h-9 text-sm bg-background rounded-lg"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="sidebar-rest-email" className="text-xs font-semibold flex items-center gap-1.5">
                      <Mail className="size-3.5 text-muted-foreground" />
                      Official Email <span className="text-muted-foreground font-normal">(Optional)</span>
                    </Label>
                    <Input
                      id="sidebar-rest-email"
                      type="email"
                      value={restForm.email}
                      onChange={(e) => setRestForm((prev) => ({ ...prev, email: e.target.value }))}
                      placeholder="restaurant@example.com"
                      className="h-9 text-sm bg-background rounded-lg"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="sidebar-rest-address" className="text-xs font-semibold flex items-center gap-1.5">
                    <MapPin className="size-3.5 text-muted-foreground" />
                    Address / Location *
                  </Label>
                  <Textarea
                    id="sidebar-rest-address"
                    value={restForm.address}
                    onChange={(e) => setRestForm((prev) => ({ ...prev, address: e.target.value }))}
                    placeholder="Enter complete restaurant address, landmark & city"
                    required
                    rows={2}
                    className="text-sm bg-background rounded-lg resize-none"
                  />
                </div>
              </div>

              {/* Owner & Status Card */}
              <div className="rounded-xl border border-border/70 bg-muted/20 p-4 space-y-3.5">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Owner & Availability
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="sidebar-rest-owner-name" className="text-xs font-semibold flex items-center gap-1.5">
                      <User className="size-3.5 text-muted-foreground" />
                      Owner Name *
                    </Label>
                    <Input
                      id="sidebar-rest-owner-name"
                      value={restForm.ownerName}
                      onChange={(e) => setRestForm((prev) => ({ ...prev, ownerName: e.target.value }))}
                      placeholder="Enter owner name"
                      required
                      className="h-9 text-sm bg-background rounded-lg"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="sidebar-rest-owner-email" className="text-xs font-semibold flex items-center gap-1.5">
                      <Mail className="size-3.5 text-muted-foreground" />
                      Owner Email <span className="text-muted-foreground font-normal">(Optional)</span>
                    </Label>
                    <Input
                      id="sidebar-rest-owner-email"
                      type="email"
                      value={restForm.ownerEmail}
                      onChange={(e) => setRestForm((prev) => ({ ...prev, ownerEmail: e.target.value }))}
                      placeholder="owner@example.com"
                      className="h-9 text-sm bg-background rounded-lg"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <div>
                    <p className="text-xs font-semibold text-foreground">Restaurant Status</p>
                    <p className="text-[11px] text-muted-foreground">
                      Control whether this restaurant is immediately live on the platform
                    </p>
                  </div>
                  <div className="inline-flex rounded-lg border border-border bg-background p-0.5 shrink-0">
                    {(['active', 'inactive'] as const).map((statusOption) => {
                      const selected = restForm.status === statusOption
                      return (
                        <button
                          key={statusOption}
                          type="button"
                          onClick={() => setRestForm((prev) => ({ ...prev, status: statusOption }))}
                          className={cn(
                            'flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all cursor-pointer capitalize',
                            selected
                              ? statusOption === 'active'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 shadow-xs'
                                : 'bg-muted text-foreground shadow-xs'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          <span
                            className={cn(
                              'size-1.5 rounded-full',
                              statusOption === 'active' ? 'bg-emerald-500' : 'bg-muted-foreground/60'
                            )}
                          />
                          {statusOption}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            </div>

            <DialogFooter className="mx-0 mb-0 px-5 py-3.5 sm:px-6 border-t bg-muted/30 shrink-0 flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAddRestOpen(false)}
                disabled={restSaving}
                className="w-full sm:w-auto h-9 px-4 rounded-lg cursor-pointer"
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={restSaving || restLogoUploading}
                onClick={() => submitCreateRestaurant(true)}
                className="w-full sm:w-auto h-9 px-4 rounded-lg font-semibold border-orange-500/40 text-orange-600 dark:text-orange-400 hover:bg-orange-500/10 gap-1.5 cursor-pointer"
              >
                <ScanLine className="size-3.5" />
                Save & Scan Menu
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={restSaving || restLogoUploading}
                className="w-full sm:w-auto h-9 px-5 rounded-lg font-semibold bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white shadow-sm shadow-orange-500/25 cursor-pointer"
              >
                {restSaving ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin mr-1.5" />
                    Saving Restaurant...
                  </>
                ) : (
                  'Save Restaurant'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    )}

    {isSuperAdmin && createdRestForScan && (
      <MenuScanImportDialog
        open={scanAfterRestOpen}
        onOpenChange={setScanAfterRestOpen}
        restaurants={
          existingRestaurants.some((r) => r.id === createdRestForScan.id)
            ? existingRestaurants
            : [createdRestForScan, ...existingRestaurants]
        }
        defaultRestaurantId={createdRestForScan.id}
        isSuperAdmin={true}
        onImported={() => {
          fetchExistingRestaurants()
          router.refresh()
        }}
      />
    )}
    </>
  )
}
