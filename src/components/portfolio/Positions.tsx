import { Link } from 'react-router-dom'
import { usePortfolioStore } from '@/stores/portfolioStore'
import { useMarketStore } from '@/stores/marketStore'
import { parseToken } from '@/lib/hyperliquid/encoding'
import { useOutcomeResolver, markPrice } from './useOutcomeResolver'
import { formatMarketName, formatPriceCents } from '@/lib/marketFormat'

export function Positions({ search = '' }: { search?: string }) {
  const balances = usePortfolioStore((s) => s.balances)
  const mids = useMarketStore((s) => s.mids)

  const resolve = useOutcomeResolver(
    balances.flatMap((b) => {
      const p = parseToken(b.coin)
      return p ? [p.outcomeId] : []
    }),
  )

  const positions = balances
    .filter((b) => parseFloat(b.total) > 0)
    .map((b) => {
      const parsed = parseToken(b.coin)
      if (!parsed) return null

      // Live, question-bucket and settled outcomes all resolve here. Until the
      // settled lookup lands the row shows a placeholder instead of vanishing.
      const resolved = resolve(parsed.outcomeId)
      const market = resolved?.market ?? null

      const sideName = market
        ? (market.sideNames[parsed.side] ?? `Side ${parsed.side}`)
        : parsed.side === 0 ? 'Yes' : 'No'
      const coin = parsed.side === 0 ? market?.yesCoin : market?.noCoin
      const settled = resolved?.settleFraction !== undefined
      const currentPrice = markPrice(parsed.side, coin ? mids[coin] : mids['#' + b.coin.slice(1)], resolved?.settleFraction)
      const total = parseFloat(b.total)
      const entryRaw = parseFloat(b.entryNtl) / total
      const entryPrice = Number.isFinite(entryRaw) ? entryRaw : null
      const pnl = currentPrice !== null && entryPrice !== null ? (currentPrice - entryPrice) * total : null

      return {
        ...b,
        outcomeId: parsed.outcomeId,
        market,
        sideName,
        side: parsed.side,
        settled,
        currentPrice,
        entryPrice,
        pnl,
      }
    })
    .filter(Boolean)
    .filter((pos) => {
      if (!search || !pos) return true
      const q = search.toLowerCase()
      if (!pos.market) return false
      const displayName = formatMarketName(pos.market)
      return (
        displayName.toLowerCase().includes(q) ||
        pos.market.underlying.toLowerCase().includes(q)
      )
    })

  if (positions.length === 0) {
    return (
      <div className="card p-6 text-center">
        <p className="text-gray-400 text-sm">No positions yet</p>
        <p className="text-gray-500 text-xs mt-1">
          Buy outcome shares to see your positions here
        </p>
      </div>
    )
  }

  return (
    <div className="card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="text-[10px] text-gray-500 uppercase font-mono border-b border-white/5">
              <th className="text-left px-4 py-3">Market</th>
              <th className="text-left px-4 py-3">Side</th>
              <th className="text-right px-4 py-3">Shares</th>
              <th className="text-right px-4 py-3">Entry</th>
              <th className="text-right px-4 py-3">Current</th>
              <th className="text-right px-4 py-3">P&L</th>
            </tr>
          </thead>
          <tbody>
            {positions.map((pos) => {
              if (!pos) return null
              return (
                <tr
                  key={pos.coin}
                  className="border-b border-white/3 hover:bg-surface-2/50 transition-colors"
                >
                  <td className="px-4 py-3">
                    <Link
                      to={`/market/${pos.outcomeId}`}
                      className="text-sm text-gray-200 hover:text-amber-400 transition-colors"
                    >
                      <span className="text-xs text-gray-500 font-mono mr-1.5">#{pos.outcomeId}</span>
                      {pos.market ? formatMarketName(pos.market) : `Outcome ${pos.outcomeId}`}
                      {pos.settled && <span className="ml-1.5 text-[10px] text-gray-500 uppercase font-mono">Settled</span>}
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`text-xs font-semibold px-2 py-0.5 rounded ${
                        pos.side === 0
                          ? 'bg-yes/10 text-yes'
                          : 'bg-no/10 text-no'
                      }`}
                    >
                      {pos.sideName}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right text-sm text-gray-200 font-mono">
                    {parseFloat(pos.total).toFixed(0)}
                  </td>
                  <td className="px-4 py-3 text-right text-sm text-gray-400 font-mono">
                    {pos.entryPrice !== null ? `${formatPriceCents(pos.entryPrice)}¢` : '—'}
                  </td>
                  <td className="px-4 py-3 text-right text-sm text-gray-200 font-mono">
                    {pos.currentPrice !== null ? `${formatPriceCents(pos.currentPrice)}¢` : '—'}
                  </td>
                  <td
                    className={`px-4 py-3 text-right text-sm font-mono font-medium ${
                      pos.pnl === null ? 'text-gray-500' : pos.pnl >= 0 ? 'text-yes' : 'text-no'
                    }`}
                  >
                    {pos.pnl === null ? '—' : `${pos.pnl >= 0 ? '+' : '-'}$${Math.abs(pos.pnl).toFixed(2)}`}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
