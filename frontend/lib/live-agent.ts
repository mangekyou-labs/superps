"use client";

import { useCallback, useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { decodeAgent, findAgentPDA, type DecodedAgent } from "./protocol-client";

export type LiveAgentPhase = "idle" | "loading" | "empty" | "ready" | "error";

export interface LiveAgentState {
  phase: LiveAgentPhase;
  agent: DecodedAgent | null;
  error: string;
  retry: () => void;
}

export function shortAddress(value: string): string {
  return value.length > 12 ? `${value.slice(0, 4)}...${value.slice(-4)}` : value;
}

export function formatTimestamp(unixTs: number): string {
  if (!unixTs) return "Not available";
  return new Date(unixTs * 1000).toLocaleString();
}

export function useLiveAgentState(): LiveAgentState {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const [phase, setPhase] = useState<LiveAgentPhase>("idle");
  const [agent, setAgent] = useState<DecodedAgent | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!publicKey) {
      setPhase("idle");
      setAgent(null);
      setError("");
      return;
    }

    setPhase("loading");
    setError("");

    try {
      const [agentPda] = await findAgentPDA(publicKey);
      const info = await connection.getAccountInfo(agentPda);
      if (!info?.data) {
        setPhase("empty");
        setAgent(null);
        return;
      }

      setAgent(decodeAgent(info.data as Uint8Array));
      setPhase("ready");
    } catch (nextError) {
      setAgent(null);
      setPhase("error");
      setError(nextError instanceof Error ? nextError.message : "Failed to load live agent state.");
    }
  }, [connection, publicKey]);

  useEffect(() => {
    load();
  }, [load]);

  return { phase, agent, error, retry: load };
}
