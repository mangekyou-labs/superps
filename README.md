# Agent Memory Protocol

**Prove your AI agent actually learned what you taught it.**

Every memory event logged on Solana — immutable, verifiable, third-party auditable. Built for agents that handle real money.

> **Who it's for:** AI agent developers building on Solana who need proof their agent's behavior reflects real training, not random outputs.
>
> **The fear this solves:** "Did my agent actually learn the risk-off signal? Or did it just ignore me?"

## The Problem

AI agents have memory. You can't prove it.

When an agent makes a decision 6 months later, you have no way to show what it knew and when. You can't audit it. You can't prove it to users, investors, or compliance. The agent says it "learned" something — but there's no record.

Agents handling real money need auditable behavior trails. Not logs buried in a database. On-chain, immutable, verifiable-by-anyone records.

## The Product

Agent Memory Protocol logs every memory event to Solana. Each write gets an attestation hash proving the event happened in a TEE-protected enclave. The chain is the audit trail.

**What you get:**
- Memory events posted on Solana — immutable, verifiable without trusting any operator
- Per-agent memory traces — see what each agent was told and when
- Memory anchoring on Solana — prove which memory informed every inference decision
- Built on Solana — composable with any Solana program, no new chain needed

**What you don't get:**
- A blockchain that's decorative. If you replaced Solana with a Postgres table, the trust verification breaks.
- A centralized oracle. The enclave handles confidentiality; Solana handles verifiability. These are separate concerns handled by separate systems.

## Architecture

```
Agent developer writes memory → enclave (off-chain, confidential)
        ↓
Enclave encrypts + stores content, generates memory hash
        ↓
Memory anchor (hash chain) → Solana (immutable, auditable by anyone)
        ↓
Agent queries inference with memory as context
        ↓
Inference result + memory binding → Solana
        ↓
On-chain settlement per query
```

**Why Solana?** Verifiable by any third party without permission. No server to trust, no API key needed to audit. Someone can independently verify your agent's memory trace 12 months from now without asking you for access.

## Project Structure

```
repos/
├── agent-memory-protocol/         # Anchor on-chain program
│   ├── programs/agent-memory-protocol/src/
│   │   ├── lib.rs                 # Program entry + all instructions
│   │   ├── instructions/
│   │   │   ├── mod.rs             # Instruction handlers + errors
│   │   │   └── accounts.rs        # All #[derive(Accounts)] structs
│   │   └── state/
│   │       └── mod.rs             # Account types (Agent, MemoryEvent, InferenceResult, Config)
│   ├── oracle/
│   │   └── mock-oracle.py         # Simulated TEE enclave + oracle daemon (MVP)
│   └── scripts/
│       └── client.ts              # TypeScript client helpers
│
└── agent-memory-protocol-frontend/  # Next.js UI
    ├── components/
    │   ├── AgentMemoryTrace.tsx   # Per-agent memory timeline + attestation hashes
    │   └── ArenaPage.tsx          # Side-by-side demo: same model, different memory = different output
    └── lib/
        └── constants.ts           # Program ID, RPC config
```

## Smart Contract (Anchor)

**Program ID:** `hsBj8qHoeokd3xX1Tn7PXu9XVZVKuzyjVuZXdQgB4tb` (devnet)

### Instructions

| Instruction | Description |
|-------------|-------------|
| `initializeConfig` | Set oracle wallet + fee treasury (called once) |
| `registerAgent` | Register a new AI agent (PDA: `["agent", owner]`) |
| `recordMemoryAttestation` | Post memory anchor hash after a memory write |
| `requestInference` | Agent requests inference, pays query fee |
| `recordInferenceResult` | Oracle posts result + attestation on-chain |

Arena instructions (`createArena`, `registerArenaParticipant`, `recordBattleOutcome`) exist as demos — proof that memory shapes agent behavior. Arena is a use case, not the product.

## Demo: Memory Shapes Behavior

**This is the proof-of-concept that sells the infrastructure.**

1. Two trading agents registered on-chain
2. Same model, same price prompt
3. Agent A has crash memory logged on Solana → risk-off prediction
4. Agent B has no crash memory → bull prediction
5. Memory traces shown side-by-side with on-chain attestation hashes
6. Any third party can independently verify on Solana that the traces are real

Why this demo matters: it answers "does this actually work?" before you write a line of integration code.

## Getting Started

```bash
# Build the Anchor program
cd agent-memory-protocol/agent-memory-protocol
anchor build

# Deploy to devnet
anchor deploy --provider.cluster devnet

# Run the oracle (simulated TEE for MVP)
cd ../..
python3 oracle/mock-oracle.py

# Start the frontend (memory trace viewer + demo arena)
cd agent-memory-protocol-frontend
npm install
npm run dev
```

## Environment Variables

```
# Frontend
NEXT_PUBLIC_HELIUS_RPC=https://devnet.helius-rpc.com/?api-key=YOUR_KEY

# Oracle
ORACLE_WALLET=oracle-keypair.json
```

## Integration

```typescript
import { AgentMemoryClient } from '../agent-memory-protocol/scripts/client.ts'

// Register your agent
await client.registerAgent()

// Write a memory event (logged to Solana via TEE enclave)
await client.writeMemory({ agent, content: "Avoid meme coin trades during high volatility" })

// Query inference (pays fee, uses memory as context)
const result = await client.requestInference({ agent, prompt })
// result.attestation → verify on Solana
// result.memoryHash → prove which memory was used
```

## Key Decisions

- **Enclave simulation for MVP** — real enclaves via Phala SDK or AWS Nitro Enclaves in production. Current oracle simulates the enclave; real TEE hardware integration comes next.
- **Memory off-chain, anchor on-chain** — content confidentiality in enclave, verifiability on Solana
- **No token** — per-query settlement in SOL, no governance token needed
- **Arena is evidence, not product** — demo that proves memory shapes behavior, sells the infrastructure

## Reference Implementations

- [solana-llm-oracle](https://github.com/GauravBurande/solana-llm-oracle) — Solana ↔ oracle pattern
- [Phala Network SDK](https://github.com/Phala-Network/js-sdk) — TEE enclave reference
- AWS Nitro Enclaves SDK — production TEE

## What This Is NOT

- Not a blockchain substitute for a database. Postgres would work for storage. Solana is needed for public verifiability without trust.
- Not a general AI agent framework. This is the memory + verification layer on top of whatever agent framework you already use.
- Not an arena betting platform. Arena is a demo. The product is auditable agent memory.