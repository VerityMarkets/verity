import { API_URL } from '@/config'
import type {
  OutcomeMeta,
  OutcomeTemplate,
  SettledOutcome,
  SpotMeta,
  Candle,
  SpotClearinghouseState,
  OpenOrder,
  Fill,
  Trade,
  ClearinghouseState,
  AbstractionMode,
} from './types'

async function postInfo<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${API_URL}/info`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`API error: ${res.status}`)
  return res.json() as Promise<T>
}

export async function postExchange(body: Record<string, unknown>): Promise<unknown> {
  const res = await fetch(`${API_URL}/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Exchange error: ${res.status} - ${text}`)
  }
  const data = await res.json()

  // Hyperliquid returns { status: "ok" | "err", response: ... }
  if (data.status === 'err') {
    throw new Error(data.response || 'Unknown exchange error')
  }

  // Order and cancel responses report per-item errors inside an "ok" envelope
  const statuses = data.response?.data?.statuses
  if (Array.isArray(statuses)) {
    for (const s of statuses) {
      if (s && typeof s === 'object' && s.error) {
        throw new Error(s.error)
      }
    }
  }

  return data
}

export function fetchOutcomeMeta(): Promise<OutcomeMeta> {
  return postInfo<OutcomeMeta>({ type: 'outcomeMeta' })
}

export function fetchSpotMeta(): Promise<SpotMeta> {
  return postInfo<SpotMeta>({ type: 'spotMeta' })
}

/**
 * Catalogue of permissionless outcome templates (name/description format
 * strings + keyword lists). Mainnet has no deployers today and the endpoint may
 * be absent there, so failures resolve to `[]` — every consumer degrades to the
 * raw template id.
 */
export async function fetchOutcomeTemplates(): Promise<OutcomeTemplate[]> {
  try {
    const list = await postInfo<OutcomeTemplate[]>({ type: 'outcomeTemplates' })
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

export function fetchCandles(
  coin: string,
  interval: string,
  startTime: number,
  endTime: number
): Promise<Candle[]> {
  return postInfo<Candle[]>({
    type: 'candleSnapshot',
    req: { coin, interval, startTime, endTime },
  })
}

export function fetchSpotState(user: string): Promise<SpotClearinghouseState> {
  return postInfo<SpotClearinghouseState>({
    type: 'spotClearinghouseState',
    user,
  })
}

export function fetchOpenOrders(user: string): Promise<OpenOrder[]> {
  return postInfo<OpenOrder[]>({ type: 'frontendOpenOrders', user })
}

export function fetchExtraAgents(
  user: string
): Promise<{ name: string; address: string; validUntil: number }[]> {
  return postInfo<{ name: string; address: string; validUntil: number }[]>({
    type: 'extraAgents',
    user,
  })
}

export function fetchMaxBuilderFee(
  user: string,
  builder: string
): Promise<number> {
  return postInfo<number>({ type: 'maxBuilderFee', user, builder })
}

export function fetchUserFillsByTime(
  user: string,
  startTime: number,
  endTime?: number
): Promise<Fill[]> {
  const req: Record<string, unknown> = {
    type: 'userFillsByTime',
    user,
    startTime,
    aggregateByTime: true,
  }
  if (endTime !== undefined) req.endTime = endTime
  return postInfo<Fill[]>(req)
}

/** Returns `null` for outcomes that have not settled yet (verified live). */
export function fetchSettledOutcome(outcome: number): Promise<SettledOutcome | null> {
  return postInfo<SettledOutcome | null>({ type: 'settledOutcome', outcome })
}

export function fetchRecentTrades(coin: string): Promise<Trade[]> {
  return postInfo<Trade[]>({ type: 'recentTrades', coin })
}

/** Perps clearinghouse state — bridge deposits land here, withdraw3 debits here. */
export function fetchClearinghouseState(user: string): Promise<ClearinghouseState> {
  return postInfo<ClearinghouseState>({ type: 'clearinghouseState', user })
}

/** Account abstraction mode. In 'unifiedAccount' / 'portfolioMargin' spot and
 *  perps USDC are one balance; otherwise they are separate and need
 *  usdClassTransfer to move between them. */
export function fetchUserAbstraction(user: string): Promise<AbstractionMode> {
  return postInfo<AbstractionMode>({ type: 'userAbstraction', user })
}
