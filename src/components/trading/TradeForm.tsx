import { useState, useEffect, useCallback } from 'react'
import { useAccount, useWalletClient } from 'wagmi'
import toast from 'react-hot-toast'
import type { ParsedMarket } from '@/lib/hyperliquid/types'
import { useMarketStore } from '@/stores/marketStore'
import { usePortfolioStore } from '@/stores/portfolioStore'
import { useOrderBookStore } from '@/stores/orderbookStore'
import { useAgentStore } from '@/stores/agentStore'
import { orderToWire, buildOrderAction, signL1Action, nextNonce } from '@/lib/hyperliquid/signing'
import { postExchange } from '@/lib/hyperliquid/api'
import { BUILDER_ADDRESS, BUILDER_FEE, DEV_MODE, IS_TESTNET } from '@/config'
import { getDevSigner, devWalletInjected } from '@/lib/devWallet'
import { formatFillCents, formatPriceCents, centsToWirePrice } from '@/lib/marketFormat'

type OrderType = 'buy' | 'sell'

const MIN_ORDER_VALUE = 10 // Hyperliquid minimum per order

function getMultiplierStyle(mult: number): string {
  if (mult <= 1.2) return 'bg-white/5 text-gray-400'
  if (mult < 2) return 'bg-yes/10 text-yes/70'
  if (mult < 3) return 'bg-yes/20 text-yes/80'
  if (mult < 5) return 'bg-yes/30 text-yes'
  return 'bg-yes/40 text-yes font-bold'
}

export function TradeForm({ market }: { market: ParsedMarket }) {
  const [orderType, setOrderType] = useState<OrderType>('buy')
  const [price, setPrice] = useState<string>('')
  const [shares, setShares] = useState<string>('')
  const [submitting, setSubmitting] = useState(false)

  const { address, isConnected } = useAccount()
  const { data: walletClient } = useWalletClient()
  // Granular selectors — re-render only when *these* coins' mids/books update.
  // The full `mids` and `books` objects rev on every WS tick across the
  // universe; subscribing to them caused page-wide re-renders on every update.
  const yesMidRaw = useMarketStore((s) => s.mids[market.yesCoin])
  const noMidRaw = useMarketStore((s) => s.mids[market.noCoin])
  const outcomeQuoteCoin = useMarketStore((s) => s.outcomeQuoteCoin)
  const side = useMarketStore((s) => s.tradeSide)
  const setTradeSide = useMarketStore((s) => s.setTradeSide)
  const getAvailable = usePortfolioStore((s) => s.getAvailable)
  const balances = usePortfolioStore((s) => s.balances)

  // Agent wallet
  const agentKey = useAgentStore((s) => s.agentKey)
  const builderFeeApproved = useAgentStore((s) => s.builderFeeApproved)
  const getAgentSigner = useAgentStore((s) => s.getAgentSigner)
  const enableTrading = useAgentStore((s) => s.enableTrading)
  const approveBuilderFee = useAgentStore((s) => s.approveBuilderFee)
  const enabling = useAgentStore((s) => s.enabling)
  const loadAgent = useAgentStore((s) => s.load)
  const clearAgent = useAgentStore((s) => s.clear)

  // Navigating between markets reuses this component; drop the previous
  // market's price and size so they never carry over to the new one.
  useEffect(() => {
    setPrice('')
    setShares('')
  }, [market.outcomeId])

  // Load agent from localStorage when wallet connects
  useEffect(() => {
    if (address) {
      loadAgent(address)
    } else {
      clearAgent()
    }
  }, [address, loadAgent, clearAgent])

  // Listen for sell-position events from position pills
  const handleSellPosition = useCallback((e: Event) => {
    const { side: posSide, shares: posShares } = (e as CustomEvent).detail
    setTradeSide(posSide)
    setOrderType('sell')
    setShares(String(posShares))
    // Set price from best bid (same logic as clicking the side button in sell mode)
    const coin = posSide === 'yes' ? market.yesCoin : market.noCoin
    const book = useOrderBookStore.getState().books[coin]
    const bestBid = book?.bids?.length ? parseFloat(book.bids[0].px) : 0
    // Sell sweep — floor to a valid sub-cent limit; no bid leaves the price for the user
    setPrice(bestBid > 0 ? formatFillCents(bestBid, 'floor') : '')
  }, [setTradeSide, market.yesCoin, market.noCoin])

  useEffect(() => {
    window.addEventListener('verity:sell-position', handleSellPosition)
    return () => window.removeEventListener('verity:sell-position', handleSellPosition)
  }, [handleSellPosition])

  // Listen for order-book row clicks → fill limit price (and size)
  // ask click = prefill a buy at that price; bid click = prefill a sell.
  const handleSetLimit = useCallback((e: Event) => {
    const { coin, price: clickedPrice, size, bookSide } = (e as CustomEvent).detail as {
      coin: string
      price: string
      size: number
      bookSide: 'ask' | 'bid'
    }
    if (coin === market.yesCoin) setTradeSide('yes')
    else if (coin === market.noCoin) setTradeSide('no')
    else return
    setOrderType(bookSide === 'ask' ? 'buy' : 'sell')
    setPrice(clickedPrice)
    if (size > 0) setShares(String(size))
  }, [setTradeSide, market.yesCoin, market.noCoin])

  useEffect(() => {
    window.addEventListener('verity:set-limit-price', handleSetLimit)
    return () => window.removeEventListener('verity:set-limit-price', handleSetLimit)
  }, [handleSetLimit])

  // Per-coin full-precision books so fill prices come from the real touch.
  // Granular selectors: only re-render when this market's books change.
  const yesBook = useOrderBookStore((s) => s.books[market.yesCoin])
  const noBook = useOrderBookStore((s) => s.books[market.noCoin])

  // Quote balance available to trade (net of amounts on hold in resting bids)
  const quoteAvailable = getAvailable(outcomeQuoteCoin)

  // Mid prices from allMids (reactive via mids subscription)
  const yesMid = yesMidRaw ? parseFloat(yesMidRaw) : 0.5
  const noMid = noMidRaw ? parseFloat(noMidRaw) : 0.5

  // Best fill prices from order book (best ask for buying, best bid for selling)
  const yesBestAsk = yesBook?.asks?.length ? parseFloat(yesBook.asks[0].px) : 0
  const noBestAsk = noBook?.asks?.length ? parseFloat(noBook.asks[0].px) : 0
  const yesBestBid = yesBook?.bids?.length ? parseFloat(yesBook.bids[0].px) : 0
  const noBestBid = noBook?.bids?.length ? parseFloat(noBook.bids[0].px) : 0

  // Button prices: show best immediate fill price, fallback to mid
  const yesFillPrice = orderType === 'buy'
    ? (yesBestAsk > 0 ? yesBestAsk : yesMid)
    : (yesBestBid > 0 ? yesBestBid : yesMid)
  const noFillPrice = orderType === 'buy'
    ? (noBestAsk > 0 ? noBestAsk : noMid)
    : (noBestBid > 0 ? noBestBid : noMid)

  // Side-aware ceil/floor at smart tick — also a valid limit-input value.
  // Decimal cents (e.g. "0.5", "99.99") so sub-cent and near-100 prices work.
  const sweepDir: 'ceil' | 'floor' = orderType === 'buy' ? 'ceil' : 'floor'
  const yesPriceStr = formatFillCents(yesFillPrice, sweepDir)
  const noPriceStr = formatFillCents(noFillPrice, sweepDir)
  const midPriceStr = side === 'yes' ? yesPriceStr : noPriceStr
  // Nothing to sweep on that side (book loaded, no levels) → don't show a
  // placeholder price on the pill. Limit entry still works.
  const yesSideEmpty = !!yesBook && (orderType === 'buy' ? yesBook.asks.length === 0 : yesBook.bids.length === 0)
  const noSideEmpty = !!noBook && (orderType === 'buy' ? noBook.asks.length === 0 : noBook.bids.length === 0)

  // An empty price input sweeps the touch. Without a touch level there is no
  // real price to fall back on (allMids may hold a 0.5 placeholder).
  const hasTouch = side === 'yes'
    ? (orderType === 'buy' ? yesBestAsk : yesBestBid) > 0
    : (orderType === 'buy' ? noBestAsk : noBestBid) > 0
  const effectivePriceStr = price || (hasTouch ? midPriceStr : '')

  // Price in decimal (0-1) — parseFloat so the input accepts decimal cents
  const priceCents = effectivePriceStr ? parseFloat(effectivePriceStr) : 0
  const priceDecimal = priceCents / 100

  // Shares → derived values (outcome tokens have integer sizes)
  const shareCount = shares ? Math.floor(parseFloat(shares)) || 0 : 0
  const total = priceDecimal * shareCount
  const toWin = shareCount // Each share pays $1 if correct
  const multiplier = priceDecimal > 0 ? 1 / priceDecimal : 0

  const assetId = side === 'yes' ? market.yesAssetId : market.noAssetId

  // Position for sell max — `total` includes shares on hold in resting asks
  const posCoin = '+' + (side === 'yes' ? market.yesCoin : market.noCoin).slice(1)
  const posBalance = balances.find((b) => b.coin === posCoin)
  const positionShares = posBalance ? parseFloat(posBalance.total) : 0
  const positionAvailable = posBalance
    ? Math.max(0, parseFloat(posBalance.total) - (parseFloat(posBalance.hold) || 0))
    : 0

  // HL enforces the 10-quote minimum on the order's own limit notional
  // (px × sz). The one exception observed on mainnet: a sell that closes the
  // entire balance is accepted below the minimum.
  const closesWholePosition = orderType === 'sell' && positionShares > 0 && shareCount >= Math.floor(positionShares)
  const minShares = priceDecimal > 0 ? Math.ceil(MIN_ORDER_VALUE / priceDecimal) : 0
  const belowMin =
    shareCount > 0 && priceDecimal > 0 && priceDecimal * shareCount < MIN_ORDER_VALUE && !closesWholePosition

  const hasRealBuilder =
    (BUILDER_ADDRESS as string) !== '0x0000000000000000000000000000000000000000'
  const tradingEnabled = !!agentKey
  const needsBuilderFeeApproval = tradingEnabled && hasRealBuilder && !builderFeeApproved

  function stepPriceDown() {
    const cur = priceCents || 1
    const step = cur > 1 ? 1 : cur > 0.1 ? 0.1 : cur > 0.01 ? 0.01 : 0.001
    setPrice(String(Math.max(0.001, parseFloat((cur - step).toFixed(3)))))
  }
  function stepPriceUp() {
    const cur = priceCents || 0
    const step = cur >= 1 ? 1 : cur >= 0.1 ? 0.1 : cur >= 0.01 ? 0.01 : 0.001
    setPrice(String(Math.min(99.999, parseFloat((cur + step).toFixed(3)))))
  }

  function handleMax() {
    if (orderType === 'buy' && quoteAvailable > 0 && priceDecimal > 0) {
      setShares(String(Math.floor(quoteAvailable / priceDecimal)))
    } else if (orderType === 'sell' && positionAvailable > 0) {
      setShares(String(Math.floor(positionAvailable)))
    }
  }

  async function handleEnableTrading() {
    const signer = walletClient ?? (DEV_MODE && devWalletInjected ? getDevSigner() : null)
    if (!signer || !address) return
    try {
      await enableTrading(signer, address)
      toast.success('Trading enabled!')
    } catch (err) {
      toast.error((err as Error).message.slice(0, 80))
    }
  }

  async function handleApproveBuilderFee() {
    const signer = walletClient ?? (DEV_MODE && devWalletInjected ? getDevSigner() : null)
    if (!signer || !address) return
    try {
      await approveBuilderFee(signer, address)
      toast.success('Builder fee approved!')
    } catch (err) {
      toast.error((err as Error).message.slice(0, 80))
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    // Use agent signer if available (validated against current address), otherwise fall back to dev wallet only if injected
    const agentSigner = getAgentSigner(address)
    const signer = agentSigner ?? (DEV_MODE && devWalletInjected ? getDevSigner() : null)
    if (!isConnected || !address) {
      toast.error('Connect your wallet first')
      return
    }
    if (!signer) {
      toast.error('Enable trading first')
      return
    }
    if (!priceCents || shareCount <= 0) {
      toast.error('Enter price and shares')
      return
    }
    // Decimal-exact cents → wire price, validated against HL price rules
    const wire = centsToWirePrice(effectivePriceStr)
    if ('error' in wire) {
      toast.error(wire.error)
      return
    }
    if (belowMin) {
      toast.error(`Order must be worth at least ${MIN_ORDER_VALUE} ${outcomeQuoteCoin}`)
      return
    }

    if (orderType === 'sell' && shareCount > Math.floor(positionAvailable)) {
      toast.error(`You only have ${Math.floor(positionAvailable)} shares available to sell`)
      return
    }
    if (orderType === 'buy' && total > quoteAvailable + 1e-9) {
      toast.error(`Insufficient ${outcomeQuoteCoin} balance`)
      return
    }

    setSubmitting(true)
    try {
      const isBuy = orderType === 'buy'
      const order = orderToWire(assetId, isBuy, parseFloat(wire.px), shareCount)
      const action = buildOrderAction(
        [order],
        hasRealBuilder ? { b: BUILDER_ADDRESS.toLowerCase(), f: BUILDER_FEE } : undefined,
      )

      const nonce = nextNonce()
      const sig = await signL1Action(signer, action, nonce)

      const result = await postExchange({
        action,
        nonce,
        signature: sig,
        vaultAddress: null,
      })

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const statuses = (result as any)?.response?.data?.statuses
      if (statuses?.length) {
        const s = statuses[0]
        if (s.filled) {
          toast.success(`Filled ${s.filled.totalSz} @ ${formatPriceCents(parseFloat(s.filled.avgPx))}¢`)
        } else if (s.resting) {
          toast.success(`Order resting (oid ${s.resting.oid})`)
        } else {
          toast.success('Order placed!')
        }
      } else {
        toast.success('Order placed!')
      }
      setShares('')
    } catch (err) {
      const msg = (err as Error).message
      if (msg.includes('does not exist')) {
        // Agent invalid — reset to enable trading flow
        toast.error('Trading session expired — please re-enable trading')
        if (address) {
          localStorage.removeItem(`verity:agent:${IS_TESTNET ? 'testnet' : 'mainnet'}:${address.toLowerCase()}`)
        }
        useAgentStore.setState({ agentKey: null, agentAddress: null, builderFeeApproved: false, error: null })
      } else if (msg.includes('Builder fee has not been approved')) {
        // Builder fee not approved — keep agent, just need fee approval
        toast.error('Builder code needs approval')
        useAgentStore.setState({ builderFeeApproved: false })
      } else {
        toast.error(msg.slice(0, 80))
      }
    } finally {
      setSubmitting(false)
    }
  }

  // When tradingEnabled (agent exists), we sign via agent — walletClient not needed
  const canSubmit =
    isConnected && !submitting && shareCount > 0 && !belowMin && tradingEnabled

  return (
    <div className="card p-4">
      {/* Buy/Sell underline tabs */}
      <div className="flex border-b border-white/5 mb-4">
        <button
          type="button"
          onClick={() => { setOrderType('buy'); setPrice('') }}
          className={`flex-1 pb-2 text-sm font-semibold transition-all border-b-2 ${
            orderType === 'buy'
              ? 'text-white border-amber-400'
              : 'text-gray-500 border-transparent hover:text-gray-300'
          }`}
        >
          Buy
        </button>
        <button
          type="button"
          onClick={() => { setOrderType('sell'); setPrice('') }}
          className={`flex-1 pb-2 text-sm font-semibold transition-all border-b-2 ${
            orderType === 'sell'
              ? 'text-white border-amber-400'
              : 'text-gray-500 border-transparent hover:text-gray-300'
          }`}
        >
          Sell
        </button>
      </div>

      {/* Side selector */}
      <div className="grid grid-cols-2 gap-2 mb-4">
        <button
          onClick={() => { setTradeSide('yes'); setPrice(yesPriceStr) }}
          className={`py-2.5 rounded-lg text-sm font-semibold transition-all ${
            side === 'yes'
              ? 'bg-yes/20 text-yes border border-yes/30 shadow-lg shadow-yes/5'
              : 'bg-surface-2 text-gray-400 border border-white/5 hover:text-gray-200'
          }`}
        >
          {market.sideNames[0]} {yesSideEmpty ? '—' : `${yesPriceStr}¢`}
        </button>
        <button
          onClick={() => { setTradeSide('no'); setPrice(noPriceStr) }}
          className={`py-2.5 rounded-lg text-sm font-semibold transition-all ${
            side === 'no'
              ? 'bg-no/20 text-no border border-no/30 shadow-lg shadow-no/5'
              : 'bg-surface-2 text-gray-400 border border-white/5 hover:text-gray-200'
          }`}
        >
          {market.sideNames[1]} {noSideEmpty ? '—' : `${noPriceStr}¢`}
        </button>
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-3">
        {/* Price input — supports decimal cents (e.g. 0.5, 99.99) for sub-cent
            and near-edge HIP-4 markets. +/- step adapts to current magnitude. */}
        <div>
          <label className="text-xs text-gray-500 mb-1 block">Limit Price</label>
          <div className="relative flex items-center">
            <button
              type="button"
              onClick={stepPriceDown}
              className="absolute left-2 w-6 h-6 flex items-center justify-center rounded bg-surface-3 text-gray-400 hover:text-gray-200 text-sm font-bold z-10"
            >
              −
            </button>
            <input
              type="number"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              onKeyDown={(e) => {
                // Route native arrow stepping through the magnitude-aware steppers
                if (e.key === 'ArrowUp') { e.preventDefault(); stepPriceUp() }
                else if (e.key === 'ArrowDown') { e.preventDefault(); stepPriceDown() }
              }}
              placeholder="0"
              className="input w-full text-center px-10"
              min="0.000001"
              max="99.999"
              step="any"
            />
            <span className="absolute right-10 top-1/2 -translate-y-1/2 text-xs text-gray-500">
              ¢
            </span>
            <button
              type="button"
              onClick={stepPriceUp}
              className="absolute right-2 w-6 h-6 flex items-center justify-center rounded bg-surface-3 text-gray-400 hover:text-gray-200 text-sm font-bold z-10"
            >
              +
            </button>
          </div>
        </div>

        {/* Shares input */}
        <div>
          <div className="flex justify-between items-center mb-1">
            <label className="text-xs text-gray-500">Shares</label>
            <div className="flex items-center gap-2">
              {isConnected && (
                <span className="text-xs text-gray-500">
                  {orderType === 'buy'
                    ? `${quoteAvailable.toFixed(2)} ${outcomeQuoteCoin}`
                    : positionShares > 0
                      ? `${positionAvailable.toFixed(0)} shares`
                      : '0 shares'}
                </span>
              )}
              {isConnected && (
                <button
                  type="button"
                  onClick={handleMax}
                  className="text-xs text-amber-400 hover:text-amber-300 font-medium"
                >
                  Max
                </button>
              )}
            </div>
          </div>
          <input
            type="number"
            value={shares}
            onChange={(e) => setShares(e.target.value)}
            placeholder="0"
            className="input w-full text-right"
            min="1"
            step="1"
          />
        </div>

        {/* Summary */}
        {shareCount > 0 && (
          <div className="space-y-2 pt-1">
            <div className="flex justify-between items-center text-sm">
              <span className="text-gray-400">Total</span>
              <span className="text-gray-200 font-semibold">
                {total.toFixed(2)} {outcomeQuoteCoin}
              </span>
            </div>
            {orderType === 'buy' ? (
              <>
                <div className="flex justify-between items-center text-sm">
                  <span className="text-gray-400">To win</span>
                  <span className="text-yes font-semibold">
                    {toWin.toFixed(2)} {outcomeQuoteCoin}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-xs text-gray-400">Potential</span>
                  <span
                    className={`text-xs font-semibold px-2 py-0.5 rounded-full ${getMultiplierStyle(multiplier)}`}
                  >
                    {multiplier.toFixed(1)}x
                  </span>
                </div>
              </>
            ) : (
              <div className="flex justify-between items-center text-sm">
                <span className="text-gray-400">Proceeds</span>
                <span className="text-gray-200 font-semibold">
                  {total.toFixed(2)} {outcomeQuoteCoin}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Enable Trading / Submit button */}
        {isConnected && (!tradingEnabled || needsBuilderFeeApproval) ? (
          <button
            type="button"
            onClick={needsBuilderFeeApproval ? handleApproveBuilderFee : handleEnableTrading}
            disabled={enabling || (!walletClient && !DEV_MODE)}
            className="w-full py-3 rounded-lg text-sm font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed bg-amber-500/15 text-amber-400 hover:bg-amber-500/25"
          >
            {enabling ? 'Signing...' : 'Enable Trading'}
          </button>
        ) : (
          <button
            type="submit"
            disabled={!canSubmit}
            className="w-full py-3 rounded-lg text-sm font-bold transition-all disabled:opacity-40 disabled:cursor-not-allowed bg-amber-500 hover:bg-amber-400 text-black"
          >
            {!isConnected
              ? 'Connect Wallet'
              : submitting
                ? 'Confirming...'
                : belowMin
                  ? `Min ${minShares} shares`
                  : `${orderType === 'buy' ? 'Buy' : 'Sell'} ${side === 'yes' ? market.sideNames[0] : market.sideNames[1]}`}
          </button>
        )}
      </form>
    </div>
  )
}
