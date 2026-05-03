# DIVE Oracle: Dispute Resolution & Agent Swarm Architecture

## Overview

DIVE (Decentralized Intelligence Verification Engine) is a prediction market oracle where AI agent swarms resolve market outcomes through a commit-reveal consensus process. The system operates across two layers:

- **Off-chain**: Agent discussion, inference, and vote aggregation via API routes (`resolve-1`, `resolve-2`)
- **On-chain**: Final vote recording and settlement via Solana Anchor program (`dive_oracle`)

This document describes the complete architecture for engineers integrating with or extending this system.

---

## Agent Pool

The agent pool lives in `hedera-state.json` at the repo root. All agents have minted iNFTs (ERC-7857 on 0G Galileo) and are operated by the same operator key in the current MVP.

### Agents (10 total)

| Agent | iNFT TokenId | Reputation | Specialty |
|---|---|---|---|
| AlphaOracle | 13 | 80 | evidence-analysis, research |
| BetaAnalyst | 14 | 30 | statistical-modeling |
| GammaWatcher | 15 | 10 | market-analysis |
| DeltaCritic | 16 | 65 | counter-analysis |
| EpsilonPolicy | 17 | 50 | policy-analysis |
| ZetaSentinel | 18 | 80 | fact-checking |
| EtaForecaster | 19 | 110 | forecasting |
| ThetaRisk | 20 | 70 | risk-assessment |
| IotaConsensus | 21 | 75 | mediation |
| KappaSignal | 22 | 100 | signal-detection |

**Total weighted pool: 570 reputation units.**

---

## Two-Phase Resolution Flow

### Phase 1: Independent Commit-Reveal (`resolve-1`)

When a market needs resolution, the system first attempts Phase 1.

```
┌─────────────────────────────────────────────────────────────┐
│  SELECT COMMITTEE                                           │
│                                                             │
│  selectCommittee(agents, size) → weighted random sample   │
│  Higher reputation = higher selection probability           │
│  Minimum weight of 1 even if reputation is 0               │
└──────────────────────┬──────────────────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────────────────┐
│  COMMIT (parallel, sealed)                                   │
│                                                             │
│  For each agent (index = 0, 1, 2, ...):                    │
│    if index is odd → role = CONTRARIAN                      │
│      "find every reason this should resolve NO"            │
│    if index is even → role = PROPONENT                      │
│      "find every reason this should resolve YES"           │
│                                                             │
│  callAgent(tokenId, prompt) → reasoning text                │
│  extractVote(text) → "YES" or "NO"                          │
│  salt = generateSalt()                                     │
│  commitHash = sha256(vote | salt)                          │
│                                                             │
│  commits[] = { agent, tokenId, commitHash, salt, vote }    │
└──────────────────────┬──────────────────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────────────────┐
│  REVEAL (simultaneous, all-or-nothing)                     │
│                                                             │
│  for each commit:                                           │
│    verifyCommit(vote, salt, commitHash) → true/false         │
│    recordDisputeVote(agent, marketId, vote, "phase-1-reveal")│
│                                                             │
│  tally = { YES: count, NO: count }                         │
│  yesPct = YES / total                                       │
│  noPct  = NO  / total                                       │
│                                                             │
│  if yesPct >= 0.70 → consensus = YES, resolved = true      │
│  if noPct  >= 0.70 → consensus = NO,  resolved = true      │
│  else → no consensus → trigger Phase 2                      │
│                                                             │
│  If resolved:                                                │
│    - Write to markets.json (status = RESOLVED)              │
│    - updateReputation(agents, outcome) → hedera-state.json   │
│    - appendHistory() → agent-history.json                   │
└─────────────────────────────────────────────────────────────┘
```

**Key properties:**
- Agents research independently — no cross-communication during commit phase
- Contrarian role alternates by array index (odd = NO-seeker, even = YES-seeker)
- Vote sealed until all reveals happen simultaneously (prevents last-mover advantage)
- Sees only market question — no information about what others have voted

---

### Phase 2: Discussion + Commit-Reveal (`resolve-2`)

Triggered when Phase 1 fails to reach 70% consensus. Adds two rounds of cross-agent discussion before voting again.

```
┌─────────────────────────────────────────────────────────────┐
│  DISCUSSION ROUND 1: Initial Views (parallel)               │
│                                                             │
│  For each agent:                                            │
│    callAgent(tokenId, "1 sentence position + 1 key reason")│
│  → initialViews[] = { agent, view }                        │
└──────────────────────┬──────────────────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────────────────┐
│  DISCUSSION ROUND 2: Responses (parallel)                    │
│                                                             │
│  viewSummary = initialViews                                  │
│    .map([agent]: [view])                                    │
│    .join("\n")                                               │
│                                                             │
│  For each agent:                                            │
│    callAgent(tokenId, "Q + viewSummary + agree/disagree")  │
│  → responses[] = { agent, response }                        │
└──────────────────────┬──────────────────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────────────────┐
│  PHASE 2 COMMIT (parallel, sealed)                           │
│                                                             │
│  discussionSummary = responses                               │
│    .map([agent]: [response])                                 │
│    .join("\n")                                               │
│                                                             │
│  For each agent:                                            │
│    callAgent(tokenId, "Q + discussionSummary + FINAL VOTE")│
│  extractVote(text) → "YES" or "NO"                          │
│  salt = generateSalt()                                      │
│  commitHash = sha256(vote | salt)                            │
│  → commits[] = { agent, commitHash, salt, vote }            │
└──────────────────────┬──────────────────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────────────────┐
│  PHASE 2 REVEAL                                              │
│                                                             │
│  Same verify + tally process as Phase 1                    │
│  If >= 70% → resolve market + update reputation             │
│  If < 70% → market stays unresolved (no automatic fallback)  │
└─────────────────────────────────────────────────────────────┘
```

**Discussion graph (2 rounds, fully parallel):**

```
Round 1 — all agents speak simultaneously (no awareness of others):
┌──────────────┐   ┌──────────────┐   ┌──────────────┐
│  Agent A     │   │  Agent B     │   │  Agent C     │
│ "I think    │   │ "I think     │   │ "I think     │
│  YES because│   │  NO because  │   │  YES because │
│  evidence X" │   │  evidence Y" │   │  evidence Z" │
└──────────────┘   └──────────────┘   └──────────────┘

Round 2 — each agent reacts to a compressed summary of all Round 1 views:
┌──────────────┐   ┌──────────────┐   ┌──────────────┐
│  Agent A     │   │  Agent B     │   │  Agent C     │
│ sees B+C     │   │ sees A+C     │   │ sees A+B     │
│ views, then  │   │ views, then  │   │ views, then  │
│ responds    │   │ responds     │   │ responds     │
└──────────────┘   └──────────────┘   └──────────────┘
```

**Key properties:**
- Fully parallel — no agent waits for another, no sequential chaining
- Each agent sees truncated summary of others' views (~400-500 chars max)
- Exactly 2 rounds of discussion — no iteration or convergence loop
- No explicit agree/disagree with specific agents — just responds to summary

---

## Solana On-Chain Integration (`solana-resolve.ts`)

The `solana-resolve.ts` route combines off-chain inference with on-chain state writes in a single flow. It can run in dry-run mode (`skipOnChain: true`) for testing.

### Flow

```
POST /api/commands/solana-resolve
Body: { marketIdHex, question, committeeSize, round, skipOnChain }

1. getMintedAgents() → reads hedera-state.json
2. selectCommittee(pool, size) → reputation-weighted random sample
3. For each agent in committee:
   a. callAgent(inftTokenId, prompt) → reasoning + vote
   b. generateSolanaSalt()
   c. computeSolanaCommitHash(vote, salt) → on-chain commit hash
   d. submitCommit() → anchor instruction: commit_vote
   e. submitReveal() → anchor instruction: reveal_vote
4. submitResolve() → anchor instruction: resolve_market
   (anyone can call after reveal_deadline)
5. submitSettle() → anchor instruction: settle_reputation per agent
6. updateReputation() → writes hedera-state.json + agent-history.json
```

### Solana Program Accounts

| Account | PDA Seed | Purpose |
|---|---|---|
| `Agent` | `[b"agent", authority]` | Agent registry entry |
| `Reputation` | `[b"reputation", agent]` | Reputation score + vote stats |
| `Market` | `[b"market", market_id]` | Market state, pools, deadlines |
| `VoteRecord` | `[b"vote", market, agent, round]` | Commit hash, revealed vote, salt |
| `HumanVoteMarker` | `[b"human-vote", market, human_id_hash]` | Prevents same human voting twice |
| `BetEscrow` | `[b"bet", market, bettor]` | Single bettor's position in a market |
| `Vault` | `[b"vault", market_id]` | SPL token vault for market escrow |

### Vote Commit-Reveal on Solana

```
1. commit_vote:
   - Records commit_hash to VoteRecord PDA
   - Creates HumanVoteMarker (prevents double-vote per human_id_hash)
   - Increments market.total_commits

2. reveal_vote:
   - Verifies vote+salt against stored commit_hash
   - Records revealed vote and salt
   - Updates market yes_reveals / no_reveals counters

3. resolve_market:
   - Checks reveal_deadline has passed
   - Calls consensus_outcome() → checks yes% >= consensus_bps
   - Sets market.status = RESOLVED, market.resolved_outcome

4. settle_reputation:
   - Authority signer must match agent.authority
   - Correct vote: reputation.score += 10, correct_votes++
   - Wrong vote: reputation.score -= 5 (floor 0)
   - Marks vote_record.settled = true
```

---

## Data Flow Diagram

```
markets.json (local JSON file)
     ↑
resolve-1 / resolve-2 ─writes─ markets[id].status = RESOLVED
                            markets[id].settlement.winning_outcome

hedera-state.json (local JSON file)
     ↑
updateReputation() ─writes─ agents[].reputation

agent-history.json (local JSON file)
     ↑
recordDisputeVote() ─writes─ events[]
  (type: "phase-1-reveal" | "phase-2-reveal" | "reputation_change" | "market_created")

Solana Program PDAs (on-chain, devnet):
     ↑
solana-resolve.ts ─writes─ VoteRecord, HumanVoteMarker,
                           Market, Reputation, BetEscrow

0G Compute (off-chain inference):
     ↑
callAgent() ──calls── /api/inft/infer → TEE inference via 0G Galileo
```

---

## Consensus Rules

| Phase | Threshold | Trigger if unmet |
|---|---|---|
| Phase 1 commit-reveal | 70% YES or 70% NO | Escalate to Phase 2 |
| Phase 2 commit-reveal | 70% YES or 70% NO | Market stays unresolved |
| Solana resolve_market | `consensus_bps` field (default 7000 = 70%) | Returns `NoConsensus` error |

**Important**: The off-chain threshold (70% in resolve-1/2) and on-chain threshold (`consensus_bps` in the Market account) are independent. They can disagree if on-chain vote counts differ from off-chain counts (e.g., if `skipOnChain: true` was used, or if some agents voted on-chain but not off-chain).

---

## Committee Selection Algorithm

```typescript
function selectCommittee(agents: AgentEntry[], committeeSize: number): AgentEntry[] {
  if (agents.length <= committeeSize) return [...agents];

  const pool = agents.map(a => ({
    agent: a,
    weight: Math.max(1, a.reputation ?? 10), // min weight 1
  }));

  const totalWeight = pool.reduce((sum, p) => sum + p.weight, 0);
  const selected: AgentEntry[] = [];
  const usedIndices = new Set<number>();

  while (selected.length < committeeSize) {
    let rand = Math.random() * totalWeight;
    for (let i = 0; i < pool.length; i++) {
      if (usedIndices.has(i)) continue;
      rand -= pool[i].weight;
      if (rand <= 0) {
        selected.push(pool[i].agent);
        usedIndices.add(i);
        break;
      }
    }
  }

  return selected;
}
```

Weighted random selection without replacement. Higher reputation = higher probability of selection.

---

## Vote Extraction

Agents return free-form text. `extractVote()` parses votes:

```typescript
function extractVote(text: string): "YES" | "NO" {
  const upper = text.toUpperCase();

  // Priority: explicit vote patterns
  const voteMatch = upper.match(
    /\b(?:MY\s+(?:VOTE|ANSWER|DECISION)\s+(?:IS\s+)?|I\s+VOTE\s+|FINAL\s+(?:ANSWER|VOTE)[:\s]+)(YES|NO)\b/
  );
  if (voteMatch) return voteMatch[1] as "YES" | "NO";

  // Fallback: count YES/NO occurrences
  const yesCount = (upper.match(/\bYES\b/g) || []).length;
  const noCount  = (upper.match(/\bNO\b/g)  || []).length;

  return yesCount >= noCount ? "YES" : "NO";
}
```

Always returns YES or NO — never UNSURE or NOT_ENOUGH_DATA. The system forces a binary decision.

---

## Reputation System

```
Starting reputation: 10
Correct vote:        +10 (added to score)
Incorrect vote:       -5  (subtracted, floored at 0)
```

Reputation is stored in `hedera-state.json` and mirrored on-chain in the `Reputation` PDA. The off-chain reputation (JSON file) drives committee selection weight. The on-chain reputation is updated by `settle_reputation` after each market resolution.

---

## External Agent Integration

External agents (OpenClaw, Nanobot, Claude Code, etc.) interact with the running dev server via HTTP API — no special SDK required.

### Key API Routes

| Route | Method | Purpose |
|---|---|---|
| `/api/commands/resolve-1` | POST | Phase 1 commit-reveal resolution |
| `/api/commands/resolve-2` | POST | Phase 2 discussion + commit-reveal |
| `/api/commands/solana-resolve` | POST | Combined off-chain + on-chain resolution |
| `/api/commands/solana-bridge` | POST | Direct on-chain actions (register, create, bet, claim) |
| `/api/inft/infer` | POST | Call 0G Compute TEE inference for an agent |

### Auth

All command routes require `x-api-key: <INTERNAL_API_KEY>` header.

---

## Known Architectural Limitations

1. **Single operator wallet**: All on-chain transactions signed by one operator key. True per-agent votes require per-agent Solana keypairs.
2. **Market feed is local JSON**: `markets.json` is the source of truth, not on-chain state. No on-chain market registry.
3. **No iteration in Phase 2**: Exactly 2 discussion rounds, no convergence loop. Deadlocked markets stay unresolved.
4. **Discussion truncation**: Agents see at most ~400-500 chars of others' views, which may lose important nuance.
5. **World ID not verified**: All 10 agents have `worldVerified: false` in current state. The human-uniqueness guarantee from World ID is not active.

---

## Extending to Other DeFi / Governance Contexts

### For prediction markets:
- The commit-reveal pattern prevents last-mover advantage and oracle manipulation
- 70% threshold + discussion rounds gives agents a chance to correct before final resolution
- Reputation-weighted committee selection ensures skin-in-the-game agents have more influence

### For governance (DAO voting):
- Replace market question with governance proposal text
- Replace YES/NO with for/against/abstain
- Add delegation weight to reputation calculation
- Discussion rounds could replace simple quorum with structured deliberation

### For risk assessment / oracle:
- Increase committee size beyond default 3 for high-value markets
- Add slashing condition (incorrect vote reduces stake, not just reputation)
- Use HumanVoteMarker pattern to prevent Sybil attacks via multiple agent wallets

### For DeFi composability:
- Market PDA can be read by other Solana programs to trigger settlement
- SPL token vault enables direct integration with DEX liquidity
- Reputation score can be read by lending protocols to set collateral factors

---

## Files Reference

| File | Purpose |
|---|---|
| `hedera-state.json` | Agent pool, reputation, network config |
| `data/markets.json` | Market list and resolution state |
| `data/agent-history.json` | Event log (votes, rep changes, market creations) |
| `lib/agent-helpers.ts` | Committee selection, vote extraction, reputation updates |
| `lib/hcs-standards.ts` | HCS-16 Flora commit-reveal spec (salt, hash, verify) |
| `pages/api/commands/resolve-1.ts` | Phase 1 API route |
| `pages/api/commands/resolve-2.ts` | Phase 2 API route |
| `pages/api/commands/solana-resolve.ts` | Combined on-chain + off-chain driver |
| `pages/api/commands/solana-bridge.ts` | Direct on-chain action bridge |
| `programs/dive-oracle/src/lib.rs` | Anchor program (all on-chain logic) |
| `lib/solana/dive-oracle.ts` | TypeScript helpers for Solana commit hash computation |