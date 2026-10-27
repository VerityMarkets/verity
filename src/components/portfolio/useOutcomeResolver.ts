import { useEffect, useMemo } from 'react'
import { useMarketStore } from '@/stores/marketStore'
import type { ParsedMarket } from '@/lib/hyperliquid/types'

export interface ResolvedOutcome {
  market: ParsedMarket
  /** Yes payout in [0,1] once settled; undefined while the outcome is live. */
  settleFraction?: number
}

// Outcome ids already asked about (id -> last attempt ms). HL answers null for
// live outcomes, so the cooldown stops a re-request on every render.
const attempted = new Map<number, number>()
const RETRY_MS = 60_000

/**
 * Resolves outcome ids to parsed markets (live first, then the settled cache)
 * and fetches settled info for ids that neither source knows. Subscribes to
 * both maps so rows re-render when a fetch lands.
 */
export function useOutcomeResolver(outcomeIds: Iterable<number>) {
  const allOutcomes = useMarketStore((s) => s.allOutcomes)
  const settledOutcomes = useMarketStore((s) => s.settledOutcomes)
  const fetchSettledMarket = useMarketStore((s) => s.fetchSettledMarket)

  const key = [...new Set(outcomeIds)].sort((a, b) => a - b).join(',')

  useEffect(() => {
    if (!key) return
    const now = Date.now()
    for (const part of key.split(',')) {
      const id = Number(part)
      if (allOutcomes.has(id) || settledOutcomes.has(id)) continue
      if (now - (attempted.get(id) ?? 0) < RETRY_MS) continue
      attempted.set(id, now)
      fetchSettledMarket(id)
    }
  }, [key, allOutcomes, settledOutcomes, fetchSettledMarket])

  return useMemo(
    () =>
      (outcomeId: number): ResolvedOutcome | undefined => {
        const settled = settledOutcomes.get(outcomeId)
        const market = allOutcomes.get(outcomeId) ?? settled?.market
        if (!market) return undefined
        const fraction = settled ? parseFloat(settled.settleFraction) : NaN
        return { market, settleFraction: Number.isFinite(fraction) ? fraction : undefined }
      },
    [allOutcomes, settledOutcomes],
  )
}

/** Mark value per share for a held side: settlement payout, else the live mid. */
export function markPrice(
  side: number,
  mid: string | undefined,
  settleFraction: number | undefined,
): number | null {
  if (settleFraction !== undefined) return side === 0 ? settleFraction : 1 - settleFraction
  const m = mid ? parseFloat(mid) : NaN
  return Number.isFinite(m) ? m : null
}
