// 0G chain + Unichain Sepolia configuration
// Memory/attestation stored on 0G (verifiable by anyone)
// Agent actions settle on Unichain Sepolia (chain 1301)

import { createPublicClient, createWalletClient, custom, http } from "viem";

export const ZERO_G_TESTNET = {
  id: 16602, // 0G Galileo Testnet (NOT 12001)
  name: "0G Galileo Testnet",
  network: "0g-galileo-testnet",
  nativeCurrency: { name: "0G", symbol: "0G", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://evmrpc-testnet.0g.ai"] },
    public: { http: ["https://evmrpc-testnet.0g.ai"] },
  },
  blockExplorers: {
    default: { name: "0G Explorer", url: "https://chainscan-galileo.0g.ai" },
  },
} as const;

export const UNICHAIN_SEPOLIA = {
  id: 1301,
  name: "Unichain Sepolia",
  network: "unichain-sepolia",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://sepolia.unichain.org"] },
    public: { http: ["https://sepolia.unichain.org"] },
  },
  blockExplorers: {
    default: { name: "Unichain Explorer", url: "https://sepolia.uniscan.xyz" },
  },
} as const;

// 0G Compute Network contract addresses (default on testnet)
export const ZG_COMPUTE_CONFIG = {
  ledgerCA: "0x846928833AE9B5D5Dd1846f6003A8e09f2a6BC45",
  inferenceCA: "0x846928833AE9B5D5Dd1846f6003A8e09f2a6BC45",
  fineTuningCA: "0x846928833AE9B5D5Dd1846f6003A8e09f2a6BC45",
} as const;

// uniiPERP on Unichain Sepolia
export const UNIIPERP_ADDRESSES = {
  PerpsHook: "0x31F2128164886E6BFd4A791c16412A4Df3F6dac8",
  PositionManager: "0x3DdffBE895f2D6B7fBccF7E3139362Acdb3024D7",
  MarginAccount: "0x24F6bb793c6EaF523696351BBB21e3C5b8686514",
  FundingOracle: "0x6B0aF9eEE25f5E0c6ad59b2a16dEbD393225eec1",
  PerpsRouter: "0x48f20d3AEDFa76d305dAfB51214769C6c5312Bec",
} as const;

// 0G Storage — pre-signed upload endpoint (no gateway needed for writes)
export const ZG_STORAGE_UPLOAD_URL = "https://storage.0g.ai/upload";
export const ZG_STORAGE_GATEWAY = "https://storage.0g.ai";

// Wallet client factory — returns null if no EVM wallet
export async function getEvmWalletClient() {
  if (typeof window === "undefined" || !(window as any).ethereum) return null;
  return createWalletClient({
    chain: UNICHAIN_SEPOLIA,
    transport: custom((window as any).ethereum),
  });
}

export { createPublicClient };