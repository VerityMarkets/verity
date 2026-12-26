import { useEffect, useRef, type RefObject } from 'react'
import { useOrderBookStore } from '@/stores/orderbookStore'
import type { Series } from '@/lib/series'

/** Book streams kept open at once. HL caps a client at 1000 subscriptions. */
const MAX_STREAMS = 200

/** Cards this far outside the viewport already count as near it. */
const NEAR_MARGIN = '800px 0px'

/**
 * Streams the Yes-side books of the cards near the viewport.
 *
 * `containerRef` must hold one element per series, tagged `data-series={key}`.
 * Cards that scroll away keep their stream until MAX_STREAMS is reached, then
 * the least recently seen ones are paused. A paused book keeps its last
 * snapshot, because clearing it would resize the card and shift the page.
 */
export function useLiveBooks(containerRef: RefObject<HTMLElement | null>, series: Series[]) {
  /** Open streams, least recently seen first. */
  const streaming = useRef(new Set<string>())

  /** Every coin with a snapshot to release, streaming or paused. */
  const held = useRef(new Set<string>())

  const signature = series
    .map((s) => `${s.key}=${s.rows.map((r) => r.market.yesCoin).join(',')}`)
    .join('|')

  useEffect(() => {
    const { subscribeBook, pauseBook, unsubscribeBook } = useOrderBookStore.getState()
    const coinsByKey = new Map(series.map((s) => [s.key, s.rows.map((r) => r.market.yesCoin)]))

    // HL closes the socket on a settled coin, so unlisted coins go at once.
    const listed = new Set([...coinsByKey.values()].flat())
    for (const coin of held.current) {
      if (listed.has(coin)) continue
      unsubscribeBook(coin)
      held.current.delete(coin)
      streaming.current.delete(coin)
    }

    const container = containerRef.current
    if (!container) return

    const near = new Set<string>()

    const sync = () => {
      const nearCoins = new Set([...near].flatMap((key) => coinsByKey.get(key) ?? []))

      for (const coin of nearCoins) {
        subscribeBook(coin)
        held.current.add(coin)
        streaming.current.delete(coin)
        streaming.current.add(coin)
      }

      for (const coin of streaming.current) {
        if (streaming.current.size <= MAX_STREAMS) break
        if (nearCoins.has(coin)) continue
        pauseBook(coin)
        streaming.current.delete(coin)
      }
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const key = (entry.target as HTMLElement).dataset.series
          if (!key) continue
          if (entry.isIntersecting) near.add(key)
          else near.delete(key)
        }
        sync()
      },
      { rootMargin: NEAR_MARGIN },
    )
    for (const card of container.querySelectorAll('[data-series]')) observer.observe(card)

    return () => observer.disconnect()
  }, [signature])

  useEffect(
    () => () => {
      const { unsubscribeBook } = useOrderBookStore.getState()
      for (const coin of held.current) unsubscribeBook(coin)
      held.current.clear()
      streaming.current.clear()
    },
    [],
  )
}
