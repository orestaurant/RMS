'use client'

import Link from 'next/link'
import { UserRound } from 'lucide-react'
import { TopNavbar } from '@/components/layout/top-navbar'
import { CustomerTopSearch } from '@/components/customer/customer-top-search'
import { CustomerOrdersView } from '@/components/customer/customer-orders-view'

export default function CustomerOrdersDashboardPage() {
  return (
    <>
      <TopNavbar
        leftSlot={
          <Link
            href="/customer-dashboard"
            aria-label="Customer Portal"
            title="Customer Portal — Live orders & guest services"
            className="inline-flex size-8 sm:size-9 shrink-0 items-center justify-center rounded-full bg-[#E23744]/10 text-[#E23744] dark:text-rose-400 border border-[#E23744]/25 hover:bg-[#E23744]/15 transition-colors shadow-2xs"
          >
            <UserRound className="size-4.5" />
          </Link>
        }
      >
        <CustomerTopSearch />
      </TopNavbar>
      <div className="flex flex-1 flex-col gap-6 p-4 md:p-6 max-w-7xl mx-auto w-full">
        <CustomerOrdersView hideHeader />
      </div>
    </>
  )
}
