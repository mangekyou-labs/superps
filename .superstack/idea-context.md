# Agent Memory Protocol — Idea Context

## Overview

Portable long-term memory for AI agents on Solana.

- **Problem**: AI agents are still mostly stateless between sessions. Developers stitch together vector DBs, local stores, and prompt hacks to preserve context, but there is no clean way to store memory, search it, and prove what an agent knew when trust matters.
- **Solution**: Agent Memory Protocol gives developers a memory layer for chats, documents, tool outputs, and wallet-aware events. It extracts semantic and episodic memory, makes context searchable, builds evolving user and agent profiles, and adds verifiable provenance for high-trust use cases through TEE attestation and Solana anchoring.
- **Target users**: Developers building wallet-aware assistants, support agents, research copilots, and DeFi automation on Solana who need persistent context first and verifiable memory provenance second.

---

## Landscape

### Crowdedness
**Sparse** — 1 confirmed direct competitor, 4 adjacent projects, 5 TEE/oracle infrastructure targets. No dominant winner.

### Direct Competitors
- **Clude.io** (live) — Biological memory layer with decay, dream cycles, reflection. Off-chain Supabase/SQLite storage, optional Solana memo tx "commit" (no attestation). No TEE, no on-chain inference oracle, no economic model. SDK: Python, TypeScript, MCP server. Threat: **HIGH** — only live product, strong UX, established SDK. Moves fast; if they add TEE, differentiation window closes.

### Adjacent Competitors
- **Eliza (ai16z)** (live) — Dominant open-source AI agent framework. Modular memory plugin architecture. DAO-backed, largest agent community on Solana. No TEE, no on-chain settlement. Threat: **HIGHEST** — easiest path to memory + settlement. Opportunity: integrate as Eliza plugin to piggyback on distribution.
- **Lucid-L2** (devnet) — Full autonomous stack: identity, memory, compute, payments, verification. 6 Anchor programs on Solana devnet. MemoryMap v3 with 6 memory types, SHA-256 hash-chaining, Ed25519 receipts. No TEE, no inference oracle. Watch closely — could pivot to TEE + oracle before you ship.
- **Narwhal Protocol** (emerging) — Solana-native agent memory via compressed state accounts + BPF-sidecar programs. Integrates with Solana Actions & Agents SDK. No TEE, no oracle. Threat: **MEDIUM**.
- **Engram** (beta) — Persistent RAG memory layer for AI agents. Semantic recall, TTL self-prune. Off-chain only, no crypto. Threat: LOW.
- **Ensue AI** (pivoted) — **Critical market signal.** Originally "shared memory layer for agents" + "memory marketplace" (Solana infra, crypto-native). Raised: undisclosed. Team: Austin Baggio (CEO), Christine Yip (CMO). RootData tags: "Infra, AI Agent." They described it as "a distributed protocol and memory marketplace where memory is portable across tools, agents, and models." Agent builders tap into shared memory streams; triggers/access rules shape interactions. **Pivoted to ML research agent swarms** (115-agent coordinated experiments for model optimization). Why: the memory marketplace / shared memory standalone market was too small to build a viable business on. Threat: MEDIUM (pivot doesn't eliminate the market, but confirms TAM concerns).
- **Uprofile** (beta) — Identity, memory, trust, permissions SDK for AI agents. Solana-tagged. Narrower focus. Threat: LOW.

### Substitutes
- **Vector DBs (Pinecone, Weaviate, Qdrant)** — Production RAG storage, no agent-native memory model, no Solana integration.
- **Local JSON/SQLite** — Zero cost, offline, no attestation, no cross-device sync.
- **Generic MCP memory servers** — Any MCP tool can implement memory, but no biological model or on-chain settlement.

### Dead Projects
- None confirmed in this specific niche. The "AI agent memory on Solana" category is too new to have graveyard history.

### TEE/Oracle Infrastructure (integration targets, not competitors)
- **Phala Network** — PRIMARY INTEGRATION TARGET. Production TEE oracle with remote attestation. LLM inference proofs. Ported to Solana via Wormhole. phala.js SDK is the path to real TEE.
- **Marlin OCEAN** — TEE-based commit-reveal oracle for Solana AI agent tasks. Pilot stage.
- **Giza ADK** — Anthropic agent deployment toolkit with Phala TEE attestation, targeting Solana DeAI. Most direct technical overlap. Potential direct competitor.
- **RiscZero + Solana** — ZK-TEE hybrid. RISC-V TEE proofs verifiable on Solana. Long-term path.
- **Wormhole TEE Bridge** — TEE attestation proofs for cross-chain memory snapshots. Active.
- `rarimocrypto/tee-oracle`, `nichoasa/helius-tee-demo`, `ironfuncorp/ironfunc`, `NeonEVM/deoxys`, `infergence/tee-attestation-solana` — TEE/attestation reference implementations on Solana.

---

## Moat Type

**Technical Complexity** + **Data Advantages** + **Switching Costs**

1. TEE implementation is hard to replicate quickly — real enclave attestation on Solana requires deep know-how.
2. Attestation trail + inference history per agent is proprietary data. Arena benchmark data is unique and accumulates.
3. Memory history + arena record + on-chain settlement state creates switching costs for developers who build on the protocol.

---

## Differentiation

**Memory-first product. Verification underneath.** That is the wedge.

| Dimension | Clude.io | agent-memory-protocol |
|---|---|---|
| Product framing | Off-chain memory SaaS | Portable long-term memory for Solana agents |
| Core buyer value | Better personalization and agent memory | Better personalization first, plus a path to verifiable provenance for money-moving workflows |
| Trust model | Trust the platform | Start with usable memory today, add attested memory provenance where trust matters |
| Solana-native context | Limited | Designed for wallet-aware agents and on-chain workflows |
| Verification | None | TEE-attested memory provenance + Solana anchoring roadmap |
| Long-term roadmap | Memory product | Memory API → verified memory → memory-bound inference → verified actions |

**Recommended angle**: Sell the product the way MemSync does on its own surface: memory is the hero, verification is the reason to trust it. The buyer story is not "TEE + oracle + arena." The buyer story is "give my agent persistent memory across sessions." The differentiated story is "and for high-trust use cases, we can prove where that memory came from and what state informed the agent's output."

---

## Validation (v3 — 2026-04-24)

### Verdict

| Field | Value |
|---|---|
| Go/No-go | `pivot` |
| Confidence | `0.74` |

Broad "memory for AI agents on Solana" is no longer clear whitespace. The viable opening is narrower: **verifiable memory provenance, memory-bound inference, and policy-gated actions for wallet-aware agents**. If the product stays framed as a generic long-term memory layer, it is too close to products that are already live on Solana.

### Demand Signals

- **`ecosystem_builder_base`**: Solana's official AI page now positions AI as a major chain-level category, highlights Eliza with **200+ supported plugins** and **16K+ GitHub stars**, and points developers to Solana Agent Kit as turnkey agent infrastructure. This is real builder surface area, not a hypothetical market.
- **`trust_infra_pull`**: Solana Foundation's **Agent Registry** is now live and explicitly sells itself as **"the trust layer for autonomous AI agents on Solana"** with priced on-chain actions for registration, feedback, and agent-wallet linkage. That is concrete ecosystem demand for trust primitives around agents.
- **`live_solana_memory_products`**: The market is already active. **CLUDE** is live with Solana-anchored memory registration via a custom Anchor program, and **AgentTrace Protocol** is mainnet deployed as a shared memory layer for AI agents on Solana. This proves the problem is real, but it also removes the "nobody is doing this" advantage.

**Demand Score: 2/3 (Moderate).** There is enough signal to keep going, but not enough whitespace to justify the current broad positioning.

### Current Market Read

- **Direct live competition is higher than previously recorded.** CLUDE is no longer just an off-chain memory SaaS. Its current product explicitly uses Solana as a verification layer and markets permanent, portable agent memory with on-chain registration.
- **The trust layer is being platformized.** Agent Registry means the chain itself is now promoting verifiable identity, reputation, and trust infrastructure for autonomous agents.
- **The shared-memory category is crowded enough to punish vague messaging.** CLUDE, AgentTrace, Ensue's prior positioning, and newer memory-marketplace style products mean "portable long-term memory for AI agents" is not a differentiated enough headline by itself.

### Risks

| Category | Description | Severity |
|---|---|---|
| market | Broad agent-memory positioning is now crowded on Solana; CLUDE is the clearest direct threat. | high |
| positioning | Generic memory does not make blockchain necessary; the wedge becomes weak if the product is sold as memory alone. | high |
| distribution | No dominant adoption channel yet; without Solana Agent Kit / Eliza / Agent Registry integration, distribution is weak. | high |
| technical | Real TEE-attested inference is still not shipped; the current mock path cannot support the strongest claims. | medium |
| revenue | Buyers may pay for trust/compliance/provenance, but generic memory is likely to compress toward commodity pricing. | medium |
| regulatory | Lower risk than consumer finance, but any "agents + real money" workflow raises scrutiny around controls and auditability. | low |

### Crypto Necessity Gut-Check

**Generic agent memory does not need crypto.** Remove Solana and most of the value proposition still works: storage, search, profiles, and retrieval all survive off-chain.

**What actually breaks without Solana:**
- verifiable provenance of what an agent knew at decision time
- public audit trail for trust-critical workflows
- policy-gated or settled agent actions
- composable trust with on-chain agent identity / reputation

That means the product should not be validated as "memory on Solana." It should be validated as **trust infrastructure for memory-backed agent decisions**.

### Integration vs. Build

**Hybrid approach: integrate for distribution, build for the trust core.**

- **Integrate first**:
  - Agent Registry for identity / reputation / trust surface
  - Solana Agent Kit and Eliza for developer distribution
  - Existing execution/payment rails for actual money-moving actions
- **Build custom only where novel on-chain logic matters**:
  - attested memory state anchoring
  - memory-bound inference receipts
  - policy-gated action approval / settlement

This matches the "Integrate First, Build Second" rule while preserving the custom protocol work where existing protocols do not solve the problem.

### Go / No-Go Decision

**`pivot`**, not clean `go`, not `no-go`.

What to persist:
- the trust-critical wedge
- the verifiable memory provenance story
- the memory-bound inference and action-gating roadmap

What to drop:
- the idea that broad persistent memory on Solana is still open whitespace
- any claim that memory alone makes crypto necessary
- any positioning that competes head-on with CLUDE as a generic memory product

### Pivot Recommendation

**New one-liner:**
Verifiable memory state for Solana agents that handle wallets, money, and high-trust actions.

This keeps memory-first product ergonomics, but moves the commercial wedge to the part that actually benefits from Solana.

### Next Steps

1. Rewrite the product around **verifiable memory provenance** instead of generic long-term memory. The homepage should answer: "What did the agent know when it took this action?"
2. Integrate with **Agent Registry**, **Solana Agent Kit**, or **Eliza** before adding more custom product surface. Distribution is now the bottleneck, not raw protocol novelty.
3. Run **5 design-partner interviews** with wallet-aware agent builders. Ask about current audit, replay, and post-mortem workflows, not whether they "like memory."
4. Narrow the demo to **one trust-critical use case** such as DeFi execution review, treasury ops approval, or agent action replay. Do not lead with a generic arena or broad "memory layer" story.
5. Ship one public **end-to-end proof**: agent memory state → inference request → result receipt → verifiable action context. Without that, the trust wedge remains marketing.
6. If interview feedback says buyers mainly want personalization or persistence, **de-emphasize on-chain** and treat Solana anchoring as a premium verification tier rather than the core product.

### Validation Field

- `demand_signals`
  - Solana AI ecosystem now has large builder surface area via Eliza + Solana Agent Kit.
  - Solana Foundation launched Agent Registry, validating demand for trust infrastructure.
  - CLUDE and AgentTrace are live on Solana, proving the problem is real and the category is active.
- `risks`
  - `{ category: market, description: broad memory wedge is now crowded on Solana, severity: high }`
  - `{ category: positioning, description: generic memory does not make crypto necessary, severity: high }`
  - `{ category: distribution, description: no strong channel without framework integrations, severity: high }`
  - `{ category: technical, description: real TEE-backed inference not yet shipped, severity: medium }`
  - `{ category: revenue, description: generic memory likely commoditizes faster than trust tooling, severity: medium }`
- `go_no_go`
  - `pivot`
- `confidence`
  - `0.74`
- `next_steps`
  - rewrite around verifiable memory provenance
  - integrate with Agent Registry / Solana Agent Kit / Eliza
  - run 5 trust-workflow interviews
  - narrow to one trust-critical demo
  - ship one public end-to-end proof

---

## Phase
- [x] Competitive Landscape
- [x] Validate Idea ← DONE (v3 — pivot to trust-critical wedge)
- [x] Scaffold Project — DONE (already scaffolded)
- [ ] Fix trust-breaking correctness gaps
- [ ] Ship memory-first docs, README, and live demo surface
- [ ] Launch Memory API + search + profiles
- [ ] Add Solana agent integrations
- [ ] Ship verified memory
- [ ] Ship memory-bound inference
- [ ] Ship verified actions

## Source Reports

- `validation-report-20260424-042806.html`
