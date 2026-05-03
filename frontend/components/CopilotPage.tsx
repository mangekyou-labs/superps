"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { SystemProgram, Transaction } from "@solana/web3.js";
import { CLUSTER, INFERENCE_FEE_LAMPORTS } from "@/lib/constants";
import {
  PROGRAM_ID,
  buildRegisterAgentIx,
  decodeAgent,
  decodeMemoryEvent,
  explorerUrl,
  findAgentPDA,
  findMemoryPDA,
  pollInferenceResult,
  prepareInferenceRequest,
  type DecodedAgent,
  type DecodedInferenceResult,
  type DecodedMemoryEvent,
} from "@/lib/protocol-client";
import styles from "./CopilotPage.module.css";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  proofResult?: DecodedInferenceResult;
  sig?: string;
  ts: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function shortAddr(s: string) {
  return s.length > 12 ? `${s.slice(0, 6)}…${s.slice(-4)}` : s;
}

function normalizeError(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : String(err ?? fallback);
  if (/user rejected|cancel/i.test(msg)) return "Wallet request cancelled.";
  if (/blockhash/i.test(msg)) return "Devnet dropped the blockhash. Try again.";
  if (/insufficient/i.test(msg)) return "Insufficient balance for fee.";
  return msg.slice(0, 200) || fallback;
}

// ---------------------------------------------------------------------------
// Hook: load agent + memory events from chain
// ---------------------------------------------------------------------------

function useAgent() {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const [agent, setAgent] = useState<DecodedAgent | null>(null);
  const [memories, setMemories] = useState<DecodedMemoryEvent[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!publicKey) { setAgent(null); setMemories([]); return; }
    setLoading(true);
    try {
      const [agentPDA] = await findAgentPDA(publicKey);
      const info = await connection.getAccountInfo(agentPDA);
      if (!info) { setAgent(null); setMemories([]); return; }
      const decoded = decodeAgent(info.data as Uint8Array);
      setAgent(decoded);

      // fetch all memory events
      const evts: DecodedMemoryEvent[] = [];
      for (let i = 0; i < decoded.memory_count; i++) {
        const [memPDA] = await findMemoryPDA(agentPDA, BigInt(i));
        const memInfo = await connection.getAccountInfo(memPDA);
        if (memInfo) {
          try { evts.push(decodeMemoryEvent(memInfo.data as Uint8Array)); } catch { /* skip */ }
        }
      }
      setMemories(evts);
    } catch { setAgent(null); setMemories([]); }
    finally { setLoading(false); }
  }, [connection, publicKey]);

  useEffect(() => { refresh(); }, [refresh]);

  return { agent, memories, loading, refresh };
}

// ---------------------------------------------------------------------------
// RegisterModal — shown when wallet connected but no agent
// ---------------------------------------------------------------------------

function RegisterModal({ onDone }: { onDone: () => void }) {
  const { connection } = useConnection();
  const { publicKey, signTransaction } = useWallet();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const register = useCallback(async () => {
    if (!publicKey || !signTransaction || !name.trim()) return;
    setBusy(true); setErr("");
    try {
      const [agentPDA] = await findAgentPDA(publicKey);
      const ix = buildRegisterAgentIx(publicKey, agentPDA, name.trim());
      const { blockhash } = await connection.getLatestBlockhash();
      const tx = new Transaction({ recentBlockhash: blockhash, feePayer: publicKey });
      tx.add({ keys: [
        { pubkey: agentPDA, isSigner: false, isWritable: true },
        { pubkey: publicKey, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ], programId: PROGRAM_ID, data: Buffer.from(ix) as unknown as Buffer });
      const signed = await signTransaction(tx);
      const sig = await connection.sendRawTransaction(signed.serialize(), { maxRetries: 3 });
      await connection.confirmTransaction(sig, "confirmed");
      onDone();
    } catch (e) { setErr(normalizeError(e, "Registration failed.")); }
    finally { setBusy(false); }
  }, [connection, name, onDone, publicKey, signTransaction]);

  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modal}>
        <h2 className={styles.modalTitle}>Name your copilot</h2>
        <p className={styles.modalDesc}>
          This anchors your agent identity on Solana devnet. Your memory and inference
          receipts will be tied to this name.
        </p>
        <input
          className={styles.modalInput}
          placeholder="e.g. treasury-guardian"
          value={name}
          onChange={e => setName(e.target.value)}
          onKeyDown={e => e.key === "Enter" && register()}
          disabled={busy}
          autoFocus
        />
        {err && <p className={styles.modalErr}>{err}</p>}
        <button
          className={styles.modalBtn}
          onClick={register}
          disabled={busy || !name.trim()}
        >
          {busy ? "Registering…" : "Create agent"}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// MemorySidebar
// ---------------------------------------------------------------------------

function MemorySidebar({
  agent,
  memories,
  loading,
}: {
  agent: DecodedAgent | null;
  memories: DecodedMemoryEvent[];
  loading: boolean;
}) {
  const { publicKey } = useWallet();

  return (
    <aside className={styles.sidebar}>
      <div className={styles.sidebarHeader}>
        <span className={styles.sidebarTitle}>Memory</span>
        {agent && (
          <span className={styles.agentBadge}>{agent.name}</span>
        )}
      </div>

      {!publicKey && (
        <div className={styles.sidebarEmpty}>
          <p>Connect your wallet to load memory.</p>
        </div>
      )}

      {publicKey && loading && (
        <div className={styles.sidebarEmpty}>
          <div className={styles.spinnerSm} />
        </div>
      )}

      {publicKey && !loading && !agent && (
        <div className={styles.sidebarEmpty}>
          <p>No agent found. Register one to start.</p>
        </div>
      )}

      {agent && !loading && memories.length === 0 && (
        <div className={styles.sidebarEmpty}>
          <p>No memories yet. Ask the copilot something — it will remember.</p>
        </div>
      )}

      {memories.map((m, i) => (
        <div key={i} className={styles.memoryCard}>
          <div className={styles.memoryMeta}>
            <span className={styles.memoryType}>{m.event_type}</span>
            <span className={styles.memorySeq}>#{m.sequence}</span>
          </div>
          <p className={styles.memoryContent}>{m.content_hash.slice(0, 16)}…</p>
          {m.ipfs_cid && (
            <a
              className={styles.memoryLink}
              href={`https://ipfs.io/ipfs/${m.ipfs_cid}`}
              target="_blank"
              rel="noreferrer"
            >
              IPFS ↗
            </a>
          )}
        </div>
      ))}

      {agent && (
        <div className={styles.sidebarFooter}>
          <span>{agent.memory_count} memories · {agent.inference_count} inferences</span>
          <Link href="/chain-memory" className={styles.explorerLink}>Chain memory →</Link>
        </div>
      )}
    </aside>
  );
}

// ---------------------------------------------------------------------------
// ProofDrawer — slides up when a message has a proof result
// ---------------------------------------------------------------------------

function ProofDrawer({
  result,
  sig,
  onClose,
}: {
  result: DecodedInferenceResult;
  sig?: string;
  onClose: () => void;
}) {
  return (
    <div className={styles.proofDrawer}>
      <div className={styles.proofDrawerHeader}>
        <span className={styles.proofDrawerTitle}>Proof receipt</span>
        <button className={styles.proofDrawerClose} onClick={onClose}>✕</button>
      </div>
      <div className={styles.proofDrawerBody}>
        <div className={styles.proofRow}>
          <span className={styles.proofLabel}>memory_hash</span>
          <code className={styles.proofValue}>{result.memory_hash}</code>
        </div>
        <div className={styles.proofRow}>
          <span className={styles.proofLabel}>attestation_hash</span>
          <code className={styles.proofValue}>{result.attestation_hash}</code>
        </div>
        <div className={styles.proofRow}>
          <span className={styles.proofLabel}>slot</span>
          <code className={styles.proofValue}>{result.slot}</code>
        </div>
        {sig && (
          <a
            className={styles.proofTxLink}
            href={explorerUrl(sig, CLUSTER)}
            target="_blank"
            rel="noreferrer"
          >
            View on Solscan ↗
          </a>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// ChatMessage bubble
// ---------------------------------------------------------------------------

function MessageBubble({
  msg,
  onShowProof,
}: {
  msg: ChatMessage;
  onShowProof: (msg: ChatMessage) => void;
}) {
  return (
    <div className={`${styles.bubble} ${msg.role === "user" ? styles.bubbleUser : styles.bubbleAssistant}`}>
      <p className={styles.bubbleText}>{msg.content}</p>
      {msg.proofResult && (
        <button className={styles.proofBadge} onClick={() => onShowProof(msg)}>
          ✓ Verified receipt
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main CopilotPage
// ---------------------------------------------------------------------------

export default function CopilotPage() {
  const { connection } = useConnection();
  const { publicKey, signTransaction } = useWallet();
  const { agent, memories, loading: agentLoading, refresh } = useAgent();

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      content: "Hi. I'm your onchain copilot. I remember your goals, rules, and the lessons you've written down. Ask me anything — or tell me what you're about to do and I'll check it against your memory.",
      ts: Date.now(),
    },
  ]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [pollingMsg, setPollingMsg] = useState("");
  const [proofTarget, setProofTarget] = useState<ChatMessage | null>(null);
  const [showRegister, setShowRegister] = useState(false);

  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Show register modal when wallet connects but no agent
  useEffect(() => {
    if (publicKey && !agentLoading && !agent) {
      setShowRegister(true);
    } else {
      setShowRegister(false);
    }
  }, [publicKey, agentLoading, agent]);

  // Scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, pollingMsg]);

  const send = useCallback(async () => {
    const text = input.trim();
    if (!text || sending) return;

    const userMsg: ChatMessage = { id: crypto.randomUUID(), role: "user", content: text, ts: Date.now() };
    setMessages(prev => [...prev, userMsg]);
    setInput("");
    setSending(true);
    setPollingMsg("");

    // If no wallet / no agent — respond with demo mode
    if (!publicKey || !signTransaction || !agent) {
      await new Promise(r => setTimeout(r, 800));
      const demoReply = getDemoReply(text, memories);
      setMessages(prev => [...prev, {
        id: crypto.randomUUID(),
        role: "assistant",
        content: demoReply,
        ts: Date.now(),
      }]);
      setSending(false);
      return;
    }

    // Live mode: request inference on-chain
    try {
      const prepared = await prepareInferenceRequest(connection, publicKey, text, agent);
      const { blockhash } = await connection.getLatestBlockhash();
      const tx = new Transaction({ recentBlockhash: blockhash, feePayer: publicKey });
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
      const sig = await connection.sendRawTransaction(signed.serialize(), { maxRetries: 3 });
      await connection.confirmTransaction(sig, "confirmed");

      setPollingMsg(`Waiting for oracle response to request #${prepared.requestId}…`);
      const result = await pollInferenceResult(
        connection,
        prepared.agentPda,
        prepared.requestId,
        30,
        2000
      );
      setPollingMsg("");

      const assistantMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        content:
          result?.result ??
          "The request is confirmed on-chain, but the oracle has not posted a receipt yet. Open the trust review flow or Solscan to keep checking.",
        proofResult: result ?? undefined,
        sig,
        ts: Date.now(),
      };
      setMessages(prev => [...prev, assistantMsg]);
      refresh();
    } catch (e) {
      setPollingMsg("");
      setMessages(prev => [...prev, {
        id: crypto.randomUUID(),
        role: "assistant",
        content: `Error: ${normalizeError(e, "Something went wrong.")}`,
        ts: Date.now(),
      }]);
    } finally {
      setSending(false);
    }
  }, [agent, connection, input, memories, publicKey, refresh, sending, signTransaction]);

  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  }, [send]);

  return (
    <div className={styles.shell}>
      {/* Top bar */}
      <header className={styles.topbar}>
        <div className={styles.topbarLogo}>
          AMP <span className={styles.topbarAccent}>Copilot</span>
        </div>
        <div className={styles.topbarRight}>
          {CLUSTER !== "mainnet" && <span className={styles.networkBadge}>{CLUSTER}</span>}
          <WalletMultiButton />
        </div>
      </header>

      <div className={styles.body}>
        {/* Memory sidebar */}
        <MemorySidebar agent={agent} memories={memories} loading={agentLoading} />

        {/* Chat area */}
        <main className={styles.chatArea}>
          <div className={styles.messages}>
            {messages.map(msg => (
              <MessageBubble key={msg.id} msg={msg} onShowProof={setProofTarget} />
            ))}
            {pollingMsg && (
              <div className={styles.pollingIndicator}>
                <div className={styles.spinnerSm} />
                {pollingMsg}
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {/* Input */}
          <div className={styles.inputRow}>
            <textarea
              ref={inputRef}
              className={styles.chatInput}
              rows={1}
              placeholder={
                !publicKey
                  ? "Connect wallet to use live mode, or just type to try demo mode…"
                  : agent
                  ? "Ask your copilot anything…"
                  : "Register an agent to start…"
              }
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              disabled={sending}
            />
            <button
              className={styles.sendBtn}
              onClick={send}
              disabled={sending || !input.trim()}
              aria-label="Send"
            >
              {sending ? <div className={styles.spinnerSm} /> : "↑"}
            </button>
          </div>

          {!publicKey && (
            <p className={styles.demoNote}>
              Demo mode — responses are simulated. Connect wallet for live onchain inference.
            </p>
          )}
        </main>
      </div>

      {/* Register modal */}
      {showRegister && (
        <RegisterModal onDone={() => { setShowRegister(false); refresh(); }} />
      )}

      {/* Proof drawer */}
      {proofTarget?.proofResult && (
        <ProofDrawer
          result={proofTarget.proofResult}
          sig={proofTarget.sig}
          onClose={() => setProofTarget(null)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Demo reply logic (no wallet)
// ---------------------------------------------------------------------------

function getDemoReply(input: string, memories: DecodedMemoryEvent[]): string {
  const lower = input.toLowerCase();

  if (/swap|ape|buy|trade|invest|usdc|sol|token/i.test(lower)) {
    return "Before you move on this: your memory trail shows a pattern of impulse entries after social momentum spikes. You wrote that you wanted smaller exploratory bets — under 250 USDC — and a 24-hour cooldown after hype. Does this trade fit that rule?";
  }
  if (/remember|memory|what do you know/i.test(lower)) {
    if (memories.length > 0) {
      return `I have ${memories.length} memory event${memories.length > 1 ? "s" : ""} anchored for you on devnet. Connect your wallet to see the full content.`;
    }
    return "I don't have any anchored memories for you yet. Tell me something you want to remember — a rule, a goal, or a lesson — and I'll store it.";
  }
  if (/goal|rule|lesson|policy/i.test(lower)) {
    return "Got it. In live mode I'd anchor that to your agent on Solana with a provable memory anchor. For now, tell me more — what's the context behind this rule?";
  }
  if (/hello|hi|hey/i.test(lower)) {
    return "Hey. I'm your onchain copilot. I remember your goals, rules, and the lessons you've written down. What are you thinking about doing?";
  }

  return "I hear you. In live mode I'd check that against your anchored memory and give you a verifiable response. Connect your wallet to try it for real.";
}
