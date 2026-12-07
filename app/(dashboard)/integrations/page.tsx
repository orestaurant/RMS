'use client'

import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { TopNavbar } from '@/components/layout/top-navbar'
import { AggregatorsView } from '@/components/integrations/aggregators-view'
import { FeedbackIntegrationsView } from '@/components/integrations/feedback-integrations-view'

function IntegrationsContent() {
  const searchParams = useSearchParams()
  const view = searchParams.get('view')
  const tab = searchParams.get('tab')
  const isFeedbackView = view === 'feedback' || tab === 'reviews'

  if (isFeedbackView) {
    return (
      <>
        <TopNavbar
          title="Customer Feedback & Google Reviews"
          subtitle="Google Reviews & OAuth · Dining Discount Incentives"
        />
        <div className="p-6 max-w-7xl mx-auto">
          <FeedbackIntegrationsView />
        </div>
      </>
    )
  }

  return (
    <>
      <TopNavbar
        title="Delivery Aggregators"
        subtitle="Zomato · Swiggy · Uber Eats (BYOK)"
      />
      <div className="p-6 max-w-7xl mx-auto">
        <AggregatorsView />
      </div>
    </>
  )
}

export default function IntegrationsPage() {
  return (
    <Suspense
      fallback={
        <>
          <TopNavbar title="Delivery Aggregators" subtitle="Zomato · Swiggy · Uber Eats (BYOK)" />
          <div className="p-12 flex items-center justify-center text-muted-foreground text-sm gap-2">
            <Loader2 className="size-4 animate-spin text-primary" />
            <span>Loading...</span>
          </div>
        </>
      }
    >
      <IntegrationsContent />
    </Suspense>
  )
}
