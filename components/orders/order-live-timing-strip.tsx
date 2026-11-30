'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { Clock, Flame, Lock, CheckCircle2, Timer, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface OrderLiveBatchInfo {
  id: string
  status: 'PREPARING_LOCK_WINDOW' | 'IN_KITCHEN_LOCKED' | 'READY' | 'SERVED'
  startedAt: number
  timerExpiresAt: number
  dishName: string
  totalQuantity: number
}

export interface OrderTimingLike {
  status: string
  cookingStartedAt?: string | null
  liveBatch?: OrderLiveBatchInfo | null
}

/**
 * Shared single-timer hook for order lists.
 * Runs at 250ms while a 20s live window is open, 1000ms while cooking,
 * and pauses completely when idle or when the browser tab is hidden.
 */
export function useLiveTimerTick(orders: OrderTimingLike[], serverDelta = 0): number {
  const [now, setNow] = useState<number>(() => Date.now())

  const hasCookingOrder = orders.some((o) => {
    const st = String(o.status || '').toLowerCase()
    return st === 'preparing' || st === 'cooking'
  })

  const hasOpen20sWindow = orders.some((o) => {
    const st = String(o.status || '').toLowerCase()
    if (st !== 'preparing' && st !== 'cooking') return false
    if (o.liveBatch?.status === 'PREPARING_LOCK_WINDOW') return true
    if (o.cookingStartedAt) {
      const startMs = new Date(o.cookingStartedAt).getTime()
      if (Number.isFinite(startMs) && Date.now() + serverDelta < startMs + 20_000) {
        return true
      }
    }
    return false
  })

  useEffect(() => {
    if (!hasCookingOrder) return

    const tickMs = hasOpen20sWindow ? 250 : 1000
    setNow(Date.now())

    const interval = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        setNow(Date.now())
      }
    }, tickMs)

    return () => clearInterval(interval)
  }, [hasCookingOrder, hasOpen20sWindow])

  return now + serverDelta
}

function formatMinSec(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

interface OrderLiveTimingStripProps {
  status: string
  nowMs: number
  estimatedPrepMinutes?: number
  cookingStartedAt?: string | null
  estimatedCompletionTime?: string | null
  preparedAt?: string | null
  liveBatch?: OrderLiveBatchInfo | null
  appendHref?: string
}

export const OrderLiveTimingStrip = React.memo(function OrderLiveTimingStrip({
  status,
  nowMs,
  estimatedPrepMinutes = 15,
  cookingStartedAt,
  estimatedCompletionTime,
  preparedAt,
  liveBatch,
  appendHref,
}: OrderLiveTimingStripProps) {
  const statusLower = String(status || '').toLowerCase().trim()
  const prepMins = Math.max(1, Number(estimatedPrepMinutes) || 15)

  if (['cancelled', 'refunded', 'served', 'completed'].includes(statusLower)) {
    return null
  }

  // 1. Queued / Confirmed — show expected preparation duration
  if (['pending', 'accepted', 'confirmed'].includes(statusLower)) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2 text-[11px]">
        <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
          <Clock className="size-3.5 shrink-0" />
          <span>Est. Preparation Time: ~{prepMins} min</span>
        </div>
        <span className="text-[10px] font-medium text-muted-foreground">
          20s live add-on timer starts when chef begins cooking
        </span>
      </div>
    )
  }

  // 2. Ready on pass — show exact actual preparation duration if recorded
  if (statusLower === 'ready') {
    const startMs = cookingStartedAt ? new Date(cookingStartedAt).getTime() : NaN
    const endMs = preparedAt ? new Date(preparedAt).getTime() : NaN
    const actualSec =
      Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
        ? Math.floor((endMs - startMs) / 1000)
        : null

    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.08] px-3 py-2 text-[11px]">
        <div className="flex items-center gap-1.5 font-bold text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="size-3.5 shrink-0" />
          <span>
            {actualSec !== null
              ? `Prepared in ${formatMinSec(actualSec)} min — Ready on the pass!`
              : 'Prepared fresh — Ready on the pass for pickup!'}
          </span>
        </div>
        <span className="font-mono text-[10px] font-semibold text-emerald-700/80 dark:text-emerald-300/80">
          Est. {prepMins}m
        </span>
      </div>
    )
  }

  // 3. Actively Cooking / Preparing — show BOTH 20s Grace Window Timer & Prep Countdown
  if (statusLower === 'preparing' || statusLower === 'cooking') {
    const cookStartMs = cookingStartedAt
      ? new Date(cookingStartedAt).getTime()
      : liveBatch?.startedAt || nowMs
    const safeStartMs = Number.isFinite(cookStartMs) ? cookStartMs : nowMs

    const elapsedSec = Math.max(0, Math.floor((nowMs - safeStartMs) / 1000))
    const targetEndMs = estimatedCompletionTime
      ? new Date(estimatedCompletionTime).getTime()
      : safeStartMs + prepMins * 60_000
    const totalPrepSec = Math.max(60, Math.round((targetEndMs - safeStartMs) / 1000))
    const remainingPrepSec = Math.max(0, Math.ceil((targetEndMs - nowMs) / 1000))
    const prepProgress = Math.min(100, Math.max(4, (elapsedSec / totalPrepSec) * 100))
    const isOverdue = remainingPrepSec === 0

    // 20-second add-on window (synced with KDS live batch or fallback to first 20s of cooking)
    const batchExpiresAt = liveBatch?.timerExpiresAt || safeStartMs + 20_000
    const remaining20sMs = Math.max(0, batchExpiresAt - nowMs)
    const remaining20sSec = Math.ceil(remaining20sMs / 1000)
    const is20sWindowOpen =
      remaining20sMs > 0 &&
      (!liveBatch || liveBatch.status === 'PREPARING_LOCK_WINDOW')
    const windowProgress = Math.min(100, Math.max(0, (remaining20sMs / 20_000) * 100))

    return (
      <div className="space-y-2">
        {/* A. Live Cooking Elapsed & Estimated Prep Remaining */}
        <div className="rounded-xl border border-orange-500/30 bg-orange-500/[0.06] px-3 py-2.5 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 font-bold text-orange-700 dark:text-orange-300">
              <Flame className="size-3.5 shrink-0 animate-pulse text-orange-500" />
              <span className="font-mono">{formatMinSec(elapsedSec)} min</span>
              <span className="font-semibold text-foreground/80">cooking</span>
            </div>

            <div className="flex items-center gap-1.5 font-mono font-bold">
              <Timer className="size-3.5 text-orange-500 shrink-0" />
              {!isOverdue ? (
                <span className="text-foreground">
                  ~{formatMinSec(remainingPrepSec)} left{' '}
                  <span className="text-[10px] font-normal text-muted-foreground">
                    (Est. {prepMins}m)
                  </span>
                </span>
              ) : (
                <span className="text-amber-600 dark:text-amber-400">
                  Finishing shortly (Est. {prepMins}m)
                </span>
              )}
            </div>
          </div>

          <div className="h-1.5 w-full rounded-full bg-orange-500/15 overflow-hidden">
            <div
              className={cn(
                'h-full rounded-full transition-all duration-500',
                isOverdue
                  ? 'bg-amber-500 animate-pulse'
                  : 'bg-gradient-to-r from-orange-500 to-emerald-500'
              )}
              style={{ width: `${prepProgress}%` }}
            />
          </div>
        </div>

        {/* B. 20-Second Live Kitchen Window (Matches KDS 20s Batch Timer) */}
        {is20sWindowOpen ? (
          <div className="relative overflow-hidden rounded-xl border border-amber-500/45 bg-amber-500/12 px-3 py-2">
            <div
              className="absolute left-0 top-0 h-0.5 bg-gradient-to-r from-amber-500 to-orange-500 transition-all duration-200 ease-linear"
              style={{ width: `${windowProgress}%` }}
            />
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5 font-extrabold text-amber-700 dark:text-amber-300">
                <span className="relative flex size-2 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-500 opacity-75" />
                  <span className="relative inline-flex rounded-full size-2 bg-amber-500" />
                </span>
                <span>20s Add-on Window:</span>
                <span className="font-mono rounded bg-amber-500 text-black px-1.5 py-0.2 text-[10px]">
                  00:{String(remaining20sSec).padStart(2, '0')}
                </span>
              </div>

              {appendHref ? (
                <Link
                  href={appendHref}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-black font-extrabold px-2 py-0.5 text-[10px] shadow-2xs transition-colors"
                >
                  <Plus className="size-3" />
                  <span>Add ({remaining20sSec}s)</span>
                </Link>
              ) : (
                <span className="text-[10px] font-medium text-amber-800/80 dark:text-amber-200/80">
                  Tap Add on Live Order within {remaining20sSec}s
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/35 px-3 py-1.5 text-[10px] text-muted-foreground">
            <span className="flex items-center gap-1.5 font-semibold">
              <Lock className="size-3 shrink-0" />
              <span>20s Batch Window Locked — Actively cooking in kitchen</span>
            </span>
            <span className="font-mono font-bold uppercase">Locked</span>
          </div>
        )}
      </div>
    )
  }

  return null
})
