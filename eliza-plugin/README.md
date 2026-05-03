# @agent-memory-protocol/eliza-plugin

Add provable memory to any Eliza agent on Solana. Every memory write gets anchored on-chain — verifiable by anyone, no trust in the operator required.

## Install

```bash
npm install @agent-memory-protocol/eliza-plugin
```

## Quick Start

```typescript
import { AgentMemoryPlugin } from "@agent-memory-protocol/eliza-plugin";
import { connection, wallet } from "./wallet-setup";

const memoryPlugin = new AgentMemoryPlugin({
  connection,
  wallet,
  programId: new PublicKey("AepMmqypMJoqb5EMck73Gcvc19PRzVeNAe1iEEXMsvaT"),
});

// Register the agent identity on-chain
await memoryPlugin.start();
await memoryPlugin.registerAgent("my-trading-agent-v1");

// Write memory — anchored on Solana automatically
await memoryPlugin.writeMemory(
  "Avoid meme coin trades during high volatility",
  "context"
);

// Request inference with memory context bound on-chain
const { requestId } = await memoryPlugin.requestInference(
  "Should I rotate 1000 USDC into that new token?"
);
```

## What Gets Anchored

| Action | On-Chain Record |
|--------|-----------------|
| `writeMemory()` | MemoryEvent with content_hash, prior_hash, ipfs_cid, memory anchor hash |
| `requestInference()` | InferenceRequest PDA with prompt_hash, memory_slot, request_id |
| Oracle callback | InferenceResult with result, memory_hash, attestation_hash |

## What Stays Off-Chain

- Raw memory content (confidential, stored in enclave/IPFS)
- Enclave keys (never leave the hardware)

## Architecture

```
Eliza agent → writeMemory() → enclave encrypts → IPFS stores
                                        ↓
                              memory anchor hash → Solana (immutable)
                                        ↓
                          Inference request → memory slot bound on-chain
                                        ↓
                          Oracle callback → result + attestation receipt
```

## API

### `AgentMemoryPlugin`

#### `start()`
Find or locate the agent PDA. Sync memory count from chain.

#### `registerAgent(name?)`
Register this wallet as an agent on Solana. Idempotent. Uses PDA `["agent", owner]`.

#### `writeMemory(content, eventType?, metadata?)`
Write a memory event and anchor it on Solana.
- `content`: The memory text
- `eventType`: `"episodic"` | `"context"` | `"result"` (default: `"context"`)
- `metadata.ipfsCid`: If content is stored off-chain
- Returns: `{ slot, contentHash, priorHash, ipfsCid, signature }`

#### `requestInference(prompt)`
Request inference with current memory slot bound on-chain.
- Returns: `{ requestId, signature }`

#### `getRecentMemories(count?)`
Fetch recent memory metadata from chain as Eliza Memory objects.

## Program ID

**Devnet:** `AepMmqypMJoqb5EMck73Gcvc19PRzVeNAe1iEEXMsvaT`

For mainnet deployment, deploy the Anchor program and update the `programId` in config.

## TEE Note

This plugin currently uses simulated enclave behavior for the memory anchor. For production attestation, integrate with [Phala Network's dstack SDK](https://docs.phala.com/developer-tools/python-sdk) to add real TDX/SGX hardware attestation.

## License

ISC