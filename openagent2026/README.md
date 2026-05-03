# SuperpsAgents — 0G Agent Registry

**On-chain AI agent identities on 0G Galileo Testnet. Prove agents are who they say they are.**

ERC-7857 iNFT contract that registers AI trading agents as NFTs. Each agent carries an on-chain profile (botId, domain, cron schedule, executor, x402 wallet). Anyone can verify agent identity — no permission required.

## Contracts (deployed on 0G Galileo Testnet, chain 16602)

| Contract | Address |
|---|---|
| SuperpsAgents | `0xC977ABf5F9c529C39dac9306998eC130439150c0` |
| MockVerifier | `0x999F07992E85C911b45e2DFfB6A56809dB1bEeb9` |

Explorer: `https://chainscan-galileo.0g.ai`

## 8 Agent Identities (minted as NFTs, tokenIds 2–9)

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

## Architecture

```
openagent2026/
├── contracts/
│   ├── contracts/0g/
│   │   ├── SuperpsAgents.sol      — ERC-7857 iNFT contract
│   │   ├── MockVerifier.sol
│   │   └── interfaces/
│   ├── scripts/
│   │   ├── deploy-superps.ts      — Deploy to 0G testnet
│   │   └── mint-superps-agents.ts — Mint all 8 agents
│   └── hardhat.config.ts

frontend/                     ← Next.js UI (root level)
├── lib/0g-config.ts          — chain 16602 config
├── lib/0g-inft-contract.ts   — SuperpsAgents ABI
├── lib/0g-compute.ts         — 0G Compute broker
├── lib/0g-signer.ts          — ethers from window.ethereum
└── lib/use-0g-agent.ts        — hook: reads registry → runs inference
```

## Key Features

- **ERC-7857 iNFT** — agent profile data hash verified on transfer
- **On-chain cron scheduling** — schedule + prompt stored per agent NFT
- **Delegated authorization** — owner can authorize other wallets to use the agent
- **x402 payment endpoints** — per-agent payment wallet + endpoint list
- **Inference via 0G Compute** — GPU network, TEE-verified responses
- **Memory on 0G Storage** — content-addressed, immutable memory traces

## Deploy

Already deployed. Addresses in `frontend/lib/0g-inft-contract.ts`.

If re-deploying:

```bash
cd openagent2026/contracts
npx hardhat run scripts/deploy-superps.ts --network zgTestnet
npx hardhat run scripts/mint-superps-agents.ts --network zgTestnet
```