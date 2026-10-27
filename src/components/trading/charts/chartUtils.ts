import { useEffect, useState } from 'react'
import { ColorType } from 'lightweight-charts'
import type { DeepPartial, ChartOptions } from 'lightweight-charts'
import type { ParsedMarket } from '@/lib/hyperliquid/types'
import { parseExpiry } from '@/lib/marketFormat'

// Re-export from shared location so existing imports keep working
export { parseExpiry, formatMarketName } from '@/lib/marketFormat'

export function parsePeriodMinutes(period: string): number {
  const match = period.match(/^(\d+)(m|H|D)$/i)
  if (!match) return 0
  const value = parseInt(match[1], 10)
  const unit = match[2]
  if (unit === 'm') return value
  if (unit === 'H' || unit === 'h') return value * 60
  if (unit === 'D' || unit === 'd') return value * 1440
  return 0
}

export function getBaseChartOptions(): DeepPartial<ChartOptions> {
  return {
    layout: {
      background: { type: ColorType.Solid, color: 'transparent' },
      textColor: '#6b7280',
      fontSize: 11,
    },
    grid: {
      vertLines: { color: 'rgba(255,255,255,0.03)' },
      horzLines: { color: 'rgba(255,255,255,0.03)' },
    },
    rightPriceScale: {
      borderColor: 'rgba(255,255,255,0.05)',
      scaleMargins: { top: 0.1, bottom: 0.1 },
    },
    timeScale: {
      borderColor: 'rgba(255,255,255,0.05)',
      timeVisible: true,
      secondsVisible: false,
    },
    crosshair: {
      vertLine: { color: 'rgba(245,158,11,0.3)', labelBackgroundColor: '#92400e' },
      horzLine: { color: 'rgba(245,158,11,0.3)', labelBackgroundColor: '#92400e' },
    },
    handleScale: { mouseWheel: true, pinch: true },
    handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true },
  }
}

/**
 * Convert a UTC millisecond timestamp to a lightweight-charts local Time value.
 * The offset is taken at the timestamp itself so history that crosses a DST
 * change still lines up with the wall clock.
 */
export function toLocalChartTime(utcMs: number): number {
  return Math.floor(utcMs / 1000) - new Date(utcMs).getTimezoneOffset() * 60
}

/** True once the expiry string is in the past; flips on its own when the deadline passes. */
export function useIsPast(expiry: string | undefined, skip = false): boolean {
  const deadline = !skip && expiry ? (parseExpiry(expiry)?.getTime() ?? null) : null
  const [, tick] = useState(0)

  useEffect(() => {
    if (deadline === null) return
    const wait = deadline - Date.now()
    // setTimeout overflows past ~24.8 days and fires immediately
    if (wait <= 0 || wait > 2_000_000_000) return
    const t = setTimeout(() => tick((n) => n + 1), wait + 50)
    return () => clearTimeout(t)
  }, [deadline])

  return deadline !== null && deadline <= Date.now()
}

export function findLiveMarket(
  expiredMarket: ParsedMarket,
  allMarkets: ParsedMarket[]
): ParsedMarket | undefined {
  if (expiredMarket.class !== 'priceBinary' && expiredMarket.class !== 'priceBucket') return undefined

  const now = Date.now()

  return allMarkets.find(
    (m) =>
      m.class === expiredMarket.class &&
      m.underlying === expiredMarket.underlying &&
      m.period === expiredMarket.period &&
      // for priceBucket questions, follow the same bucket in the next series
      (m.bucketIndex ?? -2) === (expiredMarket.bucketIndex ?? -2) &&
      m.outcomeId !== expiredMarket.outcomeId &&
      (parseExpiry(m.expiry)?.getTime() ?? 0) > now
  )
}
