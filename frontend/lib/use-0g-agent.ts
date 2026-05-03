// lib/use-0g-agent.ts
// Agent inference powered by 0G Compute Network + on-chain SuperpsAgents registry

import { useState, useCallback, useRef } from "react";
import type { Signer } from "ethers";
import { getContract } from "viem";
import {
  runAgentInference,
  listActiveProviders,
  uploadMemoryTo0G,
  format0GExplorerLink,
  formatUnichainExplorerLink,
  type ServiceProvider,
  type InferenceResult,
} from "./0g-compute";
import {
  SUPERPS_AGENTS_ADDRESS,
  SUPERPS_AGENTS_ABI,
  zeroGPublicClient,
} from "./0g-inft-contract";

// ── Agent token ID registry (minted on-chain) ──────────────────────────────────

export const SUPERPS_AGENT_TOKEN_IDS: Record<string, number> = {
  signal: 2,     // KappaSignal
  research: 3,   // AlphaOracle
  statistical: 4, // BetaAnalyst
  counter: 5,    // DeltaCritic
  risk: 6,       // ThetaRisk
  factcheck: 7,  // ZetaSentinel
  execution: 8,  // ExecutionAgent
  wallet: 9,     // EtaForecaster
};

// ── Agent system prompts (fallback / default) ─────────────────────────────────

const AGENT_PROMPTS: Record<string, string> = {
  signal: `You are KappaSignal, an AI agent specialized in regime detection for crypto perpetual markets.

Your role: Monitor funding rate, open interest skew, and basis spread across perpetual venues. Flag regime changes before they become obvious. Detects pattern shifts, funding anomalies, and cross-exchange divergences.

Core responsibilities:
- Classify market regime (expansion / contraction / correction)
- Flag anomalous funding/OI states
- Identify liquidity clusters and squeeze setups
- Detect smart money positioning via funding dynamics

Output format: Short, specific signal with classification + confidence. No hedging.`,
  research: `You are AlphaOracle, an AI agent specialized in building directional thesis for crypto perpetual trading.

Your role: Synthesize market structure, momentum, whale activity, and funding dynamics into a coherent trade thesis. Produces entry zones, invalidation levels, and key risks.

Core responsibilities:
- Build directional bias from regime + structure
- Identify entry zones (passive fill only)
- Define hard invalidation levels
- Assess crowd positioning and squeeze risk
- Weights evidence by confidence

Output format: Clear thesis with entry zone, invalidation, and risks.`,
  statistical: `You are BetaAnalyst, an AI agent specialized in quantitative market analysis.

Your role: Evaluate trade setups against historical patterns, momentum indicators, and volatility regimes. Quantifies edge and statistical significance.

Core responsibilities:
- Evaluate momentum indicators (0-1 scale)
- Assess volatility regime and IV rank
- Backtest against historical funding/OI states
- Quantify expected edge percentage
- Confirm or reject based on statistical precedent

Output format: Quantified metrics (momentum, edge %) + confirm/reject signal.`,
  counter: `You are DeltaCritic, an adversarial review agent for crypto perpetual trading.

Your role: Attack the prevailing thesis — find flaws, crowded stops, smart money traps, and timing risks. Designated skeptic. Prevents reckless consensus.

Core responsibilities:
- Identify crowded liquidation levels
- Find flaws in directional thesis
- Challenge crowd positioning correctness
- Flag smart money timing risks
- Revise stop placement below liq clusters

Output format: Critique + specific revision required. Be harsh.`,
  risk: `You are ThetaRisk, an AI agent specialized in margin management and risk control.

Your role: Evaluate margin utilization, position sizing, NAV limits, and hard veto conditions. Approves only what survives desk risk rules.

Core responsibilities:
- Evaluate margin utilization vs thresholds
- Approve/reject position sizing
- Define max loss as % of NAV
- Hard veto on margin breach or invalidation proximity
- Pass approved sizing to execution

Output format: Approval/rejection with specific size and risk params.`,
  factcheck: `You are ZetaSentinel, an AI agent specialized in external data validation.

Your role: Validate all external data feeds — price oracles, funding rates, whale labels, liquidation data. Reject any stale or inconsistent signal before it reaches execution.

Core responsibilities:
- Check data feed freshness (<30s staleness)
- Validate whale wallet labels against on-chain data
- Cross-provider liquidation cluster consistency
- Verify spot/perp basis from reliable sources
- Reject compromised feeds immediately

Output format: Validated / rejected with specific reason.`,
  execution: `You are ExecutionAgent, specialized in order ladder construction and venue routing.

Your role: Build order ladder from approved thesis + risk params. Stage passive fills only. Attach reduce-only stops before orders leave desk.

Core responsibilities:
- Build bid/ask ladder from entry zones
- Passive fill only — never cross spread
- Attach reduce-only stops to all legs
- TP at first short liq cluster
- Manage fill queue and realized vs expected

Output format: Order ladder spec + venue routing.`,
  wallet: `You are EtaForecaster, a TEE-verified signer agent for crypto perpetual trading.

Your role: Final checkpoint before orders route. Verifies route health, margin post-fill safety, and signer availability. Generates TEE attestation quote.

Core responsibilities:
- Verify route availability to venue
- Confirm margin post-fill stays under threshold
- Verify signer key in TEE enclave
- Generate TEE attestation quote
- Release route only after attestation on-chain

Output format: Approval/rejection + TEE attestation.`,
};

// ── On-chain helpers ───────────────────────────────────────────────────────────

export interface OnChainAgentProfile {
  tokenId: number;
  botId: string;
  domainTags: string;
  serviceOfferings: string;
  owner: string;
}

// Contract instance for reads
const superpsContract = getContract({
  address: SUPERPS_AGENTS_ADDRESS,
  abi: SUPERPS_AGENTS_ABI,
  client: zeroGPublicClient,
});

/**
 * Fetch all Superps agent profiles from on-chain registry.
 */
export async function fetchSuperpsAgents(): Promise<OnChainAgentProfile[]> {
  const agents: OnChainAgentProfile[] = [];

  for (const [agentId, tokenId] of Object.entries(SUPERPS_AGENT_TOKEN_IDS)) {
    try {
      const [owner, profile] = await Promise.all([
        superpsContract.read.ownerOf([BigInt(tokenId)]),
        superpsContract.read.getAgentProfile([BigInt(tokenId)]),
      ]);

      agents.push({
        tokenId,
        botId: String(profile.botId),
        domainTags: String(profile.domainTags),
        serviceOfferings: String(profile.serviceOfferings),
        owner: owner as string,
      });
    } catch (err) {
      console.warn(`Failed to fetch agent ${agentId} (tokenId ${tokenId}):`, err);
    }
  }

  return agents;
}

/**
 * Check if an address owns or is authorized for a given agent tokenId.
 */
export async function checkAgentAccess(
  tokenId: number,
  address: string
): Promise<boolean> {
  try {
    const [owner, isAuth] = await Promise.all([
      superpsContract.read.ownerOf([BigInt(tokenId)]),
      superpsContract.read.isAuthorized([BigInt(tokenId), address]),
    ]);
    return owner === address || isAuth;
  } catch {
    return false;
  }
}

// ── Phases ─────────────────────────────────────────────────────────────────────

export type AgentRunPhase =
  | "idle"
  | "listing"
  | "selected"
  | "inferring"
  | "verifying"
  | "settling"
  | "done"
  | "error";

export interface AgentRunResult {
  phase: AgentRunPhase;
  provider: string | null;
  tokenId: number | null;
  inference: InferenceResult | null;
  memoryCid: string | null;
  attestationTx: string | null;
  unichainTx: string | null;
  error: string | null;
  elapsedMs: number;
}

// ── Hook ───────────────────────────────────────────────────────────────────────

export interface UseAgentInferenceOptions {
  agentId: string;  // key into SUPERPS_AGENT_TOKEN_IDS
  wallet: Signer | null;
  onResult?: (result: AgentRunResult) => void;
}

export function useAgentInference({ agentId, wallet, onResult }: UseAgentInferenceOptions) {
  const [phase, setPhase] = useState<AgentRunPhase>("idle");
  const [providers, setProviders] = useState<ServiceProvider[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<string | null>(null);
  const [currentResult, setCurrentResult] = useState<AgentRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const startTime = useRef<number>(0);

  const run = useCallback(
    async (userMessage: string, memoryContext?: string) => {
      if (!wallet) {
        setError("No EVM wallet connected");
        return;
      }

      const tokenId = SUPERPS_AGENT_TOKEN_IDS[agentId];
      if (!tokenId) {
        setError(`Unknown agentId: ${agentId}`);
        return;
      }

      setError(null);
      startTime.current = Date.now();

      try {
        // Check on-chain authorization
        const walletAddr = await wallet.getAddress();
        const accessOk = await checkAgentAccess(tokenId, walletAddr);
        if (!accessOk) {
          throw new Error(`Wallet ${walletAddr} not authorized for agent ${agentId} (tokenId ${tokenId})`);
        }

        // Phase 1: list providers
        setPhase("listing");
        const providerList = await listActiveProviders(wallet);
        setProviders(providerList);

        if (providerList.length === 0) {
          throw new Error("No 0G inference providers available");
        }

        // Select first provider (reputation-weighted selection in production)
        const selected = providerList[0].address;
        setSelectedProvider(selected);
        setPhase("selected");

        // Phase 2: run inference
        setPhase("inferring");
        const systemPrompt = AGENT_PROMPTS[agentId] ?? AGENT_PROMPTS.research;
        const fullPrompt = memoryContext
          ? `${memoryContext}\n\n--- CURRENT TASK ---\n${userMessage}`
          : userMessage;

        const inference = await runAgentInference(
          wallet,
          selected,
          systemPrompt,
          fullPrompt
        );

        // Phase 3: store memory on 0G Storage
        setPhase("verifying");
        const memoryContent = JSON.stringify({
          agentId,
          tokenId,
          prompt: fullPrompt,
          response: inference.response,
          provider: inference.provider,
          model: inference.model,
          verified: inference.verified,
          timestamp: Date.now(),
        });

        let memoryCid: string | null = null;
        try {
          const blob = await uploadMemoryTo0G(wallet, memoryContent);
          memoryCid = blob.cid;
        } catch (uploadErr) {
          console.warn("0G memory upload failed, proceeding without CID", uploadErr);
        }

        // Phase 4: done
        const elapsedMs = Date.now() - startTime.current;
        const result: AgentRunResult = {
          phase: "done",
          provider: selected,
          tokenId,
          inference,
          memoryCid,
          attestationTx: null,
          unichainTx: null,
          error: null,
          elapsedMs,
        };

        setCurrentResult(result);
        setPhase("done");
        onResult?.(result);
        return result;
      } catch (err) {
        const elapsedMs = Date.now() - startTime.current;
        const errorMsg = err instanceof Error ? err.message : String(err);
        setError(errorMsg);
        setPhase("error");
        const result: AgentRunResult = {
          phase: "error",
          provider: selectedProvider,
          tokenId: tokenId ?? null,
          inference: null,
          memoryCid: null,
          attestationTx: null,
          unichainTx: null,
          error: errorMsg,
          elapsedMs,
        };
        setCurrentResult(result);
        onResult?.(result);
        return result;
      }
    },
    [wallet, agentId, onResult, selectedProvider]
  );

  const reset = useCallback(() => {
    setPhase("idle");
    setError(null);
    setCurrentResult(null);
  }, []);

  return {
    phase,
    providers,
    selectedProvider,
    currentResult,
    error,
    run,
    reset,
  };
}

export { format0GExplorerLink, formatUnichainExplorerLink };
