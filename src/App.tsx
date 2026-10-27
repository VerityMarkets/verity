import { useEffect, useRef } from 'react'
import { Routes, Route } from 'react-router-dom'
import { WagmiProvider, http, useConnect, useAccount } from 'wagmi'
import { injected } from 'wagmi/connectors'
import { arbitrum, arbitrumSepolia } from 'wagmi/chains'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RainbowKitProvider,
  darkTheme,
  getDefaultConfig,
} from '@rainbow-me/rainbowkit'
import '@rainbow-me/rainbowkit/styles.css'
import { Toaster } from 'react-hot-toast'

import { IS_TESTNET, DEV_MODE } from './config'
import { devWalletInjected } from './lib/devWallet'
import { usePortfolioStore } from './stores/portfolioStore'
import { useMarketStore } from './stores/marketStore'
import { useAgentStore } from './stores/agentStore'
import { AppShell } from './components/layout/AppShell'
import { HomePage } from './pages/HomePage'
import { MarketPage } from './pages/MarketPage'
import { PortfolioPage } from './pages/PortfolioPage'
import { AboutPage } from './pages/AboutPage'

const config = getDefaultConfig({
  appName: 'Verity',
  // Reown (WalletConnect) Cloud id. Without a real one, injected wallets still
  // work but QR / mobile wallet connections fail.
  projectId: import.meta.env.VITE_WALLETCONNECT_PROJECT_ID || 'verity-prediction-markets',
  chains: IS_TESTNET ? [arbitrumSepolia] : [arbitrum],
  transports: IS_TESTNET
    ? { [arbitrumSepolia.id]: http() }
    : { [arbitrum.id]: http() },
})

const queryClient = new QueryClient()

/**
 * In dev mode, auto-connect the injected dev wallet once on mount.
 * Only fires when the dev wallet was actually injected (no real extension present).
 */
function DevAutoConnect() {
  const { connect } = useConnect()
  const { isConnected } = useAccount()
  const tried = useRef(false)

  useEffect(() => {
    if (!DEV_MODE || !devWalletInjected || isConnected || tried.current) return
    tried.current = true
    connect({ connector: injected({ target: 'metaMask' }) })
  }, [connect, isConnected])

  return null
}

/** Load agent wallet + validate builder fee once when wallet connects. */
function AgentSync() {
  const { address } = useAccount()
  const loadAgent = useAgentStore((s) => s.load)
  const clearAgent = useAgentStore((s) => s.clear)

  useEffect(() => {
    if (address) {
      loadAgent(address)
      useAgentStore.getState().revalidate()
    } else {
      clearAgent()
    }
  }, [address, loadAgent, clearAgent])

  return null
}

/** Subscribe to portfolio updates once when wallet connects. */
function PortfolioSync() {
  const { address } = useAccount()
  const subscribePortfolio = usePortfolioStore((s) => s.subscribePortfolio)
  const unsubscribePortfolio = usePortfolioStore((s) => s.unsubscribePortfolio)
  const spotMeta = useMarketStore((s) => s.spotMeta)

  useEffect(() => {
    if (!address || !spotMeta) return
    subscribePortfolio(address)
    return () => {
      unsubscribePortfolio()
    }
  }, [address, spotMeta !== null])

  return null
}

export default function App() {
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider
          theme={darkTheme({
            accentColor: '#f59e0b',
            accentColorForeground: '#0a0a0b',
            borderRadius: 'medium',
            fontStack: 'system',
          })}
        >
          {DEV_MODE && <DevAutoConnect />}
          <AgentSync />
          <PortfolioSync />
          <AppShell>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/market/:id" element={<MarketPage />} />
              <Route path="/portfolio" element={<PortfolioPage />} />
              <Route path="/about" element={<AboutPage />} />
            </Routes>
          </AppShell>
          <Toaster
            position="bottom-right"
            toastOptions={{
              style: {
                background: '#1a1a1e',
                color: '#f3f4f6',
                border: '1px solid rgba(255,255,255,0.06)',
              },
            }}
          />
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  )
}
