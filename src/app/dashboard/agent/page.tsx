"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import AI_Input_Search from "@/app/components/agent/ai-input-search"
import { cn } from "@/app/lib/utils"
import { useSelectedToken } from "@/app/components/dashboard/selected-token"
import { useBybitTicker } from "@/app/hooks/use-bybit-ticker"
import { TradingViewChart } from "@/app/components/dashboard/tradingview-chart"
import { PROVIDER_IDS, PROVIDERS, type ProviderId } from "@/app/lib/providers"
import { marked } from "marked"
import { Brain, ChevronDown, KeyRound, Send, Sparkles } from "lucide-react"
import { useWriteContract, usePublicClient } from "wagmi"
import { useAppKitAccount } from "@reown/appkit/react"
import tokenAbi from "@/app/contract/abi.json"
import swapAbi from "@/app/contract/swap-abi.json"
import propabi2 from "@/app/contract/abi2.json"
import bridgeAbi from "@/app/contract/bridge-abi.json"
import sepoliaBridgeAbi from "@/app/contract/sepolia-bridge-abi.json"
import { ethers } from "ethers"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/app/components/ui/dialog"
import { Button } from "@/app/components/ui/button"
import { ScratchCard } from "@/app/components/rewards/scratch-card"

type ChatMessage = {
  id: string
  role: "user" | "assistant"
  content: string
  thinking?: string
  chartSymbol?: string
  streaming?: boolean
}

function Markdown({ text }: { text: string }) {
  const html = useMemo(() => marked.parse(text || "") as string, [text])
  return (
    <div
      className="text-sm leading-relaxed prose prose-invert prose-p:my-2 prose-headings:my-2 prose-pre:bg-black/40 prose-pre:border prose-pre:border-white/10 prose-a:text-pink-400 max-w-none"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

function ThinkingBlock({ text, streaming }: { text: string; streaming?: boolean }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (streaming) setOpen(true)
  }, [streaming])
  if (!text) return null
  return (
    <div className="mb-2 rounded-lg border border-amber-400/20 bg-amber-400/5 overflow-hidden">
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-2 px-3 py-1.5 text-[11px] font-medium text-amber-300/90 hover:bg-amber-400/5"
      >
        <Brain className={cn("w-3.5 h-3.5", streaming && "animate-pulse")} />
        <span>{streaming ? "Thinking…" : "Thought process"}</span>
        <ChevronDown className={cn("w-3.5 h-3.5 ml-auto transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="px-3 pb-2.5 text-[12px] text-amber-100/70 whitespace-pre-wrap leading-relaxed max-h-56 overflow-y-auto border-t border-amber-400/10 pt-2">
          {text}
        </div>
      )}
    </div>
  )
}

export default function AgentPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      content: "Hi! I’m your Agent. Ask me anything about Bazigr.",
    },
  ])
  const [loading, setLoading] = useState(false)
  const [input, setInput] = useState("")
  const listRef = useRef<HTMLDivElement>(null)

  // ---- LLM provider / model selection ----
  const [provider, setProvider] = useState<ProviderId>("groq")
  const [model, setModel] = useState<string>("")
  const [models, setModels] = useState<string[]>(PROVIDERS.groq.fallbackModels)
  const [apiKey, setApiKey] = useState<string>("")
  const [showSettings, setShowSettings] = useState(false)
  const [keyInfo, setKeyInfo] = useState<{
    hasKey: boolean
    keyValid: boolean | null
    keySource: string
    checking: boolean
  }>({ hasKey: false, keyValid: null, keySource: "none", checking: true })

  // hydrate saved provider/model/key
  useEffect(() => {
    try {
      const p = localStorage.getItem("bazigr:provider") as ProviderId | null
      const m = localStorage.getItem("bazigr:model")
      const k = localStorage.getItem("bazigr:apiKey")
      if (p && PROVIDERS[p]) setProvider(p)
      if (m) setModel(m)
      if (k) setApiKey(k)
    } catch {}
  }, [])

  // load + validate models when provider (or key) changes (debounced for typing)
  useEffect(() => {
    let alive = true
    setKeyInfo((k) => ({ ...k, checking: true }))
    const t = setTimeout(() => {
      const key = apiKey ? `&key=${encodeURIComponent(apiKey)}` : ""
      fetch(`/api/models?provider=${provider}${key}`)
        .then((r) => r.json())
        .then((j) => {
          if (!alive) return
          if (j?.models?.length) {
            setModels(j.models)
            setModel((cur) => {
              if (cur && j.models.includes(cur)) return cur
              const preferred = PROVIDERS[provider].fallbackModels.find((m: string) =>
                j.models.includes(m),
              )
              return preferred ?? j.models[0]
            })
          }
          setKeyInfo({
            hasKey: !!j?.hasKey,
            keyValid: j?.keyValid ?? null,
            keySource: j?.keySource ?? "none",
            checking: false,
          })
        })
        .catch(() => alive && setKeyInfo((k) => ({ ...k, checking: false })))
    }, 350)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [provider, apiKey])

  // persist selections
  useEffect(() => {
    try {
      localStorage.setItem("bazigr:provider", provider)
      if (model) localStorage.setItem("bazigr:model", model)
      localStorage.setItem("bazigr:apiKey", apiKey)
    } catch {}
  }, [provider, model, apiKey])

  // auto-scroll to newest message
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" })
  }, [messages])

  const [openCongrats, setOpenCongrats] = useState(false)
  const [reward, setReward] = useState<number>(() => Math.floor(Math.random() * 10) + 1)
  const [canClaim, setCanClaim] = useState(false)

  const { address, isConnected } = useAppKitAccount()
  const { writeContractAsync } = useWriteContract()
  const publicClient = usePublicClient()

  // Live market awareness — agent knows the token the user is viewing on the dashboard
  const { symbol: marketSymbol } = useSelectedToken()
  const { ticker: marketTicker } = useBybitTicker(marketSymbol)
  const marketBase = marketSymbol.replace(/USDT$/, "")
  const marketContext =
    marketTicker && marketTicker.lastPrice != null
      ? {
          symbol: marketSymbol,
          base: marketBase,
          price: marketTicker.lastPrice,
          changePct24h:
            marketTicker.price24hPcnt != null ? marketTicker.price24hPcnt * 100 : null,
          high24h: marketTicker.highPrice24h,
          low24h: marketTicker.lowPrice24h,
          volume24h: marketTicker.volume24h,
          turnover24h: marketTicker.turnover24h,
          source: "Bybit live",
        }
      : null

  const TOKEN_ADDRESS = useMemo(() => (
    "0x0e4D19ac0ed1CAa536A90C9bb06B6167F1341AFF" as `0x${string}`
  ), [])
  const SWAP_ADDRESS = useMemo(() => (
    "0x674DEB50b0402bca07c97c1DD34eeD4f9648eE79" as `0x${string}`
  ), [])
  // Bridge constants (same as manual bridge)
  const MANTLE_BRIDGE_ADDRESS = useMemo(() => (
    "0x118b30B86500239442744A73F1384D97F8C9B63C" as `0x${string}`
  ), [])
  const SEPOLIA_BRIDGE_ADDRESS = useMemo(() => (
    "0xE8aDCF38C12cB70CcEAcE6cb7fbB1e6e5305550B" as `0x${string}`
  ), [])
  const U2U_BRIDGE_ADDRESS = useMemo(() => (
    "0xEA41526ac190C2521e046D98159eCCcC7a05F218" as `0x${string}`
  ), [])
  const MANTLE_TOKEN_ADDRESS = useMemo(() => (
    "0x0e4D19ac0ed1CAa536A90C9bb06B6167F1341AFF" as `0x${string}`
  ), [])
  const SEPOLIA_TOKEN_ADDRESS = useMemo(() => (
    "0xDf2eEe4b129EA759500c7aDbc748b09cE8487e9c" as `0x${string}`
  ), [])
  const U2U_TOKEN_ADDRESS = useMemo(() => (
    "0xC345f186C6337b8df46B19c8ED026e9d64ab9F80" as `0x${string}`
  ), [])

  async function writeWithFallback(params: {
    abi: any
    address: `0x${string}`
    functionName: string
    args?: any[]
    value?: bigint
  }): Promise<`0x${string}`> {
    try {
      const hash = await writeContractAsync({
        abi: params.abi,
        functionName: params.functionName as any,
        address: params.address,
        args: (params.args || []) as any,
        value: params.value,
      })
      return hash as `0x${string}`
    } catch (e: any) {
      // Fallback for any write error: call via ethers directly to avoid viem circuit breaker/coalesce issues
      const eth = (globalThis as any).ethereum
      if (!eth) throw e
      const provider = new ethers.BrowserProvider(eth)
      const signer = await provider.getSigner()
      const contract = new ethers.Contract(params.address, params.abi as any, signer)
      const method = (contract as any)[params.functionName]
      const tx = params.value !== undefined
        ? await method(...(params.args || []), { value: params.value })
        : await method(...(params.args || []))
      await tx.wait()
      return tx.hash as `0x${string}`
    }
  }

  function parseAmountToWei(amt: string): bigint {
    const cleaned = (amt || "0").trim()
    const parts = cleaned.split(".")
    const whole = BigInt(parts[0] || "0")
    const frac = (parts[1] || "").replace(/[^0-9]/g, "").padEnd(18, "0").slice(0, 18)
    return whole * 10n ** 18n + BigInt(frac || "0")
  }

  // Helper function to switch networks
  async function switchToNetwork(targetNetwork: string) {
    const eth = (globalThis as any).ethereum
    if (!eth) {
      throw new Error("Wallet provider not found")
    }

    let chainId: string
    let chainName: string
    let nativeCurrency: { name: string; symbol: string; decimals: number }
    let rpcUrls: string[]
    let blockExplorerUrls: string[]

    if (targetNetwork === "u2u") {
      chainId = "0x27" // U2U Mainnet chainId 39
      chainName = "U2U Solaris Mainnet"
      nativeCurrency = { name: "U2U", symbol: "U2U", decimals: 18 }
      rpcUrls = ["https://rpc-mainnet.u2u.xyz"]
      blockExplorerUrls = ["https://u2uscan.xyz/"]
    } else if (targetNetwork === "mantle") {
      chainId = "0x138B" // Mantle Sepolia chainId 5003
      chainName = "Mantle Sepolia Testnet"
      nativeCurrency = { name: "MNT", symbol: "MNT", decimals: 18 }
      rpcUrls = ["https://rpc.sepolia.mantle.xyz"]
      blockExplorerUrls = ["https://sepolia.mantlescan.xyz/"]
    } else if (targetNetwork === "sepolia") {
      chainId = "0xAA36A7" // Sepolia chainId 11155111
      chainName = "Sepolia"
      nativeCurrency = { name: "SepoliaETH", symbol: "ETH", decimals: 18 }
      rpcUrls = ["https://ethereum-sepolia.publicnode.com"]
      blockExplorerUrls = ["https://sepolia.etherscan.io"]
    } else {
      throw new Error("Unsupported network")
    }

    try {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] })
    } catch (switchErr: any) {
      if (switchErr?.code === 4902) {
        await eth.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId,
              chainName,
              nativeCurrency,
              rpcUrls,
              blockExplorerUrls,
            },
          ],
        })
      } else {
        throw switchErr
      }
    }
  }

  async function handleClaim(currentReward: number) {
    try {
      const eth = (globalThis as any).ethereum
      if (!eth) throw new Error("Wallet not found")
      const targetChainIdHex = "0x138B" // Mantle Sepolia chainId 5003
      try {
        await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: targetChainIdHex }] })
      } catch (switchErr: any) {
        if (switchErr?.code === 4902) {
          await eth.request({
            method: "wallet_addEthereumChain",
            params: [
              {
                chainId: targetChainIdHex, // Mantle Sepolia chainId 5003
                chainName: "Mantle Sepolia Testnet",
                nativeCurrency: { name: "MNT", symbol: "MNT", decimals: 18 },
                rpcUrls: ["https://rpc.sepolia.mantle.xyz"],
                blockExplorerUrls: ["https://sepolia.mantlescan.xyz/"],
              },
            ],
          })
        } else {
          throw switchErr
        }
      }
      const provider = new ethers.BrowserProvider(eth)
      const signer = await provider.getSigner()
      const contract = new ethers.Contract(TOKEN_ADDRESS, tokenAbi as any, signer)
      const to = (address as `0x${string}`) || (await signer.getAddress())
      const tx = await contract.mint(to, String(currentReward))
      await tx.wait()
      setOpenCongrats(false)
      setCanClaim(false)
    } catch (err) {
      // keep modal open on failure
    }
  }

  function parseIntent(input: string):
    | { kind: "swap"; from: "MNT" | "BAZ"; toToken: "MNT" | "BAZ"; amount?: string }
    | { kind: "send"; token?: "BAZ" | "MNT"; to?: `0x${string}`; amount?: string }
    | { kind: "bridge"; amount?: string; fromNet?: "u2u" | "mantle" | "sepolia"; toNet?: "u2u" | "mantle" | "sepolia" }
    | { kind: "unknown" } {
    const text = input.toLowerCase()
    const amountMatch = input.match(/(\d+\.?\d*)/)
    const addrMatch = input.match(/0x[a-fA-F0-9]{40}/)
    const hasSwap = /(\bswap\b|\bexchange\b)/.test(text)
    const hasSend = /(\bsend\b|\btransfer\b)/.test(text)
    const hasBridge = /(\bbridge\b)/.test(text)
    const toBaz = /(to\s+baz|for\s+baz|\sbaz\b)/.test(text)
    const toMNT = /(to\s+mnt|for\s+mnt|\bmnt\b|mantle)/.test(text)
    const fromBaz = /(from\s+baz)/.test(text)
    const fromMNT = /(from\s+mnt)/.test(text)
    const bazToMNT = /(baz\s*(->|to)\s*(mnt|mantle))/.test(text)
    const mntToBaz = /((mnt|mantle)\s*(->|to)\s*baz)/.test(text)
    const amount = amountMatch ? amountMatch[1] : undefined
    const to = (addrMatch ? (addrMatch[0] as `0x${string}`) : undefined)
    if (hasSwap) {
      let from: "MNT" | "BAZ" | undefined
      if (fromBaz || bazToMNT || (toMNT && !toBaz)) from = "BAZ"
      else if (fromMNT || mntToBaz || (toBaz && !toMNT)) from = "MNT"
      else if (toMNT && toBaz) from = undefined
      if (!from) from = "MNT" // sensible default
      const dest = from === "MNT" ? "BAZ" : "MNT"
      return { kind: "swap", from, toToken: dest, amount }
    }
    if (hasSend) {
      const token: "BAZ" | "MNT" | undefined = toBaz ? "BAZ" : toMNT ? "MNT" : undefined
      return { kind: "send", token, to, amount }
    }
    if (hasBridge) {
      // Enhanced bridge parsing for network detection
      const fromNet: "u2u" | "mantle" | "sepolia" | undefined =
        /from\s+u2u/.test(text) ? "u2u" :
          /from\s+(mantle|mnt)/.test(text) ? "mantle" :
            /from\s+sepolia/.test(text) ? "sepolia" :
              /u2u\s+to\s+sepolia/.test(text) ? "u2u" :
                /mantle\s+to\s+sepolia/.test(text) ? "mantle" :
                  /sepolia\s+to\s+(u2u|mantle)/.test(text) ? "sepolia" : undefined

      const toNet: "u2u" | "mantle" | "sepolia" | undefined =
        /to\s+u2u/.test(text) ? "u2u" :
          /to\s+mantle/.test(text) ? "mantle" :
            /to\s+sepolia/.test(text) ? "sepolia" :
              /u2u\s+to\s+sepolia/.test(text) ? "sepolia" :
                /mantle\s+to\s+sepolia/.test(text) ? "sepolia" :
                  /sepolia\s+to\s+u2u/.test(text) ? "u2u" :
                    /sepolia\s+to\s+mantle/.test(text) ? "mantle" : undefined

      return { kind: "bridge", amount, fromNet, toNet }
    }
    return { kind: "unknown" }
  }

  async function bridgeFromMantleToSepolia(amount: number) {
    const eth = (globalThis as any).ethereum
    if (!eth) {
      throw new Error("Wallet provider not found")
    }

    const provider = new ethers.BrowserProvider(eth)
    const signer = await provider.getSigner()
    const amountWei = ethers.parseEther(amount.toString())

    // Check if we're on the correct network
    const network = await provider.getNetwork()
    if (Number(network.chainId) !== 11142220) {
      throw new Error("Please switch to Mantle network to bridge from Mantle")
    }

    // Step 1: Approve bridge to spend tokens
    const tokenContract = new ethers.Contract(MANTLE_TOKEN_ADDRESS, tokenAbi, signer)
    const approveTx = await tokenContract.approve(MANTLE_BRIDGE_ADDRESS, amountWei)
    await approveTx.wait()

    // Step 2: Lock tokens in bridge
    const bridgeContract = new ethers.Contract(MANTLE_BRIDGE_ADDRESS, bridgeAbi, signer)
    const lockTx = await bridgeContract.lockTokens(amountWei)
    const lockReceipt = await lockTx.wait()
    console.log("Lock transaction confirmed:", lockTx.hash)

    // Extract the nonce from the TokensLocked event
    const lockEvent = lockReceipt.logs.find((log: any) => {
      try {
        const parsed = bridgeContract.interface.parseLog(log)
        return parsed?.name === "TokensLocked"
      } catch {
        return false
      }
    })

    if (!lockEvent) {
      throw new Error("Failed to find TokensLocked event")
    }

    const parsedEvent = bridgeContract.interface.parseLog(lockEvent)
    const nonce = parsedEvent?.args.nonce

    // Step 3: Immediately trigger MetaMask network switch popup
    const sepoliaChainId = "0xAA36A7" // Sepolia chainId 11155111
    try {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: sepoliaChainId }] })
    } catch (switchErr: any) {
      if (switchErr?.code === 4902) {
        await eth.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: sepoliaChainId,
              chainName: "Sepolia",
              nativeCurrency: { name: "SepoliaETH", symbol: "ETH", decimals: 18 },
              rpcUrls: ["https://ethereum-sepolia.publicnode.com"],
              blockExplorerUrls: ["https://sepolia.etherscan.io"],
            },
          ],
        })
      } else {
        throw switchErr
      }
    }

    // Brief wait for network switch to propagate
    await new Promise(resolve => setTimeout(resolve, 1500))

    // Verify we're on Sepolia
    const sepoliaProvider = new ethers.BrowserProvider(eth)
    const sepoliaNetwork = await sepoliaProvider.getNetwork()

    if (Number(sepoliaNetwork.chainId) !== 11155111) {
      throw new Error("Failed to switch to Sepolia network")
    }

    // Step 4: Unlock tokens on Sepolia
    const sepoliaSigner = await sepoliaProvider.getSigner()
    const sepoliaBridgeContract = new ethers.Contract(SEPOLIA_BRIDGE_ADDRESS, sepoliaBridgeAbi.abi, sepoliaSigner)

    // Check bridge balance first
    console.log("Checking Sepolia bridge balance...")
    const bridgeBalance = await sepoliaBridgeContract.getBridgeBalance()
    console.log("Sepolia bridge balance:", ethers.formatEther(bridgeBalance))

    if (bridgeBalance < amountWei) {
      throw new Error(`Insufficient bridge balance. Bridge has ${ethers.formatEther(bridgeBalance)} BAZ, need ${ethers.formatEther(amountWei)} BAZ`)
    }

    // Check if nonce is already processed
    console.log("Checking if nonce is processed...")
    const isProcessed = await sepoliaBridgeContract.isNonceProcessed(nonce)
    console.log("Nonce processed:", isProcessed)
    if (isProcessed) {
      throw new Error("This nonce has already been processed")
    }

    // Use selfUnlockTokens function (recommended for user-initiated unlocks)
    try {
      console.log("Attempting selfUnlockTokens with:", {
        amount: ethers.formatEther(amountWei),
        nonce: nonce.toString(),
        user: address
      })

      const selfUnlockTx = await sepoliaBridgeContract.selfUnlockTokens(amountWei, nonce)
      console.log("Self-unlock transaction sent:", selfUnlockTx.hash)
      await selfUnlockTx.wait()
      console.log("Self-unlock transaction confirmed:", selfUnlockTx.hash)
    } catch (selfUnlockError: any) {
      console.log("Self-unlock failed, trying unlockTokens...", selfUnlockError)

      // Try unlockTokens as fallback
      try {
        console.log("Attempting unlockTokens with:", {
          user: address,
          amount: ethers.formatEther(amountWei),
          nonce: nonce.toString()
        })

        const unlockTx = await sepoliaBridgeContract.unlockTokens(address, amountWei, nonce)
        console.log("Unlock transaction sent:", unlockTx.hash)
        await unlockTx.wait()
        console.log("Unlock transaction confirmed:", unlockTx.hash)
      } catch (unlockError: any) {
        console.log("Both unlock methods failed:", unlockError)
        throw new Error(`Failed to unlock tokens: ${unlockError?.shortMessage || unlockError?.message || "Unknown error"}`)
      }
    }
  }

  async function bridgeFromSepoliaToMantle(amount: number) {
    const eth = (globalThis as any).ethereum
    if (!eth) {
      throw new Error("Wallet provider not found")
    }

    const provider = new ethers.BrowserProvider(eth)
    const signer = await provider.getSigner()
    const amountWei = ethers.parseEther(amount.toString())

    // Check if we're on the correct network
    const network = await provider.getNetwork()
    if (Number(network.chainId) !== 11155111) {
      throw new Error("Please switch to Sepolia network to bridge from Sepolia")
    }

    // Step 1: Approve bridge to spend tokens
    const tokenContract = new ethers.Contract(SEPOLIA_TOKEN_ADDRESS, tokenAbi, signer)
    const approveTx = await tokenContract.approve(SEPOLIA_BRIDGE_ADDRESS, amountWei)
    await approveTx.wait()

    // Step 2: Lock tokens in bridge
    const bridgeContract = new ethers.Contract(SEPOLIA_BRIDGE_ADDRESS, sepoliaBridgeAbi.abi, signer)
    const lockTx = await bridgeContract.lockTokens(amountWei)
    const lockReceipt = await lockTx.wait()
    console.log("Lock transaction confirmed:", lockTx.hash)

    // Extract the nonce from the TokensLocked event
    const lockEvent = lockReceipt.logs.find((log: any) => {
      try {
        const parsed = bridgeContract.interface.parseLog(log)
        return parsed?.name === "TokensLocked"
      } catch {
        return false
      }
    })

    if (!lockEvent) {
      throw new Error("Failed to find TokensLocked event")
    }

    const parsedEvent = bridgeContract.interface.parseLog(lockEvent)
    const nonce = parsedEvent?.args.nonce

    // Step 3: Immediately trigger MetaMask network switch popup
    const mantleChainId = "0x138B" // Mantle Sepolia chainId 5003
    try {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: mantleChainId }] })
    } catch (switchErr: any) {
      if (switchErr?.code === 4902) {
        await eth.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: mantleChainId,
              chainName: "Mantle Sepolia Testnet",
              nativeCurrency: { name: "MNT", symbol: "MNT", decimals: 18 },
              rpcUrls: ["https://rpc.sepolia.mantle.xyz"],
              blockExplorerUrls: ["https://sepolia.mantlescan.xyz/"],
            },
          ],
        })
      } else {
        throw switchErr
      }
    }

    // Brief wait for network switch to propagate
    await new Promise(resolve => setTimeout(resolve, 1500))

    // Verify we're on Mantle
    const mantleProvider = new ethers.BrowserProvider(eth)
    const mantleNetwork = await mantleProvider.getNetwork()

    if (Number(mantleNetwork.chainId) !== 5003) {
      throw new Error("Failed to switch to Mantle network")
    }

    // Step 4: Unlock tokens on Mantle
    const mantleSigner = await mantleProvider.getSigner()
    const mantleBridgeContract = new ethers.Contract(MANTLE_BRIDGE_ADDRESS, sepoliaBridgeAbi.abi, mantleSigner)

    // Check bridge balance first
    const bridgeBalance = await mantleBridgeContract.getBridgeBalance()
    console.log("Mantle bridge balance:", ethers.formatEther(bridgeBalance))

    if (bridgeBalance < amountWei) {
      throw new Error(`Insufficient bridge balance. Bridge has ${ethers.formatEther(bridgeBalance)} BAZ, need ${ethers.formatEther(amountWei)} BAZ`)
    }

    // Check if nonce is already processed
    const isProcessed = await mantleBridgeContract.isNonceProcessed(nonce)
    console.log("Nonce processed:", isProcessed)
    if (isProcessed) {
      throw new Error("This nonce has already been processed")
    }

    // Use selfUnlockTokens function (recommended for user-initiated unlocks)
    try {
      console.log("Attempting selfUnlockTokens with:", {
        amount: ethers.formatEther(amountWei),
        nonce: nonce.toString()
      })

      const selfUnlockTx = await mantleBridgeContract.selfUnlockTokens(amountWei, nonce)
      await selfUnlockTx.wait()
      console.log("Self-unlock transaction confirmed:", selfUnlockTx.hash)
    } catch (selfUnlockError: any) {
      console.log("Self-unlock failed, trying unlockTokens...", selfUnlockError)

      // Try unlockTokens as fallback
      try {
        console.log("Attempting unlockTokens with:", {
          user: address,
          amount: ethers.formatEther(amountWei),
          nonce: nonce.toString()
        })

        const unlockTx = await mantleBridgeContract.unlockTokens(address, amountWei, nonce)
        await unlockTx.wait()
        console.log("Unlock transaction confirmed:", unlockTx.hash)
      } catch (unlockError: any) {
        console.log("Both unlock methods failed:", unlockError)
        throw new Error(`Failed to unlock tokens: ${unlockError?.shortMessage || unlockError?.message || "Unknown error"}`)
      }
    }
  }

  async function bridgeFromU2UToSepolia(amount: number) {
    const eth = (globalThis as any).ethereum
    if (!eth) {
      throw new Error("Wallet provider not found")
    }

    const provider = new ethers.BrowserProvider(eth)
    const signer = await provider.getSigner()
    const amountWei = ethers.parseEther(amount.toString())

    // Check if we're on the correct network
    const network = await provider.getNetwork()
    if (Number(network.chainId) !== 39) {
      throw new Error("Please switch to U2U network to bridge from U2U")
    }

    // Step 1: Approve bridge to spend tokens
    const tokenContract = new ethers.Contract(U2U_TOKEN_ADDRESS, tokenAbi, signer)
    const approveTx = await tokenContract.approve(U2U_BRIDGE_ADDRESS, amountWei)
    await approveTx.wait()

    // Step 2: Lock tokens in bridge
    const bridgeContract = new ethers.Contract(U2U_BRIDGE_ADDRESS, bridgeAbi, signer)
    const lockTx = await bridgeContract.lockTokens(amountWei)
    const lockReceipt = await lockTx.wait()
    console.log("Lock transaction confirmed:", lockTx.hash)

    // Extract the nonce from the TokensLocked event
    const lockEvent = lockReceipt.logs.find((log: any) => {
      try {
        const parsed = bridgeContract.interface.parseLog(log)
        return parsed?.name === "TokensLocked"
      } catch {
        return false
      }
    })

    if (!lockEvent) {
      throw new Error("Failed to find TokensLocked event")
    }

    const parsedEvent = bridgeContract.interface.parseLog(lockEvent)
    const nonce = parsedEvent?.args.nonce

    // Step 3: Immediately trigger MetaMask network switch popup
    const sepoliaChainId = "0xAA36A7" // Sepolia chainId 11155111
    try {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: sepoliaChainId }] })
    } catch (switchErr: any) {
      if (switchErr?.code === 4902) {
        await eth.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: sepoliaChainId,
              chainName: "Sepolia",
              nativeCurrency: { name: "SepoliaETH", symbol: "ETH", decimals: 18 },
              rpcUrls: ["https://ethereum-sepolia.publicnode.com"],
              blockExplorerUrls: ["https://sepolia.etherscan.io"],
            },
          ],
        })
      } else {
        throw switchErr
      }
    }

    // Brief wait for network switch to propagate
    await new Promise(resolve => setTimeout(resolve, 1500))

    // Verify we're on Sepolia
    const sepoliaProvider = new ethers.BrowserProvider(eth)
    const sepoliaNetwork = await sepoliaProvider.getNetwork()

    if (Number(sepoliaNetwork.chainId) !== 11155111) {
      throw new Error("Failed to switch to Sepolia network")
    }

    // Step 4: Unlock tokens on Sepolia
    const sepoliaSigner = await sepoliaProvider.getSigner()
    const sepoliaBridgeContract = new ethers.Contract(SEPOLIA_BRIDGE_ADDRESS, sepoliaBridgeAbi.abi, sepoliaSigner)

    // Check bridge balance first
    console.log("Checking Sepolia bridge balance...")
    const bridgeBalance = await sepoliaBridgeContract.getBridgeBalance()
    console.log("Sepolia bridge balance:", ethers.formatEther(bridgeBalance))

    if (bridgeBalance < amountWei) {
      throw new Error(`Insufficient bridge balance. Bridge has ${ethers.formatEther(bridgeBalance)} BAZ, need ${ethers.formatEther(amountWei)} BAZ`)
    }

    // Check if nonce is already processed
    console.log("Checking if nonce is processed...")
    const isProcessed = await sepoliaBridgeContract.isNonceProcessed(nonce)
    console.log("Nonce processed:", isProcessed)
    if (isProcessed) {
      throw new Error("This nonce has already been processed")
    }

    // Use selfUnlockTokens function (recommended for user-initiated unlocks)
    try {
      console.log("Attempting selfUnlockTokens with:", {
        amount: ethers.formatEther(amountWei),
        nonce: nonce.toString(),
        user: address
      })

      const selfUnlockTx = await sepoliaBridgeContract.selfUnlockTokens(amountWei, nonce)
      console.log("Self-unlock transaction sent:", selfUnlockTx.hash)
      await selfUnlockTx.wait()
      console.log("Self-unlock transaction confirmed:", selfUnlockTx.hash)
    } catch (selfUnlockError: any) {
      console.log("Self-unlock failed, trying unlockTokens...", selfUnlockError)

      // Try unlockTokens as fallback
      try {
        console.log("Attempting unlockTokens with:", {
          user: address,
          amount: ethers.formatEther(amountWei),
          nonce: nonce.toString()
        })

        const unlockTx = await sepoliaBridgeContract.unlockTokens(address, amountWei, nonce)
        console.log("Unlock transaction sent:", unlockTx.hash)
        await unlockTx.wait()
        console.log("Unlock transaction confirmed:", unlockTx.hash)
      } catch (unlockError: any) {
        console.log("Both unlock methods failed:", unlockError)
        throw new Error(`Failed to unlock tokens: ${unlockError?.shortMessage || unlockError?.message || "Unknown error"}`)
      }
    }
  }

  async function bridgeFromSepoliaToU2U(amount: number) {
    const eth = (globalThis as any).ethereum
    if (!eth) {
      throw new Error("Wallet provider not found")
    }

    const provider = new ethers.BrowserProvider(eth)
    const signer = await provider.getSigner()
    const amountWei = ethers.parseEther(amount.toString())

    // Check if we're on the correct network
    const network = await provider.getNetwork()
    if (Number(network.chainId) !== 11155111) {
      throw new Error("Please switch to Sepolia network to bridge from Sepolia")
    }

    // Step 1: Approve bridge to spend tokens
    const tokenContract = new ethers.Contract(SEPOLIA_TOKEN_ADDRESS, tokenAbi, signer)
    const approveTx = await tokenContract.approve(SEPOLIA_BRIDGE_ADDRESS, amountWei)
    await approveTx.wait()

    // Step 2: Lock tokens in bridge
    const bridgeContract = new ethers.Contract(SEPOLIA_BRIDGE_ADDRESS, sepoliaBridgeAbi.abi, signer)
    const lockTx = await bridgeContract.lockTokens(amountWei)
    const lockReceipt = await lockTx.wait()
    console.log("Lock transaction confirmed:", lockTx.hash)

    // Extract the nonce from the TokensLocked event
    const lockEvent = lockReceipt.logs.find((log: any) => {
      try {
        const parsed = bridgeContract.interface.parseLog(log)
        return parsed?.name === "TokensLocked"
      } catch {
        return false
      }
    })

    if (!lockEvent) {
      throw new Error("Failed to find TokensLocked event")
    }

    const parsedEvent = bridgeContract.interface.parseLog(lockEvent)
    const nonce = parsedEvent?.args.nonce

    // Step 3: Immediately trigger MetaMask network switch popup
    const u2uChainId = "0x27" // U2U Mainnet chainId 39
    try {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: u2uChainId }] })
    } catch (switchErr: any) {
      if (switchErr?.code === 4902) {
        await eth.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: u2uChainId,
              chainName: "U2U Solaris Mainnet",
              nativeCurrency: { name: "U2U", symbol: "U2U", decimals: 18 },
              rpcUrls: ["https://rpc-mainnet.u2u.xyz"],
              blockExplorerUrls: ["https://u2uscan.xyz/"],
            },
          ],
        })
      } else {
        throw switchErr
      }
    }

    // Brief wait for network switch to propagate
    await new Promise(resolve => setTimeout(resolve, 1500))

    // Step 4: Unlock tokens on U2U
    const u2uProvider = new ethers.BrowserProvider(eth)
    const u2uSigner = await u2uProvider.getSigner()
    const u2uBridgeContract = new ethers.Contract(U2U_BRIDGE_ADDRESS, sepoliaBridgeAbi.abi, u2uSigner)

    // Check bridge balance first
    const bridgeBalance = await u2uBridgeContract.getBridgeBalance()
    console.log("U2U bridge balance:", ethers.formatEther(bridgeBalance))

    if (bridgeBalance < amountWei) {
      throw new Error(`Insufficient bridge balance. Bridge has ${ethers.formatEther(bridgeBalance)} BAZ, need ${ethers.formatEther(amountWei)} BAZ`)
    }

    // Check if nonce is already processed
    const isProcessed = await u2uBridgeContract.isNonceProcessed(nonce)
    console.log("Nonce processed:", isProcessed)
    if (isProcessed) {
      throw new Error("This nonce has already been processed")
    }

    // Use selfUnlockTokens function (recommended for user-initiated unlocks)
    try {
      console.log("Attempting selfUnlockTokens with:", {
        amount: ethers.formatEther(amountWei),
        nonce: nonce.toString()
      })

      const selfUnlockTx = await u2uBridgeContract.selfUnlockTokens(amountWei, nonce)
      await selfUnlockTx.wait()
      console.log("Self-unlock transaction confirmed:", selfUnlockTx.hash)
    } catch (selfUnlockError: any) {
      console.log("Self-unlock failed, trying unlockTokens...", selfUnlockError)

      // Try unlockTokens as fallback
      try {
        console.log("Attempting unlockTokens with:", {
          user: address,
          amount: ethers.formatEther(amountWei),
          nonce: nonce.toString()
        })

        const unlockTx = await u2uBridgeContract.unlockTokens(address, amountWei, nonce)
        await unlockTx.wait()
        console.log("Unlock transaction confirmed:", unlockTx.hash)
      } catch (unlockError: any) {
        console.log("Both unlock methods failed:", unlockError)
        throw new Error(`Failed to unlock tokens: ${unlockError?.shortMessage || unlockError?.message || "Unknown error"}`)
      }
    }
  }

  const scrollToBottom = () => {
    requestAnimationFrame(() => {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" })
    })
  }

  useEffect(() => {
    scrollToBottom()
  }, [messages.length, loading])

  async function sendMessage(input: string) {
    const userMsg: ChatMessage = { id: crypto.randomUUID(), role: "user", content: input }
    setMessages((prev) => [...prev, userMsg])
    const intent = parseIntent(input)
    if (intent.kind === "swap" && intent.amount) {
      const performing: ChatMessage = { id: crypto.randomUUID(), role: "assistant", content: "Performing swap…" }
      setMessages((prev) => [...prev, performing])
      try {
        if (!isConnected || !address) throw new Error("Wallet not connected")
        const wei = parseAmountToWei(intent.amount)
        if (intent.from === "MNT") {
          // Native -> BAZ
          try {
            await publicClient?.estimateContractGas({
              abi: (swapAbi as any).abi || (swapAbi as any),
              functionName: "swapNativeForBaz",
              address: SWAP_ADDRESS,
              args: [],
              value: wei,
              account: address as `0x${string}`,
            })
          } catch { }
          const hash = await writeWithFallback({
            abi: (swapAbi as any).abi || (swapAbi as any),
            functionName: "swapNativeForBaz",
            address: SWAP_ADDRESS,
            args: [],
            value: wei,
          })
          await publicClient?.waitForTransactionReceipt({ hash })
          setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", content: `Swap successful: ${intent.amount} MNT → ${Number(intent.amount) * 20} BAZ` }])
          setReward(Math.floor(Math.random() * 10) + 1)
          setOpenCongrats(true)
        } else {
          // BAZ -> MNT
          try {
            await publicClient?.estimateContractGas({
              abi: tokenAbi as any,
              functionName: "approve",
              address: TOKEN_ADDRESS,
              args: [SWAP_ADDRESS, wei],
              account: address as `0x${string}`,
            })
          } catch { }
          const approveHash = await writeWithFallback({
            abi: tokenAbi as any,
            functionName: "approve",
            address: TOKEN_ADDRESS,
            args: [SWAP_ADDRESS, wei],
          })
          await publicClient?.waitForTransactionReceipt({ hash: approveHash })
          const swapHash = await writeWithFallback({
            abi: (swapAbi as any).abi || (swapAbi as any),
            functionName: "swapBazForNative",
            address: SWAP_ADDRESS,
            args: [wei],
          })
          await publicClient?.waitForTransactionReceipt({ hash: swapHash })
          setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", content: `Swap successful: ${intent.amount} BAZ → ${(Number(intent.amount) / 20).toString()} MNT` }])
          setReward(Math.floor(Math.random() * 10) + 1)
          setOpenCongrats(true)
        }
      } catch (e: any) {
        setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", content: e?.message || "Swap failed" }])
      }
      return
    }

    if (intent.kind === "send" && intent.amount && intent.to) {
      const performing: ChatMessage = { id: crypto.randomUUID(), role: "assistant", content: "Performing send…" }
      setMessages((prev) => [...prev, performing])
      try {
        if (!isConnected || !address) throw new Error("Wallet not connected")
        if (intent.token === "BAZ") {
          // Bazigr.send expects whole tokens (mints 1e18 internally)
          const txHash = await writeWithFallback({
            abi: tokenAbi as any,
            functionName: "send",
            address: TOKEN_ADDRESS,
            args: [intent.to, intent.amount],
          })
          await publicClient?.waitForTransactionReceipt({ hash: txHash })
          setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", content: `Sent ${intent.amount} BAZ to ${intent.to}` }])
          setReward(Math.floor(Math.random() * 10) + 1)
          setOpenCongrats(true)
        } else {
          // Native MNT send via ethers
          const wei = parseAmountToWei(intent.amount)
          const eth = (globalThis as any).ethereum
          if (!eth) throw new Error("Wallet not found")
          const provider = new ethers.BrowserProvider(eth)
          const signer = await provider.getSigner()
          const tx = await signer.sendTransaction({ to: intent.to, value: wei })
          await tx.wait()
          setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", content: `Sent ${intent.amount} MNT to ${intent.to}` }])
          setReward(Math.floor(Math.random() * 10) + 1)
          setOpenCongrats(true)
        }
      } catch (e: any) {
        setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", content: e?.message || "Send failed" }])
      }
      return
    }

    if (intent.kind === "bridge" && intent.amount) {
      const performing: ChatMessage = { id: crypto.randomUUID(), role: "assistant", content: "Performing bridge…" }
      setMessages((prev) => [...prev, performing])
      try {
        if (!isConnected || !address) throw new Error("Wallet not connected")
        const amount = parseFloat(intent.amount)
        if (amount <= 0) throw new Error("Amount must be greater than 0")

        if (intent.fromNet === "mantle" && intent.toNet === "sepolia") {
          // Bridge from Mantle to Sepolia
          await bridgeFromMantleToSepolia(amount)
          setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", content: `Bridged ${intent.amount} BAZ from Mantle → Sepolia` }])
          setReward(Math.floor(Math.random() * 10) + 1)
          setOpenCongrats(true)
        } else if (intent.fromNet === "sepolia" && intent.toNet === "mantle") {
          // Bridge from Sepolia to Mantle
          await bridgeFromSepoliaToMantle(amount)
          setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", content: `Bridged ${intent.amount} BAZ from Sepolia → Mantle` }])
          setReward(Math.floor(Math.random() * 10) + 1)
          setOpenCongrats(true)
        } else if (intent.fromNet === "u2u" && intent.toNet === "sepolia") {
          // Bridge from U2U to Sepolia
          await bridgeFromU2UToSepolia(amount)
          setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", content: `Bridged ${intent.amount} BAZ from U2U → Sepolia` }])
          setReward(Math.floor(Math.random() * 10) + 1)
          setOpenCongrats(true)
        } else if (intent.fromNet === "sepolia" && intent.toNet === "u2u") {
          // Bridge from Sepolia to U2U
          await bridgeFromSepoliaToU2U(amount)
          setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", content: `Bridged ${intent.amount} BAZ from Sepolia → U2U` }])
          setReward(Math.floor(Math.random() * 10) + 1)
          setOpenCongrats(true)
        } else {
          setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", content: "Specify networks like: bridge 10 BAZ from mantle to sepolia or bridge 5 BAZ from sepolia to mantle" }])
        }
      } catch (e: any) {
        setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", content: e?.message || "Bridge failed" }])
      }
      return
    }

    setLoading(true)
    const assistantId = crypto.randomUUID()
    setMessages((prev) => [
      ...prev,
      { id: assistantId, role: "assistant", content: "", thinking: "", streaming: true },
    ])

    const CHART_RE = /\[\[chart:([A-Za-z0-9]+)\]\]/
    let contentAcc = ""
    let thinkAcc = ""

    const apply = () => {
      const cm = contentAcc.match(CHART_RE)
      let chartSymbol = cm ? cm[1].toUpperCase() : undefined
      if (chartSymbol && !/USD[TC]?$/.test(chartSymbol)) chartSymbol += "USDT"
      const visible = contentAcc.replace(/\[\[chart:[A-Za-z0-9]+\]\]/g, "").trim()
      setMessages((prev) =>
        prev.map((x) =>
          x.id === assistantId ? { ...x, content: visible, thinking: thinkAcc, chartSymbol } : x,
        ),
      )
    }

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          model,
          messages: messages.concat(userMsg).map(({ role, content }) => ({ role, content })),
          market: marketContext,
          apiKey: apiKey || undefined,
        }),
      })
      if (!res.body) throw new Error("No response stream")

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split("\n")
        buffer = lines.pop() ?? ""
        for (const raw of lines) {
          const line = raw.trim()
          if (!line.startsWith("data:")) continue
          const data = line.slice(5).trim()
          if (!data) continue
          let evt: any
          try {
            evt = JSON.parse(data)
          } catch {
            continue
          }
          if (evt.t === "think") thinkAcc += evt.d
          else if (evt.t === "content") contentAcc += evt.d
          else if (evt.t === "error") contentAcc += (contentAcc ? "\n\n" : "") + `⚠️ ${evt.d}`
          apply()
        }
      }
    } catch (e: any) {
      contentAcc = contentAcc || "Sorry, I ran into an error. Please try again."
      apply()
    } finally {
      setMessages((prev) => prev.map((x) => (x.id === assistantId ? { ...x, streaming: false } : x)))
      setLoading(false)
    }
  }

  const submit = () => {
    const t = input.trim()
    if (!t || loading) return
    setInput("")
    sendMessage(t)
  }

  // graceful, at-a-glance key status
  const keyStatus = keyInfo.checking
    ? { label: "checking…", text: "text-white/40", chip: "bg-white/10 border-white/10", dot: "bg-white/40" }
    : keyInfo.keyValid === true
      ? {
          label: `key ✓${keyInfo.keySource === "user" ? " (yours)" : ""}`,
          text: "text-emerald-400",
          chip: "bg-emerald-400/10 border-emerald-400/30",
          dot: "bg-emerald-400",
        }
      : keyInfo.hasKey && keyInfo.keyValid === false
        ? { label: "key invalid", text: "text-red-400", chip: "bg-red-400/10 border-red-400/30", dot: "bg-red-400" }
        : keyInfo.hasKey
          ? { label: "key set", text: "text-emerald-400/80", chip: "bg-emerald-400/10 border-emerald-400/20", dot: "bg-emerald-400/80" }
          : { label: "no key", text: "text-amber-400", chip: "bg-amber-400/10 border-amber-400/30", dot: "bg-amber-400" }

  return (
    <div className="w-full">
      <div
        className={cn("backdrop-blur-xl bg-black/30 border border-white/10 rounded-2xl", "h-[78vh] flex flex-col overflow-hidden")}
      >
        {/* Heading + controls */}
        <div className="px-5 py-3 border-b border-white/10 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-pink-500 to-purple-500 flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-white" />
            </div>
            <h1 className="text-base font-semibold">Bazigr Agent</h1>
            {marketContext && (
              <span className="hidden sm:flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full bg-white/10 border border-white/10">
                <span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse" />
                <span className="text-white/60">Watching</span>
                <span className="font-semibold text-white">{marketContext.base}</span>
                <span
                  className={cn(
                    "tabular-nums",
                    (marketContext.changePct24h ?? 0) >= 0 ? "text-green-400" : "text-red-400",
                  )}
                >
                  {(marketContext.changePct24h ?? 0) >= 0 ? "▲" : "▼"}
                  {Math.abs(marketContext.changePct24h ?? 0).toFixed(2)}%
                </span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value as ProviderId)}
              className="bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-white/30 cursor-pointer"
            >
              {PROVIDER_IDS.map((id) => (
                <option key={id} value={id} className="bg-neutral-900">
                  {PROVIDERS[id].label}
                </option>
              ))}
            </select>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="max-w-[180px] bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-white/30 cursor-pointer truncate"
            >
              {models.map((mm) => (
                <option key={mm} value={mm} className="bg-neutral-900">
                  {mm}
                </option>
              ))}
            </select>
            <button
              onClick={() => setShowSettings((s) => !s)}
              title="API key settings"
              className={cn(
                "h-8 pl-2 pr-2.5 rounded-lg border flex items-center gap-1.5 transition-colors",
                keyStatus.chip,
                keyStatus.text,
              )}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span className={cn("w-1.5 h-1.5 rounded-full", keyStatus.dot, keyInfo.checking && "animate-pulse")} />
              <span className="text-[11px] font-medium hidden sm:inline">{keyStatus.label}</span>
            </button>
          </div>
        </div>

        {/* API key panel */}
        {showSettings && (
          <div className="px-5 py-2.5 border-b border-white/10 bg-black/20 space-y-1.5">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-white/40 shrink-0" />
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={`${PROVIDERS[provider].label} API key — optional, overrides server key (stored locally)`}
                className="flex-1 bg-white/5 border border-white/10 rounded-md px-3 py-1.5 text-xs text-white placeholder:text-white/30 focus:outline-none focus:border-white/30"
              />
              {apiKey && (
                <button
                  onClick={() => setApiKey("")}
                  className="text-[11px] text-white/40 hover:text-white shrink-0 px-1"
                >
                  clear
                </button>
              )}
              <a
                href={PROVIDERS[provider].docsUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-pink-400 hover:underline shrink-0"
              >
                Get key →
              </a>
            </div>
            <p className={cn("text-[11px] pl-6", keyStatus.text)}>
              {keyInfo.checking
                ? "Checking key…"
                : keyInfo.keyValid === true
                  ? `${PROVIDERS[provider].label} key is valid${keyInfo.keySource === "server" ? " (from server env)" : ""} — you're good to go.`
                  : keyInfo.hasKey && keyInfo.keyValid === false
                    ? `This ${PROVIDERS[provider].label} key was rejected (401). Paste a valid one.`
                    : keyInfo.hasKey
                      ? `${PROVIDERS[provider].label} key detected.`
                      : `No ${PROVIDERS[provider].label} key found. Add ${PROVIDERS[provider].envKey} on the server, or paste one here.`}
            </p>
          </div>
        )}

        {/* Messages */}
        <div ref={listRef} className="flex-1 overflow-y-auto px-4 py-5 space-y-4">
          {messages.map((m) =>
            m.role === "user" ? (
              <div key={m.id} className="flex justify-end">
                <div className="max-w-[80%] px-4 py-2.5 rounded-2xl rounded-br-md bg-gradient-to-br from-pink-500/30 to-purple-500/20 border border-white/10 text-white text-sm whitespace-pre-wrap">
                  {m.content}
                </div>
              </div>
            ) : (
              <div key={m.id} className="flex justify-start">
                <div className="max-w-[88%] w-full">
                  <div className="flex items-center gap-1.5 mb-1 text-[11px] text-white/40">
                    <Sparkles className="w-3 h-3 text-pink-400" /> Agent
                  </div>
                  <div className="px-4 py-3 rounded-2xl rounded-tl-md bg-white/[0.06] border border-white/10">
                    <ThinkingBlock text={m.thinking ?? ""} streaming={m.streaming && !m.content} />
                    {m.content ? (
                      <div className="inline">
                        <Markdown text={m.content} />
                        {m.streaming && (
                          <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-pink-400 animate-pulse align-middle" />
                        )}
                      </div>
                    ) : m.streaming && !m.thinking ? (
                      <div className="flex gap-1 py-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-white/40 animate-bounce [animation-delay:-0.3s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-white/40 animate-bounce [animation-delay:-0.15s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-white/40 animate-bounce" />
                      </div>
                    ) : null}
                    {m.chartSymbol && (
                      <div className="mt-3 h-[280px] rounded-xl overflow-hidden border border-white/10 bg-black/30">
                        <TradingViewChart symbol={m.chartSymbol} />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ),
          )}
        </div>

        {/* Composer */}
        <div className="px-4 pb-4 pt-1 border-t border-white/10">
          <div className="flex items-end gap-2 rounded-2xl border border-white/10 bg-white/5 px-3 py-2 focus-within:border-white/25 transition-colors">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault()
                  submit()
                }
              }}
              rows={1}
              placeholder="Ask anything · 'swap 1 MNT to BAZ' · 'show me the BTC chart'"
              className="flex-1 resize-none bg-transparent text-sm text-white placeholder:text-white/30 focus:outline-none max-h-32 py-1.5"
            />
            <button
              onClick={submit}
              disabled={!input.trim() || loading}
              className="shrink-0 w-9 h-9 rounded-xl bg-gradient-to-br from-pink-500 to-purple-500 flex items-center justify-center disabled:opacity-40 hover:opacity-90 transition"
            >
              <Send className="w-4 h-4 text-white" />
            </button>
          </div>
          <p className="text-[10px] text-white/30 mt-1.5 px-1">
            Powered by {PROVIDERS[provider].label}
            {model ? ` · ${model}` : ""} · live market-aware · not financial advice
          </p>
        </div>
      </div>
      {/* Scratch modal after successful actions */}
      <Dialog open={openCongrats} onOpenChange={setOpenCongrats}>
        <DialogContent className="bg-card/20 backdrop-blur-xl border border-border/60 max-w-lg text-foreground">
          <DialogHeader>
            <DialogTitle className="text-center text-2xl">Congratulations!</DialogTitle>
            <DialogDescription className="text-center">Scratch to reveal your bonus</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col items-center gap-4">
            <ScratchCard
              rewardText={`${reward} BAZ`}
              width={360}
              height={200}
              onRevealComplete={() => setCanClaim(true)}
            />
            <Button
              className={cn(
                "mt-2 w-full",
                canClaim ? "bg-pink-600 hover:bg-pink-500 text-white" : "bg-muted text-muted-foreground cursor-not-allowed",
              )}
              disabled={!canClaim}
              onClick={() => handleClaim(reward)}
            >
              Claim
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
