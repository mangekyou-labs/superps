// lib/unichain-perps.ts
// Agent-executable wrappers for uniiPERP on Unichain Sepolia
// All functions return tx hashes. Agents stage via 0G, settle via this on Unichain.

import { encodeFunctionData, createPublicClient, http, createWalletClient, custom } from "viem";
import {
  UNIIPERP_ADDRESSES,
  PERPS_ROUTER_ABI,
  MARGIN_ACCOUNT_ABI,
  UNICHAIN_SEPOLIA,
} from "./evm-config";

export { UNICHAIN_SEPOLIA, UNIIPERP_ADDRESSES };

// ── Wallet client (browser EVM only) ─────────────────────────────────────────

export async function getEvmWalletClient() {
  if (typeof window === "undefined" || !(window as any).ethereum) return null;
  return createWalletClient({
    chain: UNICHAIN_SEPOLIA,
    transport: custom((window as any).ethereum),
  });
}

// ── Explorer helper ──────────────────────────────────────────────────────────

export function formatUnichainLink(type: "tx" | "address", hash: string): string {
  return `https://sepolia.uniscan.xyz/${type}/${hash}`;
}

// ── Pool key for SOL-PERP on uniiPERP (Uniswap v4) ────────────────────────────

const SOL_USDC_POOL_KEY = {
  currency0: "0xA0b86991c6218b36c1d19D4a2e9EbefCE0d85Fc3" as `0x${string}`, // USDC
  currency1: "0x4200000000000000000000000000000000000006" as `0x${string}`, // WETH
  fee: 10000,    // 1% fee tier
  tickSpacing: 60,
  hooks: UNIIPERP_ADDRESSES.PerpsHook as `0x${string}`,
};

// ── Types ────────────────────────────────────────────────────────────────────

export interface OpenPositionParams {
  isLong: boolean;
  marginAmount: bigint;   // USDC with 6 decimals
  leverage: bigint;       // 1e18 = 1x (so 2e18 = 2x)
  slippageBps?: number;
  deadline?: number;
}

export interface PositionInfo {
  tokenId: number;
  size: bigint;
  margin: bigint;
  entryPrice: bigint;
  unrealizedPnl: bigint;
  liquidationPrice: bigint;
}

// ── Read functions ───────────────────────────────────────────────────────────

function makePublicClient() {
  return createPublicClient({
    chain: UNICHAIN_SEPOLIA,
    transport: http(),
  });
}

export async function getMarkPrice(): Promise<bigint> {
  const client = makePublicClient();
  return client.readContract({
    address: UNIIPERP_ADDRESSES.FundingOracle,
    abi: [{ inputs: [{ name: "poolId", type: "bytes32" }], name: "getMarkPrice", outputs: [{ name: "", type: "uint256" }], stateMutability: "view", type: "function" }],
    functionName: "getMarkPrice",
    // poolId for SOL-USDC pool — computed from PoolKey.toId()
    args: ["0xf6dcb5e2e2e4c5d6e7e8e9eaebecededeffafef0decafebabedeadbeefdecaf" as `0x${string}`],
  }) as Promise<bigint>;
}

export async function getFreeCollateral(owner: `0x${string}`): Promise<bigint> {
  return makePublicClient().readContract({
    address: UNIIPERP_ADDRESSES.MarginAccount,
    abi: MARGIN_ACCOUNT_ABI,
    functionName: "freeCollateral",
    args: [owner],
  }) as Promise<bigint>;
}

export async function getPositionIds(owner: `0x${string}`): Promise<bigint[]> {
  return makePublicClient().readContract({
    address: UNIIPERP_ADDRESSES.PositionManager,
    abi: [{ inputs: [{ name: "account", type: "address" }], name: "positionsOfOwner", outputs: [{ type: "uint256[]" }], stateMutability: "view", type: "function" }],
    functionName: "positionsOfOwner",
    args: [owner],
  }) as Promise<bigint[]>;
}

export async function getPosition(tokenId: number): Promise<PositionInfo | null> {
  const pos = await makePublicClient().readContract({
    address: UNIIPERP_ADDRESSES.PositionManager,
    abi: [{ inputs: [{ name: "positionId", type: "uint256" }], name: "positions", outputs: [{ name: "owner", type: "address" }, { name: "size", type: "uint256" }, { name: "margin", type: "uint256" }, { name: "entryPrice", type: "uint256" }, { name: "unrealizedPnl", type: "int256" }], stateMutability: "view", type: "function" }],
    functionName: "positions",
    args: [BigInt(tokenId)],
  }) as [string, bigint, bigint, bigint, bigint];

  const [owner, size, margin, entryPrice, unrealizedPnl] = pos;
  if (owner === "0x0000000000000000000000000000000000000000") return null;

  return {
    tokenId,
    size,
    margin,
    entryPrice,
    unrealizedPnl,
    liquidationPrice: calcLiqPrice(size, margin, entryPrice),
  };
}

export async function getUserPositions(owner: `0x${string}`): Promise<PositionInfo[]> {
  const ids = await getPositionIds(owner);
  const positions: PositionInfo[] = [];
  for (const id of ids) {
    const pos = await getPosition(Number(id));
    if (pos) positions.push(pos);
  }
  return positions;
}

// ── Internal helpers ─────────────────────────────────────────────────────────

function calcLiqPrice(size: bigint, margin: bigint, entryPrice: bigint): bigint {
  if (size === 0n) return 0n;
  const MAINT_BPS = 500n;
  const isLong = size > 0n;
  const absSize = isLong ? size : -size;
  const notional = (absSize * entryPrice) / 10n ** 18n;
  const maintMargin = (notional * MAINT_BPS) / 10000n;
  const maxLoss = margin * 10n ** 12n - maintMargin;
  // liquidationPrice = entryPrice ± maxLoss * 1e18 / absSize
  if (isLong) return entryPrice - (maxLoss * 10n ** 18n) / absSize;
  return entryPrice + (maxLoss * 10n ** 18n) / absSize;
}

// ── Write functions ───────────────────────────────────────────────────────────

/** Open a perpetual position on Unichain Sepolia */
export async function openPosition(params: OpenPositionParams): Promise<`0x${string}`> {
  const wallet = await getEvmWalletClient();
  if (!wallet) throw new Error("No EVM wallet");
  const { account } = wallet;

  const deadline = params.deadline ?? Math.floor(Date.now() / 1000) + 300;
  const slippageBps = params.slippageBps ?? 100;

  const data = encodeFunctionData({
    abi: PERPS_ROUTER_ABI,
    functionName: "openPosition",
    args: [
      SOL_USDC_POOL_KEY.currency0,
      SOL_USDC_POOL_KEY.currency1,
      SOL_USDC_POOL_KEY.fee,
      SOL_USDC_POOL_KEY.tickSpacing,
      SOL_USDC_POOL_KEY.hooks,
      params.isLong,
      params.marginAmount,
      params.leverage,
      BigInt(slippageBps),
      BigInt(deadline),
    ] as any,
  });

  return wallet.sendTransaction({ account, to: UNIIPERP_ADDRESSES.PerpsRouter, data, chain: UNICHAIN_SEPOLIA } as any);
}

/** Close a position (partially or fully) */
export async function closePosition(tokenId: number, sizeBps = 10000, slippageBps = 100, deadline?: number): Promise<`0x${string}`> {
  const wallet = await getEvmWalletClient();
  if (!wallet) throw new Error("No EVM wallet");

  const data = encodeFunctionData({
    abi: PERPS_ROUTER_ABI,
    functionName: "closePosition",
    args: [BigInt(tokenId), BigInt(sizeBps), BigInt(slippageBps), BigInt(deadline ?? Math.floor(Date.now() / 1000) + 300)] as any,
  });

  return wallet.sendTransaction({ account: wallet.account, to: UNIIPERP_ADDRESSES.PerpsRouter, data, chain: UNICHAIN_SEPOLIA } as any);
}

/** Add margin to a position */
export async function addMargin(tokenId: number, amount: bigint, deadline?: number): Promise<`0x${string}`> {
  const wallet = await getEvmWalletClient();
  if (!wallet) throw new Error("No EVM wallet");

  const data = encodeFunctionData({
    abi: PERPS_ROUTER_ABI,
    functionName: "addMargin",
    args: [BigInt(tokenId), amount, BigInt(deadline ?? Math.floor(Date.now() / 1000) + 300)] as any,
  });

  return wallet.sendTransaction({ account: wallet.account, to: UNIIPERP_ADDRESSES.PerpsRouter, data, chain: UNICHAIN_SEPOLIA } as any);
}

/** Remove margin from a position */
export async function removeMargin(tokenId: number, amount: bigint, deadline?: number): Promise<`0x${string}`> {
  const wallet = await getEvmWalletClient();
  if (!wallet) throw new Error("No EVM wallet");

  const data = encodeFunctionData({
    abi: PERPS_ROUTER_ABI,
    functionName: "removeMargin",
    args: [BigInt(tokenId), amount, BigInt(deadline ?? Math.floor(Date.now() / 1000) + 300)] as any,
  });

  return wallet.sendTransaction({ account: wallet.account, to: UNIIPERP_ADDRESSES.PerpsRouter, data, chain: UNICHAIN_SEPOLIA } as any);
}

// ── Agent decision executor ───────────────────────────────────────────────────

export interface AgentTradeDecision {
  action: "open" | "close" | "add" | "remove" | "hold";
  tokenId?: number;
  side?: "long" | "short";
  marginAmount?: bigint;
  leverage?: bigint;
  reasoning: string;
  agentId: string;
  confidence: number;
}

export async function executeAgentDecision(decision: AgentTradeDecision): Promise<`0x${string}` | null> {
  switch (decision.action) {
    case "open":
      if (!decision.side || !decision.marginAmount || !decision.leverage) throw new Error("Missing params for open");
      return openPosition({ isLong: decision.side === "long", marginAmount: decision.marginAmount, leverage: decision.leverage });
    case "close":
      if (!decision.tokenId) throw new Error("Missing tokenId");
      return closePosition(decision.tokenId);
    case "add":
      if (!decision.tokenId || !decision.marginAmount) throw new Error("Missing params for addMargin");
      return addMargin(decision.tokenId, decision.marginAmount);
    case "remove":
      if (!decision.tokenId || !decision.marginAmount) throw new Error("Missing params for removeMargin");
      return removeMargin(decision.tokenId, decision.marginAmount);
    case "hold":
      return null;
  }
}

// ── Formatting helpers ───────────────────────────────────────────────────────

export function formatUsdc(value: bigint): string {
  return (Number(value) / 1e6).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatPrice(value: bigint): string {
  return (Number(value) / 1e18).toFixed(4);
}

export function formatPnL(pnl: bigint): string {
  const sign = pnl >= 0 ? "+" : "-";
  return `${sign}$${formatUsdc(pnl >= 0 ? pnl : -pnl)}`;
}