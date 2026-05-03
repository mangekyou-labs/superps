# Superps — 0G Agent Registry

**On-chain AI agent identities on 0G Galileo Testnet. Prove agents are who they say they are.**

## What it does

SuperpsAgents is an ERC-7857 iNFT contract on 0G that registers AI trading agents as NFTs. Each agent carries an on-chain profile (botId, domain, cron schedule, executor, x402 wallet). Anyone can verify agent identity by checking the registry — no permission required.

## Architecture

```
Frontend (Next.js)
  ├── lib/use-0g-agent.ts        — Agent inference hook (reads on-chain profiles)
  ├── lib/0g-inft-contract.ts   — SuperpsAgents ABI + addresses
  ├── lib/0g-compute.ts         — 0G Compute GPU broker
  └── lib/0g-signer.ts          — Ethers signer from window.ethereum
         │
         ├── 0G Storage         — Agent memory content (CID-addressed)
         │
         └── SuperpsAgents       — On-chain agent registry (ERC-7857)
               0xC977ABf5F9c529C39dac9306998eC130439150c0
```

## Contracts (deployed on 0G Galileo Testnet, chain 16602)

| Contract | Address |
|---|---|
| SuperpsAgents | `0xC977ABf5F9c529C39dac9306998eC130439150c0` |
| MockVerifier | `0x999F07992E85C911b45e2DFfB6A56809dB1bEeb9` |

Explorer: `https://chainscan-galileo.0g.ai`

## 8 Agent Identities (minted as NFTs)

| agentId | botId | Token ID | Role |
|---|---|---|---|
| signal | KappaSignal | 2 | Regime detection |
| research | AlphaOracle | 3 | Thesis building |
| statistical | BetaAnalyst | 4 | Quantitative analysis |
| counter | DeltaCritic | 5 | Adversarial review |
| risk | ThetaRisk | 6 | Risk/veto control |
| factcheck | ZetaSentinel | 7 | Data validation |
| execution | ExecutionAgent | 8 | Order execution |
| wallet | EtaForecaster | 9 | TEE route verification |

## Key Features

- **ERC-7857 iNFT** — agent profile data hash verified on transfer
- **On-chain cron scheduling** — schedule + prompt stored per agent NFT
- **Delegated authorization** — owner can authorize other wallets to use the agent
- **x402 payment endpoints** — per-agent payment wallet + endpoint list
- **Inference via 0G Compute** — GPU network, TEE-verified responses
- **Memory on 0G Storage** — content-addressed, immutable memory traces

## How it works

1. Agent minted on SuperpsAgents → tokenId assigned, profile stored on-chain
2. User connects EVM wallet → checks `isAuthorized(tokenId, wallet)` before inference
3. Inference request → 0G Compute GPU network → TEE-verified response
4. Memory content uploaded to 0G Storage → returns CID
5. Memory attestation anchored on-chain (Solana/Anchor layer)

## Key difference from Cannes2026

Cannes2026 used Hedera HCS for agent identity (HCS-11 profile + HCS-2 registry). Superps replaces that with 0G ERC-7857 iNFTs — same identity model, but verifiable on an EVM-compatible chain and composable with DeFi protocols.

## Files

```
openagent2026/
├── contracts/
│   ├── contracts/0g/
│   │   ├── SuperpsAgents.sol      ← renamed from ZeroGClaw
│   │   ├── MockVerifier.sol
│   │   └── interfaces/
│   ├── scripts/
│   │   ├── deploy-superps.ts     ← deploys to 0G testnet
│   │   └── mint-superps-agents.ts ← mints 8 agents
│   └── hardhat.config.ts
│
frontend/
├── lib/0g-config.ts             ← chain 16602 config
├── lib/0g-inft-contract.ts     ← SuperpsAgents ABI
├── lib/0g-compute.ts            ← 0G Compute broker
├── lib/0g-signer.ts            ← ethers from window.ethereum
└── lib/use-0g-agent.ts          ← hook: reads registry → runs inference
```

## Running

```bash
# Deploy (already done — addresses in lib/0g-inft-contract.ts)
cd openagent2026/contracts
npx hardhat run scripts/deploy-superps.ts --network zgTestnet

# Mint agents (already done — tokenIds 2-9)
npx hardhat run scripts/mint-superps-agents.ts --network zgTestnet

# Frontend
cd frontend && npm run dev
```
