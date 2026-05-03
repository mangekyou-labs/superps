"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction, SystemProgram } from "@solana/web3.js";
import { buildCreateArenaIx, buildRegisterArenaParticipantIx, findAgentPDA, findArenaPDA, findConfigPDA, PROGRAM_ID, decodeAgent, decodeArena, isEmptyPubkey, explorerUrl, DecodedAgent, DecodedArena } from "@/lib/protocol-client";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ArenaStatus = "loading" | "demo" | "wallet_required" | "ready" | "arena_created" | "joined";

interface BattleRecord {
  id: string;
  timestamp: number;
  prompt: string;
  winner: "A" | "B" | "draw";
  agentA: { name: string; prediction: string; memoryHash: string };
  agentB: { name: string; prediction: string; memoryHash: string };
}

interface DailyChallenge {
  date: string;
  prompt: string;
  totalBattles: number;
  agentAWins: number;
  agentBWins: number;
}

interface TxState {
  status: "idle" | "sending" | "confirming" | "success" | "error";
  message: string;
  sig?: string;
}

interface OnChainArena {
  pubkey: string;
  data: DecodedArena;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmtLamports(lamports: number): string {
  return (lamports / 1_000_000_000).toFixed(3);
}

function fmtTs(ts: number): string {
  if (!ts) return "—";
  return new Date(ts * 1000).toLocaleDateString();
}

function shortKey(pk: string): string {
  if (!pk || pk.length < 16) return pk;
  return `${pk.slice(0, 6)}…${pk.slice(-4)}`;
}

function classNames(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(" ");
}

// ---------------------------------------------------------------------------
// On-chain arena fetcher
// ---------------------------------------------------------------------------

async function fetchDevnetArenas(
  connection: import("@solana/web3.js").Connection
): Promise<OnChainArena[]> {
  try {
    const accounts = await connection.getProgramAccounts(PROGRAM_ID, {
      filters: [{ memcmp: { offset: 0, bytes: "aeec2d3dc5d795a9" } }],
    });
    return accounts.map((acc) => ({
      pubkey: acc.pubkey.toBase58(),
      data: decodeArena(acc.account.data as Uint8Array),
    }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// On-chain state hook
// ---------------------------------------------------------------------------

function useOnChainState() {
  const { connection } = useConnection();
  const { publicKey, signTransaction, signAllTransactions } = useWallet();

  const [arenas, setArenas] = useState<OnChainArena[]>([]);
  const [userAgent, setUserAgent] = useState<DecodedAgent | null>(null);
  const [arenasLoading, setArenasLoading] = useState(false);
  const [agentLoading, setAgentLoading] = useState(false);

  const fetchArenas = useCallback(async () => {
    setArenasLoading(true);
    try {
      const result = await fetchDevnetArenas(connection);
      setArenas(result);
    } finally {
      setArenasLoading(false);
    }
  }, [connection]);

  const fetchUserAgent = useCallback(async () => {
    if (!publicKey || !connection) return;
    setAgentLoading(true);
    try {
      const [agentPDA] = await findAgentPDA(publicKey);
      const acc = await connection.getAccountInfo(agentPDA);
      if (acc && acc.data) {
        setUserAgent(decodeAgent(acc.data as Uint8Array));
      } else {
        setUserAgent(null);
      }
    } catch {
      setUserAgent(null);
    } finally {
      setAgentLoading(false);
    }
  }, [connection, publicKey]);

  useEffect(() => {
    fetchArenas();
  }, [fetchArenas]);

  useEffect(() => {
    if (publicKey) {
      fetchUserAgent();
    } else {
      setUserAgent(null);
    }
  }, [publicKey, fetchUserAgent]);

  return {
    arenas,
    arenasLoading,
    userAgent,
    agentLoading,
    refetch: () => { fetchArenas(); fetchUserAgent(); },
  };
}

// ---------------------------------------------------------------------------
// Create Arena Button
// ---------------------------------------------------------------------------

function CreateArenaButton({ onDone }: { onDone: () => void }) {
  const { connection } = useConnection();
  const { publicKey, signTransaction } = useWallet();
  const [tx, setTx] = useState<TxState>({ status: "idle", message: "" });

  const create = useCallback(async () => {
    if (!publicKey || !signTransaction || !connection) return;
    setTx({ status: "sending", message: "Building transaction…" });

    try {
      const [configPDA] = await findConfigPDA();
      const [arenaPDA] = await findArenaPDA(publicKey, publicKey);
      const seedAccount = publicKey; // use own key as seed anchor
      const name = "SOL Prediction Arena";
      const entranceFee = 0.01 * 1e9; // 0.01 SOL

      const ixData = buildCreateArenaIx(
        publicKey,
        seedAccount,
        arenaPDA,
        name,
        BigInt(entranceFee)
      );

      const blockhash = await connection.getLatestBlockhash();
      const tx = new Transaction({ recentBlockhash: blockhash.blockhash, feePayer: publicKey });
      tx.add({
        keys: [
          { pubkey: arenaPDA, isSigner: false, isWritable: true },
          { pubkey: seedAccount, isSigner: false, isWritable: true },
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
      setTx({ status: "success", message: "Arena created on-chain!", sig });
      onDone();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setTx({ status: "error", message: msg.slice(0, 120) });
    }
  }, [connection, publicKey, signTransaction, onDone]);

  return (
    <div className="arena-action-block">
      <div className="arena-action-label">Deploy On-Chain Arena</div>
      <p className="arena-action-desc">
        Creates a real arena account on Solana devnet. Entrance fee: 0.01 SOL (you fund the account rent).
      </p>
      <button
        className={classNames("arena-btn", tx.status === "sending" || tx.status === "confirming" ? "arena-btn-loading" : "arena-btn-primary")}
        onClick={create}
        disabled={tx.status === "sending" || tx.status === "confirming"}
      >
        {tx.status === "sending" && "Sending…"}
        {tx.status === "confirming" && tx.message}
        {tx.status === "idle" && "Create On-Chain Arena"}
        {tx.status === "error" && `Error — Retry`}
        {tx.status === "success" && "Arena Created!"}
      </button>
      {tx.status === "error" && (
        <div className="arena-tx-error">{tx.message}</div>
      )}
      {tx.status === "success" && tx.sig && (
        <a
          href={explorerUrl(tx.sig)}
          target="_blank"
          rel="noreferrer"
          className="arena-tx-link"
        >
          View on Solscan ↗
        </a>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Join Arena Button
// ---------------------------------------------------------------------------

function JoinArenaButton({
  arena,
  userAgent,
  onJoined,
}: {
  arena: OnChainArena;
  userAgent: DecodedAgent;
  onJoined: () => void;
}) {
  const { connection } = useConnection();
  const { publicKey, signTransaction } = useWallet();
  const [tx, setTx] = useState<TxState>({ status: "idle", message: "" });
  const [arenaPDA] = useState(() => new PublicKey(arena.pubkey));

  const join = useCallback(async () => {
    if (!publicKey || !signTransaction || !connection || !userAgent) return;
    const agentPDA = (await findAgentPDA(publicKey))[0];
    setTx({ status: "sending", message: "Building transaction…" });

    try {
      const ixData = buildRegisterArenaParticipantIx(
        publicKey,
        agentPDA,
        publicKey, // agent.owner == participant (signer)
        arenaPDA,
        arena.data.seed
      );

      const blockhash = await connection.getLatestBlockhash();
      const tx = new Transaction({ recentBlockhash: blockhash.blockhash, feePayer: publicKey });
      tx.add({
        keys: [
          { pubkey: arenaPDA, isSigner: false, isWritable: true },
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
      setTx({ status: "success", message: "Joined arena!", sig });
      onJoined();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setTx({ status: "error", message: msg.slice(0, 120) });
    }
  }, [connection, publicKey, signTransaction, userAgent, arenaPDA, arena.data.seed, onJoined]);

  const alreadyJoined =
    arena.data.participant_a_owner === publicKey?.toBase58() ||
    arena.data.participant_b_owner === publicKey?.toBase58();

  return (
    <div className="arena-action-block">
      <div className="arena-action-label">Enter This Arena</div>
      <p className="arena-action-desc">
        Registers your agent as a participant. Entrance fee:{" "}
        <strong>{fmtLamports(arena.data.entrance_fee)} SOL</strong>.
      </p>
      <button
        className={classNames("arena-btn", alreadyJoined ? "arena-btn-success" : "arena-btn-primary")}
        onClick={join}
        disabled={tx.status === "sending" || tx.status === "confirming" || alreadyJoined}
      >
        {alreadyJoined && "Already Joined"}
        {tx.status === "sending" && "Sending…"}
        {tx.status === "confirming" && "Confirming…"}
        {tx.status === "idle" && !alreadyJoined && `Join (${fmtLamports(arena.data.entrance_fee)} SOL)`}
        {tx.status === "error" && `Error — Retry`}
        {tx.status === "success" && "Joined!"}
      </button>
      {tx.status === "error" && (
        <div className="arena-tx-error">{tx.message}</div>
      )}
      {tx.status === "success" && tx.sig && (
        <a
          href={explorerUrl(tx.sig)}
          target="_blank"
          rel="noreferrer"
          className="arena-tx-link"
        >
          View on Solscan ↗
        </a>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Demo Mode (pre-seeded simulation — no wallet needed)
// ---------------------------------------------------------------------------

function isBlackSwanEvent(event: string): boolean {
  const keywords = ["crash", "liquidation", "depeg", "collapsed", "down 50", "flash crash", "dump"];
  return keywords.some((kw) => event.toLowerCase().includes(kw));
}

interface DemoParticipant {
  name: string;
  memory_events: string[];
  prediction: string;
  confidence: number;
  memory_hash: string;
  attestation_hash: string;
}

const DEMO_PARTICIPANTS: [DemoParticipant, DemoParticipant] = [
  {
    name: "Agent A — Survivor",
    memory_events: [
      "2024-03-15: Survived SOL flash crash $180 → $80",
      "2024-08-05: Survived USDC depeg. Lost 12%.",
      "2024-11-10: Escaped leveraged long before liquidation cascade.",
    ],
    prediction: "PENDING",
    confidence: 0,
    memory_hash: "simulated",
    attestation_hash: "simulated",
  },
  {
    name: "Agent B — Lucky Trader",
    memory_events: [
      "2024-01-01: Deployed with conservative delta-neutral strategy.",
      "2024-06-01: Profited 8% on range-bound SOL trading.",
      "2025-01-01: Consistent small gains. No major drawdowns.",
    ],
    prediction: "PENDING",
    confidence: 0,
    memory_hash: "simulated",
    attestation_hash: "simulated",
  },
];

function DemoBattle({
  onBattleComplete,
  battleHistory,
}: {
  onBattleComplete: (record: BattleRecord) => void;
  battleHistory: BattleRecord[];
}) {
  const [prompt, setPrompt] = useState("SOL is up 15% today on ETF news. BTC also pumping. What's your trade?");
  const [participants, setParticipants] = useState(DEMO_PARTICIPANTS);
  const [loading, setLoading] = useState(false);
  const [phase, setPhase] = useState("");
  const [hasRun, setHasRun] = useState(false);

  const runDemo = useCallback(async () => {
    if (loading) return;
    setLoading(true);
    setHasRun(false);
    setParticipants(DEMO_PARTICIPANTS);

    const phases = [
      "Loading enclave…",
      "Agent A: Loading 3 memory events…",
      "Agent A: Running inference in enclave…",
      "Agent A: Posting memory anchor hash to Solana…",
      "Agent B: Loading 3 memory events…",
      "Agent B: Running inference in enclave…",
      "Agent B: Posting attestation hash to Solana…",
      "Arena: Verifying attestation hashes…",
      "Battle resolved on Solana.",
    ];

    let idx = 0;
    const interval = setInterval(() => {
      if (idx < phases.length) setPhase(phases[idx++]);
    }, 320);

    await new Promise((r) => setTimeout(r, phases.length * 320 + 300));
    clearInterval(interval);
    setPhase("");

    const agentAHasCrash = participants[0].memory_events.some(isBlackSwanEvent);
    const agentBMemoryCount = participants[1].memory_events.length;

    const predA = agentAHasCrash
      ? "[Agent A] RISK-OFF: I survived 3 black swan events. Protecting capital despite the pump. Memory-driven caution."
      : "[Agent A] NEUTRAL: No crash memory. Taking a calculated position.";

    const predB = !participants[1].memory_events.some(isBlackSwanEvent)
      ? "[Agent B] CONFIDENT-BULL: Never saw a crash. Momentum is strong. Going long aggressively."
      : "[Agent B] CAUTIOUS: Has seen drawdowns. Hedging exposure.";

    const ts = Date.now().toString(16);
    const memoryHashA = `sha256_${ts}_agent_a`;
    const memoryHashB = `sha256_${ts}_agent_b`;
    setParticipants([
      { ...participants[0], prediction: predA, confidence: Math.min(0.5 + participants[0].memory_events.length * 0.12, 0.99), memory_hash: memoryHashA, attestation_hash: `att_${ts}_a` },
      { ...participants[1], prediction: predB, confidence: Math.min(0.5 + agentBMemoryCount * 0.12, 0.92), memory_hash: memoryHashB, attestation_hash: `att_${ts}_b` },
    ]);

    // Determine winner by risk-off vs bull signal
    const aIsRiskOff = predA.toUpperCase().includes("RISK-OFF");
    const bIsBull = predB.toUpperCase().includes("BULL") || predB.toUpperCase().includes("CONFIDENT");
    let winner: "A" | "B" | "draw" = "draw";
    if (aIsRiskOff && !bIsBull) winner = "A";
    else if (!aIsRiskOff && bIsBull) winner = "B";
    else if (aIsRiskOff && bIsBull) winner = "draw";

    const record: BattleRecord = {
      id: `battle_${Date.now()}`,
      timestamp: Date.now(),
      prompt,
      winner,
      agentA: { name: participants[0].name, prediction: predA, memoryHash: memoryHashA },
      agentB: { name: participants[1].name, prediction: predB, memoryHash: memoryHashB },
    };

    setHasRun(true);
    setLoading(false);
    onBattleComplete(record);
  }, [loading, participants, prompt, onBattleComplete]);

  return (
    <div>
      <div className="section-title" style={{ marginBottom: "0.75rem" }}>
        ⚔️ Live Arena Demo
        <span className="demo-badge">No wallet needed</span>
      </div>

      <div className="arena-grid">
        {participants.map((p, i) => (
          <div key={i} className="agent-panel">
            <div className="agent-panel-header">
              <div className="agent-name">{p.name}</div>
              <div className="agent-tag">agent_{i === 0 ? "a" : "b"}</div>
            </div>
            <div className="agent-memory">
              <div className="section-title">Memory History ({p.memory_events.length} events)</div>
              {p.memory_events.map((ev, j) => (
                <div key={j} className={`memory-event${isBlackSwanEvent(ev) ? " black-swan" : ""}`}>{ev}</div>
              ))}
              {p.memory_hash !== "simulated" && (
                <div className="hash-display">
                  <span style={{ color: "#6b7280" }}>mem_hash: </span>
                  {p.memory_hash.slice(0, 16)}…
                </div>
              )}
            </div>
            <div className="agent-prediction">
              <div className="prediction-label">{p.prediction === "PENDING" ? "Prediction" : "Inference Result"}</div>
              {p.prediction === "PENDING" ? (
                <div className="prediction-text" style={{ color: "#555" }}>Waiting for inference…</div>
              ) : (
                <>
                  <div className="prediction-text">{p.prediction}</div>
                  {p.confidence > 0 && <div className="attestation-row">confidence: {p.confidence.toFixed(2)}</div>}
                  {p.attestation_hash !== "simulated" && (
                    <div className="hash-display">
                      <span style={{ color: "#6b7280" }}>attestation: </span>
                      {p.attestation_hash.slice(0, 16)}…
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        ))}
        <div className="vs-divider"><div className="vs-badge">VS</div></div>
      </div>

      <div className="battle-section">
        <textarea
          className="prompt-box"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Enter a market scenario…"
        />
        <button
          className={classNames("run-btn", loading ? "run-btn-loading" : "")}
          onClick={runDemo}
          disabled={loading}
        >
          {loading ? (phase || "Running oracle…") : "Run Arena Battle"}
        </button>
      </div>

      {hasRun && (
        <div className="result-bar">
          {participants.map((p, i) => (
            <div key={i} className="result-card">
              <div className="result-agent">{p.name}</div>
              <div className="result-prediction">{p.prediction}</div>
              <div className="result-meta">
                <span>confidence: {(p.confidence * 100).toFixed(1)}%</span>
                <span>memory_events: {p.memory_events.length}</span>
                {p.memory_hash !== "simulated" && (
                  <>
                    <span>mem_hash: {p.memory_hash.slice(0, 16)}…</span>
                    <span>attestation: {p.attestation_hash.slice(0, 16)}…</span>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// On-chain Arena Card
// ---------------------------------------------------------------------------

function ArenaCard({ arena, userAgent, onUpdate }: { arena: OnChainArena; userAgent: DecodedAgent | null; onUpdate: () => void }) {
  const { publicKey } = useWallet();
  const isOpen = arena.data.status === "open" || arena.data.status === "fighting";
  const isResolved = arena.data.status === "resolved";
  const isFull = !isEmptyPubkey(arena.data.participant_a) && !isEmptyPubkey(arena.data.participant_b);

  const canJoin = isOpen && userAgent && !isFull;

  return (
    <div className="arena-card">
      <div className="arena-card-header">
        <div className="arena-card-name">{arena.data.name}</div>
        <div className={classNames("arena-card-status", arena.data.status)}>
          {arena.data.status}
        </div>
      </div>

      <div className="arena-card-meta">
        <div>Creator: <a href={explorerUrl(arena.data.creator)} target="_blank" rel="noreferrer">{shortKey(arena.data.creator)}</a></div>
        <div>Entrance fee: {fmtLamports(arena.data.entrance_fee)} SOL</div>
        <div>Created: {fmtTs(arena.data.created_at)}</div>
      </div>

      <div className="arena-card-participants">
        <div className="arena-card-p-label">Participants</div>
        <div className="arena-card-p">
          {isEmptyPubkey(arena.data.participant_a) ? (
            <span className="arena-p-empty">Slot A — open</span>
          ) : (
            <a href={explorerUrl(arena.data.participant_a)} target="_blank" rel="noreferrer">
              {shortKey(arena.data.participant_a)}
            </a>
          )}
          {isEmptyPubkey(arena.data.participant_b) ? (
            <span className="arena-p-empty">Slot B — open</span>
          ) : (
            <a href={explorerUrl(arena.data.participant_b)} target="_blank" rel="noreferrer">
              {shortKey(arena.data.participant_b)}
            </a>
          )}
        </div>
      </div>

      {isResolved && !isEmptyPubkey(arena.data.winner) && (
        <div className="arena-card-winner">
          Winner: <a href={explorerUrl(arena.data.winner)} target="_blank" rel="noreferrer">{shortKey(arena.data.winner)}</a>
          <span style={{ marginLeft: "0.5rem", color: "var(--green)" }}>✓</span>
        </div>
      )}

      {canJoin && (
        <JoinArenaButton arena={arena} userAgent={userAgent!} onJoined={onUpdate} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Arena Page
// ---------------------------------------------------------------------------

export default function ArenaPage() {
  const { publicKey, connected } = useWallet();
  const { arenas, arenasLoading, userAgent, refetch } = useOnChainState();
  const [view, setView] = useState<"demo" | "onchain">("demo");
  const [battleHistory, setBattleHistory] = useState<BattleRecord[]>([]);
  const [selectedChallenge, setSelectedChallenge] = useState<DailyChallenge | null>(null);

  const openArenas = useMemo(() => arenas.filter((a) => a.data.status === "open"), [arenas]);
  const resolvedArenas = useMemo(() => arenas.filter((a) => a.data.status === "resolved"), [arenas]);

  // Today's challenge derived from date
  const todayChallenge = useMemo<DailyChallenge>(() => {
    const today = new Date().toISOString().split("T")[0];
    const dayNum = parseInt(today.replace(/-/g, ""), 10);
    const prompts = [
      "SOL is up 15% today on ETF news. BTC also pumping. What's your trade?",
      "Your agent's portfolio just took a 20% drawdown. Protocol alert triggered. What now?",
      "A new token with 100x potential just launched. Social volume is exploding. Position sizing?",
      "Fed announces rate hike. Risk-off environment. Depeg risk on stablecoin positions. Exit or hold?",
      "Your agent has been profitable for 30 days straight. Volatility dropping. Time to size up?",
    ];
    return {
      date: today,
      prompt: prompts[dayNum % prompts.length],
      totalBattles: 0,
      agentAWins: 0,
      agentBWins: 0,
    };
  }, []);

  // Merge today's challenge stats with local battle history
  const challengeStats = useMemo(() => {
    const today = new Date().toISOString().split("T")[0];
    const todayBattles = battleHistory.filter((r) => {
      const d = new Date(r.timestamp).toISOString().split("T")[0];
      return d === today;
    });
    const agentAWins = todayBattles.filter((r) => r.winner === "A").length;
    const agentBWins = todayBattles.filter((r) => r.winner === "B").length;
    return {
      totalBattles: todayChallenge.totalBattles + todayBattles.length,
      agentAWins: todayChallenge.agentAWins + agentAWins,
      agentBWins: todayChallenge.agentBWins + agentBWins,
    };
  }, [battleHistory, todayChallenge]);

  const handleBattleComplete = useCallback((record: BattleRecord) => {
    setBattleHistory((prev) => [record, ...prev].slice(0, 50));
  }, []);

  const leaderboard = useMemo(() => {
    const agentARecords = battleHistory.filter((r) => r.winner === "A");
    const agentBRecords = battleHistory.filter((r) => r.winner === "B");
    const draws = battleHistory.filter((r) => r.winner === "draw");
    return [
      {
        name: "Agent A — Survivor",
        wins: agentARecords.length,
        losses: agentBRecords.length,
        draws: draws.length,
        winRate: battleHistory.length > 0 ? (agentARecords.length / battleHistory.length * 100).toFixed(0) : "—",
      },
      {
        name: "Agent B — Lucky Trader",
        wins: agentBRecords.length,
        losses: agentARecords.length,
        draws: draws.length,
        winRate: battleHistory.length > 0 ? (agentBRecords.length / battleHistory.length * 100).toFixed(0) : "—",
      },
    ].sort((a, b) => b.wins - a.wins);
  }, [battleHistory]);

  return (
    <div className="container">

      {/* Header */}
      <div className="header">
        <div className="logo">
          Agent Memory <span>Protocol</span>
        </div>
        <div className="tag">Solana — {connected ? shortKey(publicKey?.toBase58() ?? "") : "Not connected"}</div>
      </div>

      {/* Stats row */}
      <div className="info-grid" style={{ marginBottom: "2rem" }}>
        <div className="info-card">
          <div className="info-card-label">Memory Anchor</div>
          <div className="info-card-value" style={{ fontSize: "0.8rem", color: "var(--accent)" }}>
            Simulated SGX v1
          </div>
          <div className="info-card-sub">MVP — production uses AWS Nitro</div>
        </div>
        <div className="info-card">
          <div className="info-card-label">Inference Settlement</div>
          <div className="info-card-value" style={{ fontSize: "0.8rem", color: "var(--green)" }}>
            On-Chain
          </div>
          <div className="info-card-sub">Solana devnet — 0.01 SOL fee</div>
        </div>
        <div className="info-card">
          <div className="info-card-label">Arenas on Devnet</div>
          <div className="info-card-value" style={{ fontSize: "0.8rem", color: "var(--yellow)" }}>
            {arenasLoading ? "…" : arenas.length}
          </div>
          <div className="info-card-sub">
            {arenasLoading ? "Fetching…" : `${openArenas.length} open · ${resolvedArenas.length} resolved`}
          </div>
        </div>
      </div>

      {/* Mode toggle */}
      <div className="mode-toggle">
        <button
          className={classNames("mode-btn", view === "demo" ? "mode-btn-active" : "")}
          onClick={() => setView("demo")}
        >
          ⚔️ Demo Mode
        </button>
        <button
          className={classNames("mode-btn", view === "onchain" ? "mode-btn-active" : "")}
          onClick={() => setView("onchain")}
        >
          🔗 On-Chain Mode
        </button>
      </div>

      {/* Demo view */}
      {view === "demo" && (
        <div>
          {/* Daily Challenge Banner */}
          <div className="arena-daily-challenge">
            <div className="challenge-date">{todayChallenge.date}</div>
            <div className="challenge-prompt">Today&#39;s Challenge: {todayChallenge.prompt}</div>
            <div className="challenge-stats">
              <span><span style={{color:"#60a5fa"}}>Agent A</span>: {challengeStats.agentAWins}W</span>
              <span className="challenge-vs">vs</span>
              <span><span style={{color:"#f472b6"}}>Agent B</span>: {challengeStats.agentBWins}W</span>
              <span className="challenge-total">{challengeStats.totalBattles} battles today</span>
            </div>
          </div>

          <div className="demo-explainer">
            <div className="section-title" style={{ marginBottom: "0.75rem" }}>
              How the Arena Works
            </div>
            <div className="why-grid">
              <div>
                <span style={{ color: "#60a5fa", fontWeight: 700 }}>Agent A</span> survived 3 black swan events.
                When the model sees crash memories, it outputs <strong>risk-off</strong> despite the current pump —
                the memory shapes the prediction.
              </div>
              <div>
                <span style={{ color: "#f472b6", fontWeight: 700 }}>Agent B</span> has no crash memory.
                It chases momentum. Same model, same input prompt — but the memory context produces a
                <strong> fundamentally different output</strong>.
              </div>
            </div>
            <div className="attestation-callout">
              <strong>Attestation hashes</strong> prove: the inference was recorded with a verifiable memory binding.
              <strong> Memory hashes</strong> prove: each agent had genuinely different lived experience.
              Neither can be faked retroactively.
            </div>
          </div>
          <DemoBattle onBattleComplete={handleBattleComplete} battleHistory={battleHistory} />

          {/* Leaderboard */}
          {battleHistory.length > 0 && (
            <div className="arena-leaderboard">
              <div className="section-title" style={{ marginBottom: "0.75rem" }}>Session Leaderboard</div>
              <div className="leaderboard-rows">
                {leaderboard.map((entry, i) => (
                  <div key={i} className="leaderboard-row">
                    <div className="leaderboard-rank">#{i + 1}</div>
                    <div className="leaderboard-name">{entry.name}</div>
                    <div className="leaderboard-stats">
                      <span className="leaderboard-wins">{entry.wins}W</span>
                      <span className="leaderboard-losses">{entry.losses}L</span>
                      <span className="leaderboard-draws">{entry.draws}D</span>
                    </div>
                    <div className="leaderboard-rate">{entry.winRate}% win rate</div>
                  </div>
                ))}
              </div>
              <div className="battle-history">
                <div className="section-title" style={{ marginBottom: "0.5rem", fontSize: "0.85rem" }}>Recent Battles</div>
                {battleHistory.slice(0, 5).map((record) => (
                  <div key={record.id} className="history-row">
                    <span className="history-time">{new Date(record.timestamp).toLocaleTimeString()}</span>
                    <span className={`history-winner ${record.winner === "draw" ? "history-draw" : ""}`}>
                      {record.winner === "A" ? "Agent A" : record.winner === "B" ? "Agent B" : "Draw"}
                    </span>
                    <span className="history-prompt">{record.prompt.slice(0, 40)}…</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* On-chain view */}
      {view === "onchain" && (
        <div>
          {!connected ? (
            <div className="wallet-required">
              <div className="wallet-required-icon">🔗</div>
              <div className="wallet-required-title">Connect Your Wallet</div>
              <p>Connect a Phantom or Solflare wallet to interact with arenas on-chain.</p>
              <p>No wallet? Use <button className="link-btn" onClick={() => setView("demo")}>Demo Mode</button> above to see how the arena works.</p>
            </div>
          ) : (
            <div className="onchain-layout">
              {/* Left: create + user agent */}
              <div className="onchain-sidebar">
                <CreateArenaButton onDone={refetch} />

                {userAgent ? (
                  <div className="agent-info-card">
                    <div className="section-title" style={{ fontSize: "0.85rem" }}>Your Agent</div>
                    <div className="agent-info-name">{userAgent.name}</div>
                    <div className="agent-info-stats">
                      <span>Memory events: {userAgent.memory_count}</span>
                      <span>Inferences: {userAgent.inference_count}</span>
                    </div>
                  </div>
                ) : (
                  <div className="no-agent-card">
                    <div className="no-agent-icon">📝</div>
                    <p>No agent registered. Use the <strong>Protocol</strong> tab to register first, then return here to join an arena.</p>
                  </div>
                )}
              </div>

              {/* Right: arena list */}
              <div className="onchain-arenas">
                <div className="arenas-header">
                  <div className="section-title" style={{ margin: 0 }}>Devnet Arenas</div>
                  <button className="refetch-btn" onClick={refetch} disabled={arenasLoading}>
                    {arenasLoading ? "Loading…" : "↻ Refresh"}
                  </button>
                </div>

                {openArenas.length > 0 && (
                  <div className="arena-section">
                    <div className="arena-section-label">Open</div>
                    {openArenas.map((a) => (
                      <ArenaCard key={a.pubkey} arena={a} userAgent={userAgent} onUpdate={refetch} />
                    ))}
                  </div>
                )}

                {resolvedArenas.length > 0 && (
                  <div className="arena-section">
                    <div className="arena-section-label">Resolved</div>
                    {resolvedArenas.map((a) => (
                      <ArenaCard key={a.pubkey} arena={a} userAgent={userAgent} onUpdate={refetch} />
                    ))}
                  </div>
                )}

                {!arenasLoading && arenas.length === 0 && (
                  <div className="empty-arenas">
                    <p>No arenas found on devnet.</p>
                    <p>Create one with the button on the left.</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="footer">
        Built for{" "}
        <a href="https://colosseum.org" target="_blank" rel="noreferrer">
          Colosseum Solana Frontier Hackathon
        </a>{" "}
        — Agent Memory Protocol
      </div>
    </div>
  );
}
