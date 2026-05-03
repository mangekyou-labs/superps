// Solana program configuration — reads from environment
export const PROGRAM_ID = process.env.NEXT_PUBLIC_PROGRAM_ID || "AepMmqypMJoqb5EMck73Gcvc19PRzVeNAe1iEEXMsvaT";
export const CLUSTER: "mainnet" | "devnet" | "testnet" =
  (process.env.NEXT_PUBLIC_SOLANA_CLUSTER as "mainnet" | "devnet" | "testnet") || "devnet";
export const HELIUS_RPC =
  process.env.NEXT_PUBLIC_HELIUS_RPC || "https://api.devnet.solana.com";
export const INFERENCE_FEE_LAMPORTS = 10_000_000; // 0.01 SOL

// PDA seeds (must match Rust program)
export const PDA_SEEDS = {
  config: "config",
  agent: "agent",
  memory: "memory",
  request: "request",
  inference: "inference",
  arena: "arena",
} as const;
