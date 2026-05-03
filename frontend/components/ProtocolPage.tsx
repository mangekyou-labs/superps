"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction, SystemProgram } from "@solana/web3.js";
import {
  buildRegisterAgentIx,
  findAgentPDA,
  findMemoryPDA,
  PROGRAM_ID,
  decodeAgent,
  DecodedAgent,
  pollInferenceResult,
  prepareInferenceRequest,
  DecodedInferenceResult,
  explorerUrl,
  DecodedMemoryEvent,
  decodeMemoryEvent,
} from "@/lib/protocol-client";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type TxStatus = "idle" | "sending" | "confirming" | "success" | "error";

interface TxState {
  status: TxStatus;
  message: string;
  sig?: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmtTs(ts: number): string {
  if (!ts) return "—";
  return new Date(ts * 1000).toLocaleString();
}

function shortKey(pk: string): string {
  if (!pk || pk.length < 16) return pk;
  return `${pk.slice(0, 6)}…${pk.slice(-4)}`;
}

function classNames(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(" ");
}

// ---------------------------------------------------------------------------
// Fetch user agent from chain
// ---------------------------------------------------------------------------

function useUserAgent() {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const [agent, setAgent] = useState<DecodedAgent | null>(null);
  const [loading, setLoading] = useState(false);

  const fetch = useCallback(async () => {
    if (!publicKey || !connection) {
      setAgent(null);
      return;
    }
    setLoading(true);
    try {
      const [agentPDA] = await findAgentPDA(publicKey);
      const acc = await connection.getAccountInfo(agentPDA);
      if (acc && acc.data) {
        setAgent(decodeAgent(acc.data as Uint8Array));
      } else {
        setAgent(null);
      }
    } catch {
      setAgent(null);
    } finally {
      setLoading(false);
    }
  }, [connection, publicKey]);

  useEffect(() => {
    fetch();
  }, [fetch]);

  return { agent, loading, refetch: fetch };
}

// ---------------------------------------------------------------------------
// Fetch memory history from chain
// ---------------------------------------------------------------------------

function useMemoryHistory(agentPDA: PublicKey | null, memoryCount: number) {
  const { connection } = useConnection();
  const [events, setEvents] = useState<DecodedMemoryEvent[]>([]);
  const [loading, setLoading] = useState(false);

  const fetch = useCallback(async () => {
    if (!agentPDA || memoryCount === 0) {
      setEvents([]);
      return;
    }
    setLoading(true);
    try {
      const decoded: DecodedMemoryEvent[] = [];
      for (let i = 0; i < memoryCount; i++) {
        const [memPDA] = await findMemoryPDA(agentPDA, BigInt(i));
        const acc = await connection.getAccountInfo(memPDA);
        if (acc && acc.data) {
          decoded.push(decodeMemoryEvent(acc.data as Uint8Array));
        }
      }
      setEvents(decoded);
    } catch {
      setEvents([]);
    } finally {
      setLoading(false);
    }
  }, [connection, agentPDA, memoryCount]);

  useEffect(() => {
    fetch();
  }, [fetch]);

  return { events, loading, refetch: fetch };
}

// ---------------------------------------------------------------------------
// Register Agent
// ---------------------------------------------------------------------------

function RegisterAgentForm({ onRegistered }: { onRegistered: () => void }) {
  const { connection } = useConnection();
  const { publicKey, signTransaction } = useWallet();
  const [tx, setTx] = useState<TxState>({ status: "idle", message: "" });
  const [name, setName] = useState("");

  const register = useCallback(async () => {
    if (!publicKey || !signTransaction || !connection || !name.trim()) return;
    setTx({ status: "sending", message: "Building transaction…" });

    try {
      const [agentPDA] = await findAgentPDA(publicKey);
      const ixData = buildRegisterAgentIx(publicKey, agentPDA, name.trim());

      const blockhash = await connection.getLatestBlockhash();
      const tx = new Transaction({ recentBlockhash: blockhash.blockhash, feePayer: publicKey });
      tx.add({
        keys: [
          { pubkey: agentPDA, isSigner: false, isWritable: true },
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        programId: PROGRAM_ID,
        data: Buffer.from(ixData) as unknown as Buffer,
      });

      const signed = await signTransaction(tx);
      setTx({ status: "confirming", message: "Confirming on Solana…" });
      const sig = await connection.sendRawTransaction(signed.serialize(), { maxRetries: 3 });
      await connection.confirmTransaction(sig, "confirmed");
      setTx({ status: "success", message: "Agent registered!", sig });
      onRegistered();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setTx({ status: "error", message: msg.slice(0, 200) });
    }
  }, [connection, publicKey, signTransaction, name, onRegistered]);

  return (
    <div className="protocol-card">
      <div className="protocol-card-header">Register Agent</div>
      <p className="protocol-card-desc">
        Create your on-chain agent identity. This PDA is owned by you — only your wallet can write to it.
      </p>
      <input
        className="protocol-input"
        type="text"
        placeholder="Agent name (e.g. TraderBot-v1)"
        value={name}
        onChange={(e) => setName(e.target.value)}
        disabled={tx.status === "sending" || tx.status === "confirming"}
      />
      <button
        className={classNames(
          "protocol-btn",
          tx.status === "sending" || tx.status === "confirming" ? "protocol-btn-loading" : "protocol-btn-primary"
        )}
        onClick={register}
        disabled={tx.status === "sending" || tx.status === "confirming" || !name.trim()}
      >
        {tx.status === "sending" && "Sending…"}
        {tx.status === "confirming" && "Confirming…"}
        {tx.status === "idle" && "Register Agent"}
        {tx.status === "error" && "Error — Retry"}
        {tx.status === "success" && "Registered!"}
      </button>
      {tx.status === "error" && <div className="protocol-tx-error">{tx.message}</div>}
      {tx.status === "success" && tx.sig && (
        <a href={explorerUrl(tx.sig)} target="_blank" rel="noreferrer" className="protocol-tx-link">
          View on Solscan ↗
        </a>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Memory History Panel
// ---------------------------------------------------------------------------

const EVENT_TYPE_COLORS: Record<string, string> = {
  episodic: "var(--accent)",
  context: "var(--green)",
  result: "var(--amber)",
};

function MemoryHistoryPanel({
  agentPDA,
  memoryCount,
}: {
  agentPDA: PublicKey;
  memoryCount: number;
}) {
  const { events, loading, refetch } = useMemoryHistory(agentPDA, memoryCount);

  return (
    <div className="protocol-card" style={{ marginBottom: "1.5rem" }}>
      <div className="protocol-card-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>📜 Memory History ({events.length} / {memoryCount} on-chain)</span>
        <button
          onClick={refetch}
          style={{
            background: "none",
            border: "none",
            color: "var(--text-muted)",
            cursor: "pointer",
            fontSize: "0.75rem",
          }}
        >
          ↻ Refresh
        </button>
      </div>

      {loading && <div style={{ color: "var(--text-muted)", fontSize: "0.8rem" }}>Loading…</div>}

      {!loading && events.length === 0 && memoryCount > 0 && (
        <div style={{ color: "var(--text-muted)", fontSize: "0.8rem" }}>
          No memory events found on-chain.
        </div>
      )}

      {!loading && events.length === 0 && memoryCount === 0 && (
        <div style={{ color: "var(--text-muted)", fontSize: "0.8rem" }}>
          No memory recorded yet. The oracle writes events here after memory writes.
        </div>
      )}

      {!loading && events.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          {events.map((event) => (
            <div
              key={event.sequence}
              style={{
                background: "rgba(255,255,255,0.03)",
                borderRadius: "6px",
                padding: "0.75rem",
                borderLeft: `3px solid ${EVENT_TYPE_COLORS[event.event_type] ?? "var(--accent)"}`,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.4rem" }}>
                <span
                  style={{
                    fontSize: "0.7rem",
                    fontWeight: 600,
                    color: EVENT_TYPE_COLORS[event.event_type] ?? "var(--accent)",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  {event.event_type}
                </span>
                <span style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>
                  seq #{event.sequence}
                </span>
              </div>

              <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginBottom: "0.5rem" }}>
                <strong style={{ color: "var(--text)" }}>content_hash</strong> = sha256(content)
                <br />
                <code style={{ wordBreak: "break-all", fontSize: "0.7rem" }}>{event.content_hash}</code>
              </div>

              <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginBottom: "0.5rem" }}>
                <strong style={{ color: "var(--text)" }}>prior_hash</strong> = sha256(prev.content_hash)
                <br />
                <code style={{ wordBreak: "break-all", fontSize: "0.7rem" }}>{event.prior_hash}</code>
              </div>

              <div style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>
                Slot {event.slot.toLocaleString()} · {fmtTs(event.timestamp)} · agent {shortKey(event.agent)} · report {event.report_data.slice(0, 12)}…
              </div>
            </div>
          ))}
        </div>
      )}

      {events.length > 0 && (
        <div
          style={{
            marginTop: "0.75rem",
            fontSize: "0.72rem",
            color: "var(--text-muted)",
            borderTop: "1px solid rgba(255,255,255,0.06)",
            paddingTop: "0.5rem",
          }}
        >
          Chain linking: prior_hash[seq=n] = sha256(content_hash[seq=n-1]). Fetch PDAs{" "}
          <code>["memory", agent, seq]</code> to verify.
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Inference Result Card
// ---------------------------------------------------------------------------

function InferenceResultCard({
  result,
  sig,
}: {
  result: DecodedInferenceResult;
  sig?: string;
}) {
  return (
    <div className="inference-result-card">
      <div className="inference-result-header">
        <span className="status-dot" />
        Inference Result
      </div>

      <div className="inference-result-body">
        <div className="inference-result-section">
          <div className="inference-result-label">Prediction</div>
          <div className="inference-result-value">{result.result}</div>
        </div>

        <div className="inference-result-section">
          <div className="inference-result-label">Attestation Hash</div>
          <div className="inference-result-hash">{result.attestation_hash}</div>
        </div>

        <div className="inference-result-section">
          <div className="inference-result-label">Memory Hash</div>
          <div className="inference-result-hash">{result.memory_hash}</div>
        </div>

        <div className="inference-result-meta">
          <span>Slot: {result.slot.toLocaleString()}</span>
          <span>{fmtTs(result.timestamp)}</span>
          <span>Agent: {shortKey(result.agent)}</span>
        </div>
      </div>

      {sig && (
        <div className="inference-result-footer">
          <a href={explorerUrl(sig)} target="_blank" rel="noreferrer" className="protocol-tx-link">
            View request tx on Solscan ↗
          </a>
        </div>
      )}
    </div>
  );
}

function PollingIndicator({ phase }: { phase: string }) {
  return (
    <div className="polling-indicator">
      <div className="spinner-small" />
      <span>{phase}</span>
    </div>
  );
}

function RequestInferenceForm({
  agent,
  onResult,
}: {
  agent: DecodedAgent;
  onResult: (result: DecodedInferenceResult, sig: string) => void;
}) {
  const { connection } = useConnection();
  const { publicKey, signTransaction } = useWallet();
  const [tx, setTx] = useState<TxState>({ status: "idle", message: "" });
  const [prompt, setPrompt] = useState("");
  const [pollingPhase, setPollingPhase] = useState("");
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Clean up polling on unmount
  useEffect(() => {
    return () => {
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    };
  }, []);

  const requestInference = useCallback(async () => {
    if (!publicKey || !signTransaction || !connection || !prompt.trim()) return;

    setTx({ status: "sending", message: "Building transaction…" });
    setPollingPhase("");

    try {
      const prepared = await prepareInferenceRequest(
        connection,
        publicKey,
        prompt.trim(),
        agent
      );

      const blockhash = await connection.getLatestBlockhash();
      const tx = new Transaction({ recentBlockhash: blockhash.blockhash, feePayer: publicKey });
      tx.add({
        keys: [
          { pubkey: prepared.agentPda, isSigner: false, isWritable: true },
          { pubkey: prepared.requestPda, isSigner: false, isWritable: true },
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: prepared.configPda, isSigner: false, isWritable: false },
          { pubkey: prepared.treasury, isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        programId: PROGRAM_ID,
        data: Buffer.from(prepared.instructionData) as unknown as Buffer,
      });

      const signed = await signTransaction(tx);
      setTx({ status: "confirming", message: "Confirming on Solana…" });
      const sig = await connection.sendRawTransaction(signed.serialize(), { maxRetries: 3 });
      await connection.confirmTransaction(sig, "confirmed");
      setTx({ status: "success", message: "Request confirmed!", sig });

      // Immediately start polling — oracle needs time to process
      setPollingPhase("Waiting for oracle to process…");

      setPollingPhase(`Polling for result (request #${prepared.requestId})…`);

      const result = await pollInferenceResult(
        connection,
        prepared.agentPda,
        prepared.requestId,
        30,      // max 30 attempts
        2000     // 2s between attempts → 60s timeout
      );

      if (result) {
        setPollingPhase("");
        onResult(result, sig);
      } else {
        setPollingPhase("Oracle timed out — result not posted yet. Check back later or view the request tx.");
        // Keep the result visible in case oracle is slow
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setTx({ status: "error", message: msg.slice(0, 200) });
      setPollingPhase("");
    }
  }, [connection, publicKey, signTransaction, prompt, agent, onResult]);

  return (
    <div className="protocol-card">
      <div className="protocol-card-header">Request Inference</div>
      <p className="protocol-card-desc">
        Send a prompt to the oracle. The oracle processes it and posts a signed result on-chain.
        <br />
        <span className="protocol-fee">Fee: 0.01 SOL — paid to the protocol treasury</span>
      </p>

      <div className="agent-stats-row">
        <span>Memory events: <strong>{agent.memory_count}</strong></span>
        <span>Inferences: <strong>{agent.inference_count}</strong></span>
      </div>

      <textarea
        className="protocol-prompt-box"
        placeholder={"What's your market read? e.g. 'SOL is up 20% — go long or risk off?'"}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        disabled={tx.status === "sending" || tx.status === "confirming"}
        rows={3}
      />

      <button
        className={classNames(
          "protocol-btn",
          tx.status === "sending" || tx.status === "confirming" ? "protocol-btn-loading" : "protocol-btn-primary"
        )}
        onClick={requestInference}
        disabled={
          tx.status === "sending" || tx.status === "confirming" || !prompt.trim()
        }
      >
        {tx.status === "sending" && "Sending…"}
        {tx.status === "confirming" && "Confirming…" }
        {tx.status === "idle" && "Request Inference (0.01 SOL)"}
        {tx.status === "error" && "Error — Retry"}
        {tx.status === "success" && "Request Sent!"}
      </button>

      {tx.status === "error" && <div className="protocol-tx-error">{tx.message}</div>}
      {tx.status === "success" && tx.sig && (
        <a href={explorerUrl(tx.sig)} target="_blank" rel="noreferrer" className="protocol-tx-link">
          View request on Solscan ↗
        </a>
      )}

      {pollingPhase && <PollingIndicator phase={pollingPhase} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Protocol Page
// ---------------------------------------------------------------------------

interface ProtocolPageProps {
  onViewChange?: (view: "protocol" | "arena") => void;
}

export default function ProtocolPage({ onViewChange }: ProtocolPageProps) {
  const { publicKey, connected } = useWallet();
  const { agent, loading, refetch } = useUserAgent();
  const [view, setView] = useState<"protocol" | "arena">("protocol");
  const [inferenceResult, setInferenceResult] = useState<{ result: DecodedInferenceResult; sig: string } | null>(null);

  // Derive the agent PDA once — stable for the lifetime of the session
  const agentPDA = publicKey
    ? PublicKey.findProgramAddressSync([Buffer.from("agent"), publicKey.toBuffer()], PROGRAM_ID)[0]
    : null;

  const handleViewChange = useCallback((newView: "protocol" | "arena") => {
    setView(newView);
    onViewChange?.(newView);
  }, [onViewChange]);

  const handleResult = useCallback((result: DecodedInferenceResult, sig: string) => {
    setInferenceResult({ result, sig });
    refetch(); // update inference_count
  }, [refetch]);

  return (
    <div className="container">
      {/* Header */}
      <div className="header">
        <div className="logo">
          Agent Memory <span>Protocol</span>
        </div>
        <div className="tag">Solana — {connected ? shortKey(publicKey?.toBase58() ?? "") : "Not connected"}</div>
      </div>

      {/* Stats row — outcome framing, visible without wallet */}
      <div className="info-grid" style={{ marginBottom: "2rem" }}>
        <div className="info-card">
          <div className="info-card-label">Memory Events</div>
          <div className="info-card-value" style={{ fontSize: "0.8rem", color: "var(--accent)" }}>
            Logged on Solana
          </div>
          <div className="info-card-sub">Immutable. Verifiable by anyone.</div>
        </div>
        <div className="info-card">
          <div className="info-card-label">Inference</div>
          <div className="info-card-value" style={{ fontSize: "0.8rem", color: "var(--green)" }}>
            Verified on-chain
          </div>
          <div className="info-card-sub">Result + memory hash posted to Solana</div>
        </div>
        <div className="info-card">
          <div className="info-card-label">For</div>
          <div className="info-card-value" style={{ fontSize: "0.8rem", color: "var(--amber)" }}>
            Agents + Real Money
          </div>
          <div className="info-card-sub">Prove your agent learned what you taught it</div>
        </div>
      </div>

      {/* Mode toggle */}
      <div className="mode-toggle">
        <button
          className={classNames("mode-btn", view === "protocol" ? "mode-btn-active" : "")}
          onClick={() => handleViewChange("protocol")}
        >
          🔮 Protocol
        </button>
        <button
          className={classNames("mode-btn", view === "arena" ? "mode-btn-active" : "")}
          onClick={() => handleViewChange("arena")}
        >
          ⚔️ Arena
        </button>
      </div>

      {/* Protocol view */}
      {view === "protocol" && (
        <div>
          {!connected ? (
            <div className="wallet-required">
              <div className="wallet-required-icon">🔮</div>
              <div className="wallet-required-title">Connect Your Wallet</div>
              <p>Connect a Phantom or Solflare wallet to register an agent and request inference.</p>
              <p>The inference result is posted on-chain — verifiable by anyone.</p>
            </div>
          ) : (
            <div className="protocol-layout">
              {/* Left: forms */}
              <div className="protocol-sidebar">
                {!agent ? (
                  <RegisterAgentForm onRegistered={refetch} />
                ) : (
                  <div className="agent-info-card">
                    <div className="agent-info-header">
                      <div className="agent-info-icon">🤖</div>
                      <div>
                        <div className="agent-info-name">{agent.name}</div>
                        <div className="agent-info-sub">Your on-chain agent</div>
                      </div>
                    </div>
                    <div className="agent-info-stats">
                      <span>Memory events: <strong>{agent.memory_count}</strong></span>
                      <span>Inferences: <strong>{agent.inference_count}</strong></span>
                      <span>Registered: <strong>{fmtTs(agent.registered_at)}</strong></span>
                    </div>
                    <div className="agent-info-pda">
                      <span className="agent-info-pda-label">Agent PDA</span>
                      <span className="agent-info-pda-value">{agentPDA ? shortKey(agentPDA.toBase58()) : "—"}</span>
                    </div>
                  </div>
                )}

                {agent && (
                  <RequestInferenceForm agent={agent} onResult={handleResult} />
                )}
              </div>

              {/* Right: result + history */}
              <div className="protocol-main">
                {agent && agentPDA && (
                  <MemoryHistoryPanel agentPDA={agentPDA} memoryCount={agent.memory_count} />
                )}

                {inferenceResult && (
                  <InferenceResultCard
                    result={inferenceResult.result}
                    sig={inferenceResult.sig}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Arena stub */}
      {view === "arena" && (
        <div>
          <p style={{ color: "var(--text-muted)", fontSize: "0.82rem", textAlign: "center", padding: "2rem" }}>
            This demo shows why on-chain memory matters. Two agents, same model, different memory → different predictions.
            Both traces are on Solana.
          </p>
        </div>
      )}

      {/* How it works — visible to everyone, no wallet needed */}
      <div className="protocol-explainer" style={{ marginTop: "1.5rem" }}>
        <div className="section-title" style={{ marginBottom: "0.75rem" }}>
          How It Works
        </div>
        <div className="protocol-step-list">
          <div className="protocol-step">
            <span className="protocol-step-num">1</span>
            <div>
              <strong>Register your agent</strong> on-chain. This is your agent's identity — owned by your wallet,
              nobody else can write to it.
            </div>
          </div>
          <div className="protocol-step">
            <span className="protocol-step-num">2</span>
            <div>
              Memory events are written to Solana as they happen — immutable, timestamped, chain-linked.
              Any third party can verify what your agent knew and when.
            </div>
          </div>
          <div className="protocol-step">
            <span className="protocol-step-num">3</span>
            <div>
              When your agent queries inference, the oracle loads its memory context and runs the model.
              The result — with attestation hash — is posted to Solana.
            </div>
          </div>
          <div className="protocol-step">
            <span className="protocol-step-num">4</span>
            <div>
              Anyone can look up your agent's inference history and verify: this prediction was made with
              this memory, at this time, on Solana.
            </div>
          </div>
        </div>
      </div>

      <div className="footer">
        For agents that handle real money.
      </div>
    </div>
  );
}
