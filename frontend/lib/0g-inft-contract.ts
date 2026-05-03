// ERC-7857 iNFT contract addresses on 0G Galileo Testnet (chain 16602)
// Deployed via Cannes2026 contracts/scripts/deploy-superps.ts

import { createPublicClient, http } from "viem";
import { ZERO_G_TESTNET } from "./0g-config";

// Deployed contract addresses
export const SUPERPS_AGENTS_ADDRESS = "0xC977ABf5F9c529C39dac9306998eC130439150c0" as const;
export const MOCK_VERIFIER_ADDRESS = "0x999F07992E85C911b45e2DFfB6A56809dB1bEeb9" as const;

// AgentProfile struct (mirrors Solidity AgentProfile)
export interface AgentProfile {
  botId: string;
  domainTags: string;
  serviceOfferings: string;
  createdAt: bigint;
  updatedAt: bigint;
  cronSchedule: string;
  cronPrompt: string;
  cronEnabled: boolean;
  executor: string;
  lastExecution: bigint;
  executionCount: bigint;
  x402Wallet: string;
}

// IntelligentData (ERC-7857)
export interface IntelligentData {
  dataDescription: string; // e.g. "0g://storage/0x<rootHash>"
  dataHash: `0x${string}`;
}

// ABI for SuperpsAgents — ERC-721 + agent registry + cron + x402
export const SUPERPS_AGENTS_ABI = [
  // ERC-721 base
  {
    inputs: [{ internalType: "uint256", name: "tokenId", type: "uint256" }],
    name: "ownerOf",
    outputs: [{ internalType: "address", name: "", type: "address" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [{ internalType: "address", name: "to", type: "address" }],
    name: "balanceOf",
    outputs: [{ internalType: "uint256", name: "", type: "uint256" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [],
    name: "totalMinted",
    outputs: [{ internalType: "uint256", name: "", type: "uint256" }],
    stateMutability: "view",
    type: "function",
  },
  // ERC-721 metadata
  {
    inputs: [{ internalType: "uint256", name: "tokenId", type: "uint256" }],
    name: "tokenURI",
    outputs: [{ internalType: "string", name: "", type: "string" }],
    stateMutability: "view",
    type: "function",
  },
  // ERC-7857 data
  {
    inputs: [{ internalType: "uint256", name: "tokenId", type: "uint256" }],
    name: "intelligentDatasOf",
    outputs: [
      {
        components: [
          { internalType: "string", name: "dataDescription", type: "string" },
          { internalType: "bytes32", name: "dataHash", type: "bytes32" },
        ],
        internalType: "struct IntelligentData[]",
        name: "",
        type: "tuple[]",
      },
    ],
    stateMutability: "view",
    type: "function",
  },
  // Authorization
  {
    inputs: [
      { internalType: "uint256", name: "tokenId", type: "uint256" },
      { internalType: "address", name: "user", type: "address" },
    ],
    name: "authorizeUsage",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [
      { internalType: "uint256", name: "tokenId", type: "uint256" },
      { internalType: "address", name: "user", type: "address" },
    ],
    name: "isAuthorized",
    outputs: [{ internalType: "bool", name: "", type: "bool" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [
      { internalType: "uint256", name: "tokenId", type: "uint256" },
      { internalType: "address", name: "user", type: "address" },
    ],
    name: "revokeAuthorization",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
  // Agent profile
  {
    inputs: [{ internalType: "uint256", name: "tokenId", type: "uint256" }],
    name: "getAgentProfile",
    outputs: [
      {
        components: [
          { internalType: "string", name: "botId", type: "string" },
          { internalType: "string", name: "domainTags", type: "string" },
          { internalType: "string", name: "serviceOfferings", type: "string" },
          { internalType: "uint256", name: "createdAt", type: "uint256" },
          { internalType: "uint256", name: "updatedAt", type: "uint256" },
          { internalType: "string", name: "cronSchedule", type: "string" },
          { internalType: "string", name: "cronPrompt", type: "string" },
          { internalType: "bool", name: "cronEnabled", type: "bool" },
          { internalType: "address", name: "executor", type: "address" },
          { internalType: "uint256", name: "lastExecution", type: "uint256" },
          { internalType: "uint256", name: "executionCount", type: "uint256" },
          { internalType: "address", name: "x402Wallet", type: "address" },
        ],
        internalType: "struct AgentProfile",
        name: "",
        type: "tuple",
      },
    ],
    stateMutability: "view",
    type: "function",
  },
  // Minting
  {
    inputs: [
      { internalType: "address", name: "to", type: "address" },
      { internalType: "string", name: "botId", type: "string" },
      { internalType: "string", name: "domainTags", type: "string" },
      { internalType: "string", name: "serviceOfferings", type: "string" },
      {
        components: [
          { internalType: "string", name: "dataDescription", type: "string" },
          { internalType: "bytes32", name: "dataHash", type: "bytes32" },
        ],
        internalType: "struct IntelligentData[]",
        name: "iDatas",
        type: "tuple[]",
      },
    ],
    name: "mintAgent",
    outputs: [{ internalType: "uint256", name: "", type: "uint256" }],
    stateMutability: "nonpayable",
    type: "function",
  },
  // Cron
  {
    inputs: [
      { internalType: "uint256", name: "tokenId", type: "uint256" },
      { internalType: "string", name: "schedule", type: "string" },
      { internalType: "string", name: "prompt", type: "string" },
    ],
    name: "setCronConfig",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [
      { internalType: "uint256", name: "tokenId", type: "uint256" },
      { internalType: "bool", name: "enabled", type: "bool" },
    ],
    name: "toggleCron",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [{ internalType: "uint256", name: "tokenId", type: "uint256" }],
    name: "recordExecution",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [
      { internalType: "uint256", name: "tokenId", type: "uint256" },
      { internalType: "address", name: "_executor", type: "address" },
    ],
    name: "setExecutor",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
  // x402
  {
    inputs: [
      { internalType: "uint256", name: "tokenId", type: "uint256" },
      { internalType: "address", name: "wallet", type: "address" },
    ],
    name: "setX402Wallet",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [{ internalType: "uint256", name: "tokenId", type: "uint256" }],
    name: "getX402Endpoints",
    outputs: [{ internalType: "string[]", name: "", type: "string[]" }],
    stateMutability: "view",
    type: "function",
  },
  // Events
  {
    anonymous: false,
    inputs: [
      { indexed: true, internalType: "uint256", name: "tokenId", type: "uint256" },
      { indexed: true, internalType: "address", name: "owner", type: "address" },
      { indexed: false, internalType: "string", name: "botId", type: "string" },
    ],
    name: "AgentMinted",
    type: "event",
  },
  {
    anonymous: false,
    inputs: [
      { indexed: true, internalType: "uint256", name: "tokenId", type: "uint256" },
      { indexed: false, internalType: "string", name: "schedule", type: "string" },
      { indexed: false, internalType: "string", name: "prompt", type: "string" },
    ],
    name: "CronConfigured",
    type: "event",
  },
  {
    anonymous: false,
    inputs: [
      { indexed: true, internalType: "uint256", name: "tokenId", type: "uint256" },
      { indexed: false, internalType: "bool", name: "enabled", type: "bool" },
    ],
    name: "CronToggled",
    type: "event",
  },
  {
    anonymous: false,
    inputs: [
      { indexed: true, internalType: "address", name: "from", type: "address" },
      { indexed: true, internalType: "address", name: "to", type: "address" },
      { indexed: true, internalType: "uint256", name: "tokenId", type: "uint256" },
    ],
    name: "Authorization",
    type: "event",
  },
  {
    anonymous: false,
    inputs: [
      { indexed: true, internalType: "uint256", name: "tokenId", type: "uint256" },
      { indexed: false, internalType: "uint256", name: "executionCount", type: "uint256" },
    ],
    name: "CronExecuted",
    type: "event",
  },
] as const;

// Public client for on-chain reads
export const zeroGPublicClient = createPublicClient({
  chain: ZERO_G_TESTNET,
  transport: http("https://evmrpc-testnet.0g.ai"),
});

// Explorer URL helper
export function format0GExplorerLink(type: "tx" | "address" | "token", hash: string): string {
  return `https://chainscan-galileo.0g.ai/${type}/${hash}`;
}
