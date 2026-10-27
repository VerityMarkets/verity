import { useState, useMemo } from 'react'
import { useMainnetMid } from '@/hooks/useMainnetMid'
import { useMarketStore } from '@/stores/marketStore'
import { usePortfolioStore } from '@/stores/portfolioStore'
import { ProbabilityChart } from './charts/ProbabilityChart'
import { UnderlyingTickerChart } from './charts/UnderlyingTickerChart'
import { UnderlyingCandleChart } from './charts/UnderlyingCandleChart'
import { ChartTypeSelector } from './charts/ChartTypeSelector'
import { ChartHeader } from './charts/ChartHeader'
import { ChartCountdown } from './charts/ChartCountdown'
import { parsePeriodMinutes, useIsPast } from './charts/chartUtils'
import { formatPriceCents } from '@/lib/marketFormat'
import { useMarketMid, useQuoteState } from '@/hooks/useMarketMid'
import { VerityWordmark } from '@/components/VerityWordmark'
import type { ChartType } from './charts/ChartTypeSelector'
import type { ParsedMarket } from '@/lib/hyperliquid/types'

interface ChartContainerProps {
  market: ParsedMarket
  settled?: boolean
  settlementPrice?: number
  settlementResult?: 'yes' | 'no' | null
}

const fmtUsd = (n: number) => '$' + n.toLocaleString(undefined, { maximumFractionDigits: 2 })
/** "$75,882 – $78,979" style label for priceBucket outcomes; undefined otherwise. */
function bucketRangeLabel(m: ParsedMarket): string | undefined {
  if (m.class !== 'priceBucket' || !m.priceThresholds?.length || m.bucketIndex == null) return undefined
  const t = m.priceThresholds
  const i = m.bucketIndex
  if (i < 0) return 'none of the above'
  if (i === 0) return `below ${fmtUsd(t[0])}`
  if (i >= t.length) return `above ${fmtUsd(t[t.length - 1])}`
  return `${fmtUsd(t[i - 1])} – ${fmtUsd(t[i])}`
}

export function ChartContainer({ market, settled, settlementPrice, settlementResult }: ChartContainerProps) {
  const mid = useMainnetMid(market.underlying)
  const tradeSide = useMarketStore((s) => s.tradeSide)
  const allFills = usePortfolioStore((s) => s.fills)

  // Filter fills to this market's coins
  const marketFills = useMemo(() => {
    if (!allFills || allFills.length === 0) return []
    return allFills.filter((f) => f.coin === market.yesCoin || f.coin === market.noCoin)
  }, [allFills, market.yesCoin, market.noCoin])

  const isBinary = market.class === 'priceBinary'
  const periodMinutes = parsePeriodMinutes(market.period)
  const isShortBinary = isBinary && periodMinutes > 0 && periodMinutes <= 15

  const showProbability = !settled

  // Default: ticker for short binary, candles for settled binary, probability otherwise
  const defaultChart: ChartType = settled
    ? (isShortBinary ? 'ticker' : isBinary ? 'candles' : 'ticker')
    : (isShortBinary ? 'ticker' : 'probability')
  const [chartType, setChartType] = useState<ChartType>(defaultChart)

  const isExpired = useIsPast(market.expiry, settled) || !!settled

  const currentPrice = mid ? parseFloat(mid) : 0

  // Reset chart type if it becomes unavailable
  const effectiveType = useMemo(() => {
    if (chartType === 'probability' && !showProbability) {
      return isShortBinary ? 'ticker' : isBinary ? 'candles' : 'ticker'
    }
    if (chartType === 'ticker' && !isShortBinary) return showProbability ? 'probability' : 'candles'
    if (chartType === 'candles' && !isBinary) return showProbability ? 'probability' : 'ticker'
    return chartType
  }, [chartType, isShortBinary, isBinary, showProbability])

  const showUnderlying = effectiveType === 'ticker' || effectiveType === 'candles'

  return (
    <div className="card p-4">
      {/* Header row */}
      {showUnderlying ? (
        <div className="flex items-start justify-between mb-3">
          <ChartHeader
            underlying={market.underlying}
            targetPrice={market.targetPrice}
            targetLabel={bucketRangeLabel(market)}
            currentPrice={currentPrice}
            settlementPrice={settlementPrice}
          />
          <div className="mt-1 mr-1">
            <ChartCountdown
              expiry={market.expiry}
              market={market}
              isExpired={isExpired}
            />
          </div>
        </div>
      ) : (
        <ProbabilityHeader
          market={market}
          tradeSide={tradeSide}
          isExpired={isExpired}
        />
      )}

      {/* Chart area */}
      {effectiveType === 'probability' && !settled && (
        <ProbabilityChart coin={market.yesCoin} />
      )}
      {effectiveType === 'ticker' && (
        <UnderlyingTickerChart
          underlying={market.underlying}
          targetPrice={market.targetPrice}
          yesCoin={market.yesCoin}
          noCoin={market.noCoin}
          fills={marketFills}
        />
      )}
      {effectiveType === 'candles' && (
        <UnderlyingCandleChart
          underlying={market.underlying}
          targetPrice={market.targetPrice}
          periodMinutes={periodMinutes}
          settlementPrice={settlementPrice}
          settlementResult={settlementResult}
          expiry={settled ? market.expiry : undefined}
        />
      )}

      {/* Chart type selector */}
      <ChartTypeSelector
        activeType={effectiveType}
        onSelect={setChartType}
        showProbability={showProbability}
        showTicker={isShortBinary}
        showCandles={isBinary}
      />
    </div>
  )
}

// ─── Probability chart header ──────────────────────────────────────────────────

function ProbabilityHeader({
  market,
  tradeSide,
  isExpired,
}: {
  market: ParsedMarket
  tradeSide: 'yes' | 'no'
  isExpired: boolean
}) {
  const coin = tradeSide === 'yes' ? market.yesCoin : market.noCoin
  const midVal = useMarketMid(coin)
  const quote = useQuoteState(coin)
  const pct = quote.loaded && !quote.quoted ? '—' : formatPriceCents(midVal)
  const isUp = tradeSide === 'yes'
  // Price ladders read Up/Down; every other market names its own sides.
  const direction = market.kind === 'price' ? (isUp ? 'UP' : 'DOWN') : (market.sideNames[isUp ? 0 : 1] ?? '').toUpperCase()
  const dirColor = isUp ? 'text-yes' : 'text-no'

  return (
    <div className="flex items-center justify-between mb-3">
      <div>
        <div className={`text-[10px] font-semibold uppercase tracking-wide ${dirColor}`}>
          {direction}
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-xl font-bold text-gray-100">{pct}% chance</span>
        </div>
      </div>
      <div className="flex items-center gap-3">
        {isExpired && (
          <ChartCountdown
            expiry={market.expiry}
            market={market}
            isExpired={isExpired}
          />
        )}
        {!isExpired && <VerityWordmark className="h-6 text-gray-600 mr-8" mono />}
      </div>
    </div>
  )
}
