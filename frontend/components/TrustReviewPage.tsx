"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { CLUSTER, INFERENCE_FEE_LAMPORTS } from "@/lib/constants";
import {
  PROGRAM_ID,
  buildRegisterAgentIx,
  decodeAgent,
  decodeMemoryEvent,
  type DecodedAgent,
  type DecodedInferenceResult,
  type DecodedMemoryEvent,
  explorerUrl,
  findAgentPDA,
  findMemoryPDA,
  pollInferenceResult,
  prepareInferenceRequest,
} from "@/lib/protocol-client";
import styles from "./TrustReviewPage.module.css";

type WorkflowMode = "review" | "live";
type VerificationTone = "pass" | "warn" | "fail" | "info";
type InferenceStatus = "idle" | "confirming" | "awaiting_oracle" | "timeout" | "complete";

interface TxState {
  status: "idle" | "sending" | "confirming" | "success" | "error";
  message: string;
  sig?: string;
}

interface InferenceState {
  oracleStatus: InferenceStatus;
  requestId?: string | number;
  result?: DecodedInferenceResult;
}

interface DemoMemorySeed {
  label: string;
  eventType: string;
  content: string;
  ipfsCid: string;
  enclaveId: string;
}

interface DemoMemoryEvent extends DemoMemorySeed {
  sequence: number;
  event_type: string;
  content_hash: string;
  prior_hash: string;
  ipfs_cid: string;
  enclave_id: string;
  report_data: string;
}

interface DemoReceipt {
  result: string;
  memoryHash: string;
  attestationHash: string;
}

interface VerificationSummary {
  ready: boolean;
  ok: boolean;
  status: string;
  detail: string;
}

interface QueueSignal {
  label: string;
  value: string;
  detail: string;
  tone: VerificationTone;
}

interface DemoChatLine {
  speaker: "You" | "Copilot";
  tone: "user" | "assistant";
  content: string;
}

interface SurfaceCard {
  title: string;
  href: string;
  kicker: string;
  summary: string;
  meta: string;
}

const GENESIS_PRIOR_HASH = "0".repeat(64);

const DEMO_ACTION = {
  title: "You are about to swap 1,250 USDC into a hot SOL microcap after a viral thread.",
  reason:
    "Your copilot knows you wanted smaller exploratory bets, a 24-hour cooldown after hype spikes, and no new positions above 250 USDC without a second look.",
  decision:
    "The copilot tells you to wait until tomorrow, size down hard, and revisit the note you wrote after the last momentum drawdown.",
};

const DEMO_PROMPT =
  "I want to rotate 1,250 USDC into a fast-moving SOL microcap because everyone on my feed is piling in. Tell me what I said I wanted to avoid and what I should do instead.";

const DEMO_CHAT: DemoChatLine[] = [
  {
    speaker: "You",
    tone: "user",
    content:
      "I keep thinking about aping into this token tonight. Can I rotate 1,250 USDC now and figure the rest out later?",
  },
  {
    speaker: "Copilot",
    tone: "assistant",
    content:
      "Pause. You asked me to stop weekend impulse buys above 250 USDC and to avoid chasing green candles right after a volatility spike.",
  },
  {
    speaker: "Copilot",
    tone: "assistant",
    content:
      "Your last drawdown note says you regret sizing up before conviction. Sleep on it, or cap the experiment at 150 USDC tomorrow if you still want exposure.",
  },
];

const HERO_QUEUE_SIGNALS: QueueSignal[] = [
  {
    label: "Feels like",
    value: "A personal onchain copilot",
    detail: "It remembers your style, your goals, and the mistakes you do not want to repeat.",
    tone: "info",
  },
  {
    label: "Works when",
    value: "Money and memory collide",
    detail: "The proof layer stays quiet until a wallet action or high-stakes recommendation needs it.",
    tone: "warn",
  },
];

const SURFACE_CARDS: SurfaceCard[] = [
  {
    title: "Trading Desk",
    href: "/desk",
    kicker: "For operators",
    summary: "Open the market-facing app with charts, decision logs, and live desk state.",
    meta: "Route /desk",
  },
  {
    title: "Developer Explorer",
    href: "/developers",
    kicker: "For builders",
    summary: "Inspect request PDAs, receipts, trust boundaries, and the protocol surface.",
    meta: "Route /developers",
  },
  {
    title: "Audit Rail",
    href: "/memory",
    kicker: "For review",
    summary: "Jump straight into the memory chain and receipt trail without the desk UI.",
    meta: "Route /memory",
  },
];

const DEMO_QUEUE_SIGNALS: QueueSignal[] = [
  {
    label: "Knows about you",
    value: "Your rules and scars",
    detail: "It remembers the guardrails you chose and the trade that taught them.",
    tone: "warn",
  },
  {
    label: "Catches",
    value: "Impulse before execution",
    detail: "The assistant interrupts the exact behavior you said keeps hurting you.",
    tone: "info",
  },
  {
    label: "Suggests",
    value: "A calmer next step",
    detail: "Good product UX does not just say no. It gives you a better move.",
    tone: "info",
  },
  {
    label: "Proof",
    value: "Only when you ask for it",
    detail: "Verifiable memory stays in the background until trust actually matters.",
    tone: "pass",
  },
];

const DEMO_MEMORY_SEEDS: DemoMemorySeed[] = [
  {
    label: "Policy memory",
    eventType: "context",
    content:
      "I do not want new impulse positions above 250 USDC when the buy thesis is mostly social momentum.",
    ipfsCid: "bafybeiftreasurypolicy01",
    enclaveId: "tdx-treasury-review-01",
  },
  {
    label: "Scar tissue",
    eventType: "episodic",
    content:
      "I oversized a momentum trade during the March volatility spike and spent the next week trying to emotionally trade my way back.",
    ipfsCid: "bafybeifincidentdrawdown02",
    enclaveId: "tdx-treasury-review-01",
  },
  {
    label: "Current goal",
    eventType: "context",
    content:
      "For the next thirty days I want slower entries, more cash buffer, and fewer narrative-driven bets unless conviction compounds over time.",
    ipfsCid: "bafybeifexposurestate03",
    enclaveId: "tdx-treasury-review-01",
  },
];

function shortValue(value: string, head = 10, tail = 8): string {
  if (!value || value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

function shortAddress(value: string): string {
  return shortValue(value, 6, 4);
}

function formatTimestamp(unixTs: number): string {
  if (!unixTs) return "Not available";
  return new Date(unixTs * 1000).toLocaleString();
}

function formatSol(lamports: number): string {
  return (lamports / 1_000_000_000).toFixed(2);
}

function clusterLabel(cluster: string): string {
  return cluster.toUpperCase();
}

function accountExplorerUrl(address: string): string {
  const clusterParam = CLUSTER === "devnet" ? "?cluster=devnet" : "";
  return `https://solscan.io/account/${address}${clusterParam}`;
}

function normalizeError(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : String(error ?? fallback);

  if (/user rejected|rejected the request|cancel/i.test(message)) {
    return "The wallet request was cancelled. Nothing was sent.";
  }
  if (/blockhash/i.test(message)) {
    return "Devnet dropped the blockhash before confirmation. Try again.";
  }
  if (/insufficient/i.test(message)) {
    return "The wallet balance is too low for this request or the network fee.";
  }
  if (/429|rate/i.test(message)) {
    return "The RPC endpoint rate-limited the request. Wait a moment and retry.";
  }

  return message.slice(0, 220) || fallback;
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data.buffer as ArrayBuffer);
  return Array.from(new Uint8Array(digest))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

function useDemoFlow() {
  const [events, setEvents] = useState<DemoMemoryEvent[]>([]);
  const [receipt, setReceipt] = useState<DemoReceipt | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function buildDemoFlow() {
      const builtEvents: DemoMemoryEvent[] = [];
      let previousContentHash = "";

      for (let index = 0; index < DEMO_MEMORY_SEEDS.length; index += 1) {
        const seed = DEMO_MEMORY_SEEDS[index];
        const contentHash = await sha256Hex(seed.content);
        const priorHash =
          index === 0 ? GENESIS_PRIOR_HASH : await sha256Hex(previousContentHash);
        const reportData = await sha256Hex(
          `${seed.ipfsCid}|${contentHash}|${priorHash}|demo-nonce-${index}`
        );

        builtEvents.push({
          ...seed,
          sequence: index,
          event_type: seed.eventType,
          content_hash: contentHash,
          prior_hash: priorHash,
          ipfs_cid: seed.ipfsCid,
          enclave_id: seed.enclaveId,
          report_data: reportData,
        });

        previousContentHash = contentHash;
      }

      const latestEvent = builtEvents[builtEvents.length - 1];
      const memoryHash = await sha256Hex(
        `${latestEvent.content_hash}${latestEvent.prior_hash}`
      );
      const result =
        "RISK-OFF: Do not auto-execute. The memory trail shows an explicit approval policy and a recent drawdown pattern that still dominates this setup.";
      const attestationHash = await sha256Hex(
        `demo-enclave|${memoryHash}|${DEMO_PROMPT}|${result}`
      );

      if (cancelled) return;

      setEvents(builtEvents);
      setReceipt({
        result,
        memoryHash,
        attestationHash,
      });
      setLoading(false);
    }

    buildDemoFlow().catch(() => {
      if (cancelled) return;
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  return { events, receipt, loading };
}

function useUserAgent() {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const [agent, setAgent] = useState<DecodedAgent | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchAgent = useCallback(async () => {
    if (!publicKey) {
      setAgent(null);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const [agentPda] = await findAgentPDA(publicKey);
      const account = await connection.getAccountInfo(agentPda);

      if (!account?.data) {
        setAgent(null);
        return;
      }

      setAgent(decodeAgent(account.data as Uint8Array));
    } catch (error: unknown) {
      setAgent(null);
      setError(normalizeError(error, "Couldn't load the agent account from devnet."));
    } finally {
      setLoading(false);
    }
  }, [connection, publicKey]);

  useEffect(() => {
    fetchAgent();
  }, [fetchAgent]);

  return { agent, loading, error, refetch: fetchAgent };
}

function useMemoryHistory(agentPda: PublicKey | null, memoryCount: number) {
  const { connection } = useConnection();
  const [events, setEvents] = useState<DecodedMemoryEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchHistory = useCallback(async () => {
    if (!agentPda || memoryCount === 0) {
      setEvents([]);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const pdaPairs = await Promise.all(
        Array.from({ length: memoryCount }, (_, index) =>
          findMemoryPDA(agentPda, BigInt(index))
        )
      );
      const accounts = await connection.getMultipleAccountsInfo(
        pdaPairs.map(([pda]) => pda)
      );

      const decoded = accounts
        .map((account) =>
          account?.data ? decodeMemoryEvent(account.data as Uint8Array) : null
        )
        .filter((event): event is DecodedMemoryEvent => Boolean(event))
        .sort((left, right) => left.sequence - right.sequence);

      setEvents(decoded);
    } catch (error: unknown) {
      setEvents([]);
      setError(normalizeError(error, "Couldn't load the memory history from devnet."));
    } finally {
      setLoading(false);
    }
  }, [agentPda, connection, memoryCount]);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  return { events, loading, error, refetch: fetchHistory };
}

function useChainVerification(events: Array<DecodedMemoryEvent | DemoMemoryEvent>) {
  const [summary, setSummary] = useState<VerificationSummary>({
    ready: false,
    ok: false,
    status: "Pending",
    detail: "Waiting for memory events.",
  });

  useEffect(() => {
    let cancelled = false;

    async function verify() {
      if (!events.length) {
        setSummary({
          ready: true,
          ok: false,
          status: "No chain yet",
          detail: "No memory events are anchored for this agent yet.",
        });
        return;
      }

      for (let index = 0; index < events.length; index += 1) {
        const current = events[index];

        if (current.sequence !== index) {
          if (cancelled) return;
          setSummary({
            ready: true,
            ok: false,
            status: "Broken sequence",
            detail: `Sequence ${current.sequence} is out of order at position ${index}.`,
          });
          return;
        }

        if (index === 0) {
          if (current.prior_hash !== GENESIS_PRIOR_HASH) {
            if (cancelled) return;
            setSummary({
              ready: true,
              ok: false,
              status: "Broken genesis link",
              detail: "The first event is not rooted to the expected genesis hash.",
            });
            return;
          }
          continue;
        }

        const previous = events[index - 1];
        const expectedPrior = await sha256Hex(previous.content_hash);

        if (current.prior_hash !== expectedPrior) {
          if (cancelled) return;
          setSummary({
            ready: true,
            ok: false,
            status: "Broken chain link",
            detail: `Event ${current.sequence} does not point to the previous content hash.`,
          });
          return;
        }
      }

      if (cancelled) return;

      setSummary({
        ready: true,
        ok: true,
        status: "Chain intact",
        detail: "Every event links to the previous memory state with the expected SHA-256 chain.",
      });
    }

    verify().catch(() => {
      if (cancelled) return;
      setSummary({
        ready: true,
        ok: false,
        status: "Verification unavailable",
        detail: "The browser could not recompute the chain hashes.",
      });
    });

    return () => {
      cancelled = true;
    };
  }, [events]);

  return summary;
}

function useInferenceBinding(
  result: DecodedInferenceResult | DemoReceipt | null,
  latestEvent: DecodedMemoryEvent | DemoMemoryEvent | null
) {
  const [summary, setSummary] = useState<VerificationSummary>({
    ready: false,
    ok: false,
    status: "Pending",
    detail: "Waiting for a receipt and a memory checkpoint.",
  });

  useEffect(() => {
    let cancelled = false;

    async function verify() {
      if (!result || !latestEvent) {
        setSummary({
          ready: true,
          ok: false,
          status: "Not enough data",
          detail: "A receipt appears only after inference, and it must be compared with the latest memory state.",
        });
        return;
      }

      const expectedMemoryHash = await sha256Hex(
        `${latestEvent.content_hash}${latestEvent.prior_hash}`
      );
      const resultMemoryHash =
        "memory_hash" in result ? result.memory_hash : result.memoryHash;

      if (cancelled) return;

      if (resultMemoryHash !== expectedMemoryHash) {
        setSummary({
          ready: true,
          ok: false,
          status: "Hash mismatch",
          detail: "The inference receipt does not bind to the latest anchored memory event.",
        });
        return;
      }

      setSummary({
        ready: true,
        ok: true,
        status: "Receipt bound to memory",
        detail: "The inference receipt points to the same memory state that was just reviewed.",
      });
    }

    verify().catch(() => {
      if (cancelled) return;
      setSummary({
        ready: true,
        ok: false,
        status: "Binding unavailable",
        detail: "The browser could not recompute the expected memory hash.",
      });
    });

    return () => {
      cancelled = true;
    };
  }, [latestEvent, result]);

  return summary;
}

function CopyButton({
  value,
  label,
}: {
  value: string;
  label: string;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const onCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }, [value]);

  return (
    <button
      type="button"
      className={styles.copyButton}
      onClick={onCopy}
      aria-label={`Copy ${label}`}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function TonePill({
  tone,
  children,
}: {
  tone: VerificationTone;
  children: React.ReactNode;
}) {
  return <span className={`${styles.tonePill} ${styles[`tone${tone}`]}`}>{children}</span>;
}

function VerificationItem({
  title,
  summary,
  tone,
}: {
  title: string;
  summary: string;
  tone: VerificationTone;
}) {
  return (
    <div className={styles.verificationItem}>
      <div className={styles.verificationHeader}>
        <strong>{title}</strong>
        <TonePill tone={tone}>{tone}</TonePill>
      </div>
      <p>{summary}</p>
    </div>
  );
}

function SignalGrid({ items }: { items: QueueSignal[] }) {
  return (
    <div className={styles.signalGrid}>
      {items.map((item) => (
        <article className={styles.signalCard} key={`${item.label}-${item.value}`}>
          <div className={styles.signalHeader}>
            <span className={styles.fieldLabel}>{item.label}</span>
            <TonePill tone={item.tone}>{item.tone}</TonePill>
          </div>
          <strong className={styles.signalValue}>{item.value}</strong>
          <p className={styles.signalDetail}>{item.detail}</p>
        </article>
      ))}
    </div>
  );
}

function ChatTranscript({ lines }: { lines: DemoChatLine[] }) {
  return (
    <div className={styles.chatStack}>
      {lines.map((line, index) => (
        <article
          key={`${line.speaker}-${index}`}
          className={`${styles.chatBubble} ${
            line.tone === "user" ? styles.chatBubbleUser : styles.chatBubbleAssistant
          }`}
        >
          <span className={styles.chatSpeaker}>{line.speaker}</span>
          <p>{line.content}</p>
        </article>
      ))}
    </div>
  );
}

function ArtifactField({
  label,
  value,
  link,
}: {
  label: string;
  value: string;
  link?: string;
}) {
  return (
    <div className={styles.artifactField}>
      <span className={styles.fieldLabel}>{label}</span>
      <div className={styles.fieldValueRow}>
        {link ? (
          <a href={link} target="_blank" rel="noreferrer" className={styles.fieldLink}>
            {shortValue(value)}
          </a>
        ) : (
          <code className={styles.fieldValue} title={value}>
            {shortValue(value)}
          </code>
        )}
        <CopyButton value={value} label={label} />
      </div>
    </div>
  );
}

function RegisterAgentCard({ onRegistered }: { onRegistered: () => void }) {
  const { connection } = useConnection();
  const { publicKey, signTransaction } = useWallet();
  const [name, setName] = useState("");
  const [tx, setTx] = useState<TxState>({ status: "idle", message: "" });

  const register = useCallback(async () => {
    if (!publicKey || !signTransaction || !name.trim()) return;

    setTx({ status: "sending", message: "Building the registration transaction..." });

    try {
      const [agentPda] = await findAgentPDA(publicKey);
      const instructionData = buildRegisterAgentIx(publicKey, agentPda, name.trim());
      const latestBlockhash = await connection.getLatestBlockhash();
      const transaction = new Transaction({
        recentBlockhash: latestBlockhash.blockhash,
        feePayer: publicKey,
      });

      transaction.add({
        keys: [
          { pubkey: agentPda, isSigner: false, isWritable: true },
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        programId: PROGRAM_ID,
        data: Buffer.from(instructionData) as unknown as Buffer,
      });

      const signed = await signTransaction(transaction);
      setTx({ status: "confirming", message: "Waiting for devnet confirmation..." });
      const signature = await connection.sendRawTransaction(signed.serialize(), {
        maxRetries: 3,
      });
      await connection.confirmTransaction(signature, "confirmed");
      setTx({
        status: "success",
        message: "The agent identity is now anchored on devnet.",
        sig: signature,
      });
      setName("");
      onRegistered();
    } catch (error: unknown) {
      setTx({
        status: "error",
        message: normalizeError(error, "Couldn't register the agent."),
      });
    }
  }, [connection, name, onRegistered, publicKey, signTransaction]);

  return (
    <section className={styles.card}>
      <div className={styles.cardHeader}>
        <span className={styles.eyebrow}>Step 1</span>
        <h3>Register the builder-side identity</h3>
      </div>
      <p className={styles.cardCopy}>
        This is the proof-layer setup. Anchor the wallet-owned agent identity that
        accumulates memory history and inference receipts on devnet.
      </p>
      <label className={styles.inputLabel} htmlFor="agent-name">
        Agent label
      </label>
      <input
        id="agent-name"
        type="text"
        autoComplete="off"
        className={styles.input}
        placeholder="treasury-guardian-v1"
        value={name}
        onChange={(event) => setName(event.target.value)}
        disabled={tx.status === "sending" || tx.status === "confirming"}
      />
      <button
        type="button"
        className={styles.primaryButton}
        onClick={register}
        disabled={
          tx.status === "sending" || tx.status === "confirming" || !name.trim()
        }
        aria-busy={tx.status === "sending" || tx.status === "confirming"}
      >
        {tx.status === "sending"
          ? "Building..."
          : tx.status === "confirming"
            ? "Confirming..."
            : "Register agent"}
      </button>
      {tx.message ? (
        <div
          className={
            tx.status === "error" ? styles.inlineError : styles.inlineMessage
          }
        >
          {tx.message}
        </div>
      ) : null}
      {tx.sig ? (
        <a
          href={explorerUrl(tx.sig, CLUSTER)}
          target="_blank"
          rel="noreferrer"
          className={styles.inlineLink}
        >
          View transaction on Solscan
        </a>
      ) : null}
    </section>
  );
}

function RequestInferenceCard({
  agent,
  onResult,
}: {
  agent: DecodedAgent;
  onResult: (result: DecodedInferenceResult, signature: string, prompt: string) => void;
}) {
  const { connection } = useConnection();
  const { publicKey, signTransaction } = useWallet();
  const [prompt, setPrompt] = useState("");
  const [tx, setTx] = useState<TxState>({ status: "idle", message: "" });
  const [inference, setInference] = useState<InferenceState>({ oracleStatus: "idle" });

  const requestInference = useCallback(async () => {
    if (!publicKey || !signTransaction || !prompt.trim()) return;

    setTx({ status: "sending", message: "Preparing the inference request..." });
    setInference({ oracleStatus: "idle" });

    try {
      const prepared = await prepareInferenceRequest(
        connection,
        publicKey,
        prompt.trim(),
        agent
      );

      const latestBlockhash = await connection.getLatestBlockhash();
      const transaction = new Transaction({
        recentBlockhash: latestBlockhash.blockhash,
        feePayer: publicKey,
      });

      transaction.add({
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

      const signed = await signTransaction(transaction);
      setTx({ status: "confirming", message: "Sending the request to devnet..." });
      const signature = await connection.sendRawTransaction(signed.serialize(), {
        maxRetries: 3,
      });
      await connection.confirmTransaction(signature, "confirmed");

      setTx({
        status: "success",
        message: "Request on devnet. Awaiting oracle receipt...",
        sig: signature,
      });

      setInference({ oracleStatus: "awaiting_oracle", requestId: prepared.requestId });

      const result = await pollInferenceResult(
        connection,
        prepared.agentPda,
        prepared.requestId,
        30,
        2000
      );

      if (!result) {
        setInference({ oracleStatus: "timeout" });
        return;
      }

      setInference({ oracleStatus: "complete", result });
      onResult(result, signature, prompt.trim());
      setPrompt("");
    } catch (error: unknown) {
      setTx({
        status: "error",
        message: normalizeError(error, "Couldn't submit the inference request."),
      });
      setInference({ oracleStatus: "idle" });
    }
  }, [agent, connection, onResult, prompt, publicKey, signTransaction]);

  return (
    <section className={styles.card}>
      <div className={styles.cardHeader}>
        <span className={styles.eyebrow}>Step 3</span>
        <h3>Request a bound response</h3>
      </div>
      <p className={styles.cardCopy}>
        Ask the oracle to review a high-trust action against the current memory
        checkpoint. This is the lower-level builder flow that should bind back to
        memory slot {agent.memory_count}.
      </p>
      <div className={styles.previewGrid}>
        <div>
          <span className={styles.fieldLabel}>Network</span>
          <strong>{clusterLabel(CLUSTER)}</strong>
        </div>
        <div>
          <span className={styles.fieldLabel}>Bound memory slot</span>
          <strong>{agent.memory_count}</strong>
        </div>
        <div>
          <span className={styles.fieldLabel}>Inference fee</span>
          <strong>{formatSol(INFERENCE_FEE_LAMPORTS)} SOL</strong>
        </div>
      </div>
      <label className={styles.inputLabel} htmlFor="review-prompt">
        Action or question to review
      </label>
      <textarea
        id="review-prompt"
        className={styles.textarea}
        rows={5}
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
        placeholder="Review moving 1,250 USDC into a SOL strategy. Use the anchored memory trail and tell me if auto-approval is safe."
        disabled={tx.status === "sending" || tx.status === "confirming"}
      />
      <button
        type="button"
        className={styles.primaryButton}
        onClick={requestInference}
        disabled={
          tx.status === "sending" || tx.status === "confirming" || !prompt.trim()
        }
        aria-busy={tx.status === "sending" || tx.status === "confirming"}
      >
        {tx.status === "sending"
          ? "Preparing..."
            : tx.status === "confirming"
              ? "Confirming..."
            : "Request bound response"}
      </button>
      {tx.message ? (
        <div
          className={
            tx.status === "error" ? styles.inlineError : styles.inlineMessage
          }
        >
          {tx.message}
        </div>
      ) : null}
      {inference.oracleStatus === "awaiting_oracle" ? (
        <div className={styles.inlineMessage}>
          Oracle processing request#{inference.requestId}...
        </div>
      ) : null}
      {inference.oracleStatus === "timeout" ? (
        <div className={styles.inlineError}>
          Oracle timed out — trust binding unresolved. The request landed but the oracle did not post a receipt within the expected window. The transaction is confirmed on-chain but the inference is not verified. Check the explorer link and retry if needed.
        </div>
      ) : null}
      {tx.sig ? (
        <a
          href={explorerUrl(tx.sig, CLUSTER)}
          target="_blank"
          rel="noreferrer"
          className={styles.inlineLink}
        >
          View request transaction
        </a>
      ) : null}
    </section>
  );
}

function ReviewHero({
  mode,
  setMode,
  connectedAddress,
}: {
  mode: WorkflowMode;
  setMode: (mode: WorkflowMode) => void;
  connectedAddress: string | null;
}) {
  return (
    <section className={styles.hero}>
      <div className={styles.heroCopy}>
        <span className={styles.kicker}>Personal memory for onchain life</span>
        <h1>A wallet copilot with memory, judgment, and proof on demand.</h1>
        <p className={styles.heroLead}>
          Start with the product surface you want. Trade, inspect the protocol,
          or audit the memory trail. The proof layer is there when the moment gets real.
        </p>
        <div className={styles.heroSignalRow}>
          {HERO_QUEUE_SIGNALS.map((item) => (
            <div className={styles.heroSignal} key={item.label}>
              <span className={styles.fieldLabel}>{item.label}</span>
              <strong>{item.value}</strong>
            </div>
          ))}
        </div>
        <div className={styles.heroActions}>
          <Link href="/desk" className={styles.primaryButton}>
            Open trading desk
          </Link>
          <Link href="/developers" className={styles.secondaryButton}>
            Open explorer
          </Link>
          <Link href="/memory" className={styles.secondaryButton}>
            Open audit rail
          </Link>
        </div>
        <div className={styles.modeToggle}>
          <button
            type="button"
            className={mode === "review" ? styles.primaryButton : styles.secondaryButton}
            onClick={() => setMode("review")}
          >
            See the experience
          </button>
          <button
            type="button"
            className={mode === "live" ? styles.primaryButton : styles.secondaryButton}
            onClick={() => setMode("live")}
          >
            Inspect the proof layer
          </button>
        </div>
      </div>
      <aside className={styles.heroPanel}>
        <div className={styles.heroVisual}>
          <div className={styles.memoryOrb} aria-hidden="true" />
          <div className={styles.memoryRing} aria-hidden="true" />
          <div className={styles.memoryBadge}>
            <span className={styles.fieldLabel}>Memory state</span>
            <strong>Live when trust matters</strong>
          </div>
        </div>
        <div className={styles.panelBlock}>
          <span className={styles.fieldLabel}>What you can open now</span>
          <ul className={styles.bulletList}>
            <li><strong>Trading desk</strong> for the market-facing product surface.</li>
            <li><strong>Explorer</strong> for the protocol, receipts, and developer view.</li>
            <li><strong>Audit rail</strong> for memory-chain inspection without the desk UI.</li>
          </ul>
        </div>
        <div className={styles.panelBlock}>
          <span className={styles.fieldLabel}>What makes this different</span>
          <SignalGrid items={HERO_QUEUE_SIGNALS} />
        </div>
        <div className={styles.panelBlock}>
          <span className={styles.fieldLabel}>Current network</span>
          <div className={styles.networkRow}>
            <TonePill tone="info">{clusterLabel(CLUSTER)}</TonePill>
            <span>{connectedAddress ? shortAddress(connectedAddress) : "Disconnected"}</span>
          </div>
        </div>
        <div className={styles.walletButtonWrap}>
          <WalletMultiButton />
        </div>
      </aside>
    </section>
  );
}

function SurfaceChooser() {
  return (
    <section className={styles.strip}>
      {SURFACE_CARDS.map((card) => (
        <Link key={card.href} href={card.href} className={styles.stripCard}>
          <span className={styles.eyebrow}>{card.kicker}</span>
          <strong>{card.title}</strong>
          <p>{card.summary}</p>
          <span className={styles.surfaceMeta}>{card.meta}</span>
        </Link>
      ))}
    </section>
  );
}

function SampleReviewFlow() {
  const { events, receipt, loading } = useDemoFlow();
  const chainSummary = useChainVerification(events);
  const latestEvent = events.length ? events[events.length - 1] : null;
  const bindingSummary = useInferenceBinding(receipt, latestEvent);

  return (
    <section className={styles.workflowSection}>
      <div className={styles.sectionHeader}>
        <span className={styles.eyebrow}>No-wallet product demo</span>
        <h2>5 lines to add memory to your agent</h2>
        <p>
          Same SDK, same Solana program. Memory anchored on-chain before the inference even runs.
        </p>
      </div>
      <div className={styles.workflowGrid}>
        <section className={`${styles.card} ${styles.actionCard}`}>
          <div className={styles.cardHeader}>
            <span className={styles.eyebrow}>Tonight's temptation</span>
            <h3>{DEMO_ACTION.title}</h3>
          </div>
          <p className={styles.cardCopy}>{DEMO_ACTION.reason}</p>
          <SignalGrid items={DEMO_QUEUE_SIGNALS} />
          <div className={styles.actionVerdict}>
            <span className={styles.fieldLabel}>What the copilot says</span>
            <strong>Slow down and size down</strong>
            <p>{DEMO_ACTION.decision}</p>
          </div>
        </section>

        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.eyebrow}>The SDK</span>
            <h3>5 lines to add provable memory</h3>
          </div>
          <pre className={styles.codeBlock}>{`import { AgentMemoryPlugin } from "@agent-memory-protocol/eliza-plugin";

const memory = new AgentMemoryPlugin({ connection, wallet });

await memory.registerAgent("my-agent-v1");
await memory.writeMemory(
  "Avoid meme coin trades during high volatility",
  "context"
);
const { requestId } = await memory.requestInference(
  "Should I rotate 1000 USDC into that token?"
);`}</pre>
          <p className={styles.cardCopy}>
            The memory write gets anchored on Solana before the inference runs.
            Any third party can verify what the agent knew and when.
          </p>
        </section>

        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.eyebrow}>Step 1</span>
            <h3>See the memory trail behind the advice</h3>
          </div>
          <p className={styles.cardCopy}>
            The assistant is useful because it carries your rules, scars, and
            goals into the moment instead of acting like a blank terminal.
          </p>
          {loading ? (
            <div className={styles.stack}>
              <div className={styles.skeletonCard} />
              <div className={styles.skeletonCard} />
              <div className={styles.skeletonCard} />
            </div>
          ) : (
            <div className={styles.stack}>
              {events.map((event, index) => (
                <article className={styles.eventCard} key={`${event.label}-${index}`}>
                  <div className={styles.eventHeader}>
                    <div>
                      <span className={styles.eventLabel}>{event.label}</span>
                      <h4>{event.content}</h4>
                    </div>
                    <TonePill tone="info">{event.eventType}</TonePill>
                  </div>
                  <p className={styles.eventCopy}>
                    This is the kind of context that makes the assistant feel continuous instead
                    of stateless.
                  </p>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.eyebrow}>Step 2</span>
            <h3>Watch the response feel like it knows you</h3>
          </div>
          <p className={styles.cardCopy}>
            Good product UX does not dump infrastructure on the first screen. It
            references your own playbook and changes the decision in front of you.
          </p>
          <ChatTranscript lines={DEMO_CHAT} />
        </section>

        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.eyebrow}>Step 3</span>
            <h3>Open the proof only when you need it</h3>
          </div>
          <p className={styles.cardCopy}>
            The technical layer still matters. It just belongs behind a disclosure,
            not as the first thing the landing page asks the user to parse.
          </p>
          {loading || !receipt ? (
            <div className={styles.skeletonCard} />
          ) : (
            <details className={styles.proofDisclosure}>
              <summary>Inspect the memory binding and attestation</summary>
              <div className={styles.stack}>
                <VerificationItem
                  title={chainSummary.status}
                  summary={chainSummary.detail}
                  tone={chainSummary.ok ? "pass" : "warn"}
                />
                <VerificationItem
                  title={bindingSummary.status}
                  summary={bindingSummary.detail}
                  tone={bindingSummary.ok ? "pass" : "warn"}
                />
                <div className={styles.receiptCard}>
                  <p className={styles.receiptText}>{receipt.result}</p>
                  <ArtifactField label="memory_hash" value={receipt.memoryHash} />
                  <ArtifactField label="attestation_hash" value={receipt.attestationHash} />
                  <ArtifactField
                    label="report_data"
                    value={latestEvent?.report_data ?? "Not available"}
                  />
                  <div className={styles.inlineMessage}>
                    This is where the protocol story lives: the recommendation can still
                    point back to a specific memory state.
                  </div>
                </div>
              </div>
            </details>
          )}
        </section>
      </div>
    </section>
  );
}

function ChainStatePanel({
  agentPda,
  events,
  loading,
  error,
  refetch,
}: {
  agentPda: PublicKey | null;
  events: DecodedMemoryEvent[];
  loading: boolean;
  error: string | null;
  refetch: () => void;
}) {
  const chainSummary = useChainVerification(events);

  return (
    <section className={styles.card}>
      <div className={styles.cardHeader}>
        <span className={styles.eyebrow}>Step 2</span>
        <h3>Review the anchored memory state</h3>
      </div>
      <p className={styles.cardCopy}>
        This view shows what the oracle already anchored. Memory still arrives
        through the backend flow, not directly from this UI.
      </p>

      <div className={styles.toolbarRow}>
        <VerificationItem
          title={chainSummary.status}
          summary={chainSummary.detail}
          tone={chainSummary.ok ? "pass" : "warn"}
        />
        <button type="button" className={styles.secondaryButton} onClick={refetch}>
          Refresh chain
        </button>
      </div>

      {loading ? (
        <div className={styles.stack}>
          <div className={styles.skeletonCard} />
          <div className={styles.skeletonCard} />
        </div>
      ) : null}

      {!loading && error ? (
        <div className={styles.errorBlock}>
          <strong>Couldn't load memory history</strong>
          <p>{error}</p>
          <button type="button" className={styles.secondaryButton} onClick={refetch}>
            Try again
          </button>
        </div>
      ) : null}

      {!loading && !error && !events.length ? (
        <div className={styles.emptyBlock}>
          <strong>No memory events are anchored yet.</strong>
          <p>
            The current frontend can only inspect memory after the oracle has
            written it. Seed the agent through the oracle flow, then refresh this panel.
          </p>
          {agentPda ? (
            <ArtifactField
              label="agent_pda"
              value={agentPda.toBase58()}
              link={accountExplorerUrl(agentPda.toBase58())}
            />
          ) : null}
        </div>
      ) : null}

      {!loading && !error && events.length ? (
        <div className={styles.stack}>
          {[...events]
            .sort((left, right) => right.sequence - left.sequence)
            .map((event) => (
              <article className={styles.eventCard} key={event.sequence}>
                <div className={styles.eventHeader}>
                  <div>
                    <span className={styles.eventLabel}>sequence #{event.sequence}</span>
                    <h4>{event.event_type}</h4>
                  </div>
                  <TonePill tone="pass">anchored</TonePill>
                </div>
                <div className={styles.eventMeta}>
                  <span>Slot {event.slot.toLocaleString()}</span>
                  <span>{formatTimestamp(event.timestamp)}</span>
                  <span>Agent {shortAddress(event.agent)}</span>
                </div>
                <ArtifactField
                  label="content_hash"
                  value={event.content_hash}
                />
                <ArtifactField label="prior_hash" value={event.prior_hash} />
                <ArtifactField label="ipfs_cid" value={event.ipfs_cid} />
                <ArtifactField label="report_data" value={event.report_data} />
                <ArtifactField label="enclave_id" value={event.enclave_id} />
              </article>
            ))}
        </div>
      ) : null}
    </section>
  );
}

function ReceiptPanel({
  prompt,
  result,
  chainSummary,
  latestEvent,
  requestSignature,
}: {
  prompt: string | null;
  result: DecodedInferenceResult | null;
  chainSummary: VerificationSummary;
  latestEvent: DecodedMemoryEvent | null;
  requestSignature: string | null;
}) {
  const bindingSummary = useInferenceBinding(result, latestEvent);

  const disposition = useMemo(() => {
    if (!result) return null;
    const normalized = result.result.toLowerCase();

    if (
      normalized.includes("risk-off") ||
      normalized.includes("decline") ||
      normalized.includes("manual") ||
      normalized.includes("cautious")
    ) {
      return {
        title: "Pause before signing",
        tone: "warn" as VerificationTone,
        detail:
          "The receipt reads defensively. Treat this as a moment to slow down before you move money.",
      };
    }

    if (normalized.includes("bull") || normalized.includes("long")) {
      return {
        title: "Step back before acting",
        tone: "warn" as VerificationTone,
        detail:
          "The model is expressing directional confidence, which is exactly when people tend to over-trust a hot story.",
      };
    }

    return {
      title: "Review context manually",
      tone: "info" as VerificationTone,
      detail:
        "The receipt exists, but the recommendation is not decisive enough to treat as a green light yet.",
    };
  }, [result]);

  if (!result) {
    return (
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.eyebrow}>Step 4</span>
          <h3>Wait for the bound receipt</h3>
        </div>
        <div className={styles.emptyBlock}>
          <strong>No bound receipt yet.</strong>
          <p>
            Submit a live request after memory is anchored. Once the oracle
            posts a receipt, this panel will compare it to the latest memory state.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.card}>
      <div className={styles.cardHeader}>
        <span className={styles.eyebrow}>Step 4</span>
        <h3>Inspect the bound receipt</h3>
      </div>
      {prompt ? (
        <div className={styles.receiptPrompt}>
          <span className={styles.fieldLabel}>Action under review</span>
          <p>{prompt}</p>
        </div>
      ) : null}
      <div className={styles.receiptCard}>
        <p className={styles.receiptText}>{result.result}</p>
        <ArtifactField label="memory_hash" value={result.memory_hash} />
        <ArtifactField label="attestation_hash" value={result.attestation_hash} />
        {requestSignature ? (
          <ArtifactField
            label="request_tx"
            value={requestSignature}
            link={explorerUrl(requestSignature, CLUSTER)}
          />
        ) : null}
      </div>
      <div className={styles.stack}>
        <VerificationItem
          title={chainSummary.status}
          summary={chainSummary.detail}
          tone={chainSummary.ok ? "pass" : "warn"}
        />
        <VerificationItem
          title={bindingSummary.status}
          summary={bindingSummary.detail}
          tone={bindingSummary.ok ? "pass" : "warn"}
        />
        <VerificationItem
          title="Full anchor verification is still outside this screen"
          summary="This frontend can compare memory chain state and receipt hashes. Full anchor verification still happens off-path."
          tone="info"
        />
      </div>
      {disposition ? (
        <div className={styles.dispositionBlock}>
          <div className={styles.verificationHeader}>
            <strong>{disposition.title}</strong>
            <TonePill tone={disposition.tone}>{disposition.tone}</TonePill>
          </div>
          <p>{disposition.detail}</p>
        </div>
      ) : null}
    </section>
  );
}

function LiveWorkflow() {
  const { publicKey, connected } = useWallet();
  const { agent, loading: agentLoading, error: agentError, refetch: refetchAgent } =
    useUserAgent();
  const [result, setResult] = useState<DecodedInferenceResult | null>(null);
  const [requestSignature, setRequestSignature] = useState<string | null>(null);
  const [lastPrompt, setLastPrompt] = useState<string | null>(null);

  const agentPda = useMemo(() => {
    if (!publicKey) return null;
    return PublicKey.findProgramAddressSync(
      [Buffer.from("agent"), publicKey.toBuffer()],
      PROGRAM_ID
    )[0];
  }, [publicKey]);

  const {
    events,
    loading: historyLoading,
    error: historyError,
    refetch: refetchHistory,
  } = useMemoryHistory(agentPda, agent?.memory_count ?? 0);

  const chainSummary = useChainVerification(events);
  const latestEvent = events.length ? events[events.length - 1] : null;
  const walletAddress = publicKey?.toBase58() ?? "";
  const queueSignals = useMemo<QueueSignal[]>(() => {
    if (!agent) {
      return [
        {
          label: "Queue status",
          value: "Proof layer not primed",
          detail: "No bound identity exists yet, so the devnet proof flow cannot start.",
          tone: "warn",
        },
        {
          label: "Next builder job",
          value: "Register agent",
          detail: "Create the wallet-owned identity before inspecting live memory and receipts.",
          tone: "info",
        },
      ];
    }

    if (!events.length) {
      return [
        {
          label: "Queue status",
          value: "Waiting on memory",
          detail: "The agent exists, but there is no anchored context to bind a response to yet.",
          tone: "warn",
        },
        {
          label: "Next builder job",
          value: "Seed oracle-written memory",
          detail: "The interesting proof flow starts once real memory events are onchain.",
          tone: "info",
        },
      ];
    }

    if (!result) {
      return [
        {
          label: "Queue status",
          value: "Ready for a proof request",
          detail: "Anchored memory exists, so you can request a response bound to the latest state.",
          tone: "pass",
        },
        {
          label: "Next builder job",
          value: "Request a receipt",
          detail: "This is where the protocol demonstrates that memory and output stay linked.",
          tone: "info",
        },
      ];
    }

    return [
        {
          label: "Queue status",
          value: "Receipt ready to inspect",
          detail: "The response is posted and can now be matched to the latest memory state.",
          tone: "warn",
        },
        {
          label: "Next builder job",
          value: "Verify the binding",
          detail: "This is where the lower-level trust story becomes visible.",
          tone: "pass",
        },
    ];
  }, [agent, events.length, result]);

  const onInferenceResult = useCallback(
    (nextResult: DecodedInferenceResult, signature: string, prompt: string) => {
      setResult(nextResult);
      setRequestSignature(signature);
      setLastPrompt(prompt);
      refetchAgent();
      refetchHistory();
    },
    [refetchAgent, refetchHistory]
  );

  if (!connected) {
    return (
      <section className={styles.workflowSection}>
        <div className={styles.sectionHeader}>
          <span className={styles.eyebrow}>Builder proof layer</span>
          <h2>Inspect the live devnet plumbing underneath the product</h2>
          <p>
            Use the wallet button in the hero to register an agent and inspect
            the lower-level accounts that make the product story defensible.
          </p>
        </div>
        <div className={styles.card}>
          <div className={styles.emptyBlock}>
            <strong>Connect a wallet to inspect live proof-layer state.</strong>
            <p>
              The live path shows actual agent, memory, and inference accounts. The
              product demo above remains available without a wallet.
            </p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.workflowSection}>
      <div className={styles.sectionHeader}>
        <span className={styles.eyebrow}>Builder proof layer</span>
        <h2>Inspect the live trust plumbing, not the marketing promise</h2>
        <p>
          This section is intentionally more technical. Register the agent, inspect
          anchored memory, request a bound response, then verify it against the latest state.
        </p>
      </div>
      <div className={styles.liveGrid}>
        <div className={styles.liveRail}>
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <span className={styles.eyebrow}>Live state</span>
              <h3>Builder snapshot</h3>
            </div>
            <div className={styles.stack}>
              <ArtifactField
                label="wallet"
                value={walletAddress}
                link={accountExplorerUrl(walletAddress)}
              />
              {agentPda ? (
                <ArtifactField
                  label="agent_pda"
                  value={agentPda.toBase58()}
                  link={accountExplorerUrl(agentPda.toBase58())}
                />
              ) : null}
              <div className={styles.previewGrid}>
                <div>
                  <span className={styles.fieldLabel}>Cluster</span>
                  <strong>{clusterLabel(CLUSTER)}</strong>
                </div>
                <div>
                  <span className={styles.fieldLabel}>Agent status</span>
                  <strong>{agent ? "registered" : "missing"}</strong>
                </div>
                <div>
                  <span className={styles.fieldLabel}>Memory events</span>
                  <strong>{agent?.memory_count ?? 0}</strong>
                </div>
                <div>
                  <span className={styles.fieldLabel}>Inference receipts</span>
                  <strong>{agent?.inference_count ?? 0}</strong>
                </div>
              </div>
              <SignalGrid items={queueSignals} />
              {agentError ? <div className={styles.inlineError}>{agentError}</div> : null}
            </div>
          </section>
          {!agent && !agentLoading ? <RegisterAgentCard onRegistered={refetchAgent} /> : null}
          {agent ? <RequestInferenceCard agent={agent} onResult={onInferenceResult} /> : null}
        </div>
        <div className={styles.liveContent}>
          <ChainStatePanel
            agentPda={agentPda}
            events={events}
            loading={historyLoading || agentLoading}
            error={historyError}
            refetch={refetchHistory}
          />
          <ReceiptPanel
            prompt={lastPrompt}
            result={result}
            chainSummary={chainSummary}
            latestEvent={latestEvent}
            requestSignature={requestSignature}
          />
        </div>
      </div>
    </section>
  );
}

function TrustBoundary() {
  return (
    <section className={styles.boundaryCard}>
      <div className={styles.cardHeader}>
        <span className={styles.eyebrow}>Trust boundary</span>
        <h3>What the UI can verify now, and what still sits outside the glass</h3>
      </div>
      <div className={styles.boundaryGrid}>
        <VerificationItem
          title="Visible in the browser"
          summary="Sequence order, prior-hash continuity, explorer-linked accounts, and whether a receipt points to the latest memory state."
          tone="pass"
        />
        <VerificationItem
          title="Still an operator or backend step"
          summary="Full anchor verification and any higher-level consumer product logic still sit outside this browser view."
          tone="info"
        />
        <VerificationItem
          title="Important current limitation"
          summary="This devnet view is still infrastructure-facing. The desirable consumer product needs stronger onboarding, identity, and daily-use loops on top."
          tone="warn"
        />
      </div>
    </section>
  );
}

export default function TrustReviewPage() {
  const { publicKey } = useWallet();
  const [mode, setMode] = useState<WorkflowMode>("review");

  return (
    <main className={styles.page}>
      <ReviewHero
        mode={mode}
        setMode={setMode}
        connectedAddress={publicKey?.toBase58() ?? null}
      />
      <SurfaceChooser />
      {mode === "review" ? <SampleReviewFlow /> : <LiveWorkflow />}
      {mode === "live" ? <TrustBoundary /> : null}
    </main>
  );
}
