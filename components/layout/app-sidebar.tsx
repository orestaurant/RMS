'use client'

import { useState, useEffect } from 'react'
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
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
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

export function AppSidebar() {
  const pathname = usePathname()
  const router = useRouter()
  const { auth, loading } = useAuthContext()
  const [loggingOut, setLoggingOut] = useState(false)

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
              {group.items.map((item) => {
                const isActive =
                  item.href === '/dashboard'
                    ? pathname === '/dashboard' || pathname === '/'
                    : pathname.startsWith(item.href)

                return (
                  <SidebarMenuItem key={item.label}>
                    <SidebarMenuButton
                      isActive={isActive}
                      tooltip={item.label}
                      render={<Link href={item.href} />}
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
  )
}
