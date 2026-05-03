"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { CLUSTER } from "@/lib/constants";
import {
  decodeAgent,
  decodeMemoryEvent,
  explorerUrl,
  findAgentPDA,
  findMemoryPDA,
  type DecodedAgent,
  type DecodedMemoryEvent,
} from "@/lib/protocol-client";
import styles from "./memory.module.css";

function shortHash(h: string) {
  return h.length > 16 ? `${h.slice(0, 10)}…${h.slice(-6)}` : h;
}

function formatTs(unix: number) {
  if (!unix) return "—";
  return new Date(unix * 1000).toLocaleString();
}

function CopyBtn({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className={styles.copyBtn}
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function HashRow({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <div className={styles.hashRow}>
      <span className={styles.hashLabel}>{label}</span>
      <code className={styles.hashValue} title={value}>{shortHash(value)}</code>
      <CopyBtn value={value} />
    </div>
  );
}

function MemoryEventCard({ event }: { event: DecodedMemoryEvent }) {
  const [open, setOpen] = useState(false);
  const clusterParam = CLUSTER === "devnet" ? "?cluster=devnet" : "";
  const solscanAccount = `https://solscan.io/account/${event.agent}${clusterParam}`;

  return (
    <article className={styles.eventCard}>
      <div className={styles.eventTop}>
        <div className={styles.eventLeft}>
          <span className={styles.seqBadge}>#{event.sequence}</span>
          <span className={styles.typeBadge}>{event.event_type}</span>
        </div>
        <span className={styles.eventTs}>{formatTs(event.timestamp)}</span>
      </div>

      <div className={styles.eventHashes}>
        <HashRow label="content_hash" value={event.content_hash} />
        <HashRow label="prior_hash" value={event.prior_hash} />
      </div>

      <div className={styles.eventLinks}>
        {event.ipfs_cid && (
          <a
            className={styles.extLink}
            href={`https://ipfs.io/ipfs/${event.ipfs_cid}`}
            target="_blank"
            rel="noreferrer"
          >
            IPFS ↗
          </a>
        )}
        <a className={styles.extLink} href={solscanAccount} target="_blank" rel="noreferrer">
          Agent on Solscan ↗
        </a>
        <button className={styles.toggleBtn} onClick={() => setOpen(o => !o)}>
          {open ? "Hide details" : "Show details"}
        </button>
      </div>

      {open && (
        <div className={styles.eventDetails}>
          <HashRow label="report_data" value={event.report_data} />
          <HashRow label="enclave_id" value={event.enclave_id} />
          {event.raw_quote && <HashRow label="raw_quote" value={event.raw_quote} />}
          <div className={styles.hashRow}>
            <span className={styles.hashLabel}>slot</span>
            <code className={styles.hashValue}>{event.slot}</code>
          </div>
        </div>
      )}
    </article>
  );
}

export default function MemoryPage() {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const [agent, setAgent] = useState<DecodedAgent | null>(null);
  const [events, setEvents] = useState<DecodedMemoryEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    if (!publicKey) return;
    setLoading(true); setErr("");
    try {
      const [agentPDA] = await findAgentPDA(publicKey);
      const info = await connection.getAccountInfo(agentPDA);
      if (!info) { setAgent(null); setEvents([]); return; }
      const decoded = decodeAgent(info.data as Uint8Array);
      setAgent(decoded);

      const evts: DecodedMemoryEvent[] = [];
      for (let i = 0; i < decoded.memory_count; i++) {
        const [memPDA] = await findMemoryPDA(agentPDA, BigInt(i));
        const memInfo = await connection.getAccountInfo(memPDA);
        if (memInfo) {
          try { evts.push(decodeMemoryEvent(memInfo.data as Uint8Array)); } catch { /* skip */ }
        }
      }
      setEvents(evts.reverse()); // newest first
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load.");
    } finally {
      setLoading(false);
    }
  }, [connection, publicKey]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className={styles.shell}>
      <header className={styles.topbar}>
        <div className={styles.topbarLeft}>
          <Link href="/copilot" className={styles.backLink}>← Legacy Copilot</Link>
          <span className={styles.topbarTitle}>Chain Memory Explorer</span>
        </div>
        <div className={styles.topbarRight}>
          {CLUSTER !== "mainnet" && <span className={styles.networkBadge}>{CLUSTER}</span>}
          <WalletMultiButton />
        </div>
      </header>

      <main className={styles.main}>
        {!publicKey && (
          <div className={styles.empty}>
            <p>Connect your wallet to view your onchain memory trail.</p>
          </div>
        )}

        {publicKey && loading && (
          <div className={styles.empty}>
            <div className={styles.spinner} />
            <p>Loading memory events…</p>
          </div>
        )}

        {publicKey && !loading && err && (
          <div className={styles.empty}>
            <p className={styles.errText}>{err}</p>
            <button className={styles.retryBtn} onClick={load}>Retry</button>
          </div>
        )}

        {publicKey && !loading && !err && !agent && (
          <div className={styles.empty}>
            <p>No agent found for this wallet. <Link href="/copilot" className={styles.inlineLink}>Go to Copilot</Link> to register one.</p>
          </div>
        )}

        {agent && !loading && (
          <>
            <div className={styles.agentBar}>
              <div className={styles.agentInfo}>
                <strong className={styles.agentName}>{agent.name}</strong>
                <span className={styles.agentMeta}>
                  {agent.memory_count} memories · {agent.inference_count} inferences · registered {formatTs(agent.registered_at)}
                </span>
              </div>
              <button className={styles.retryBtn} onClick={load} disabled={loading}>
                Refresh
              </button>
            </div>

            {events.length === 0 ? (
              <div className={styles.empty}>
                <p>No memory events yet. Start a conversation in the <Link href="/copilot" className={styles.inlineLink}>Copilot</Link>.</p>
              </div>
            ) : (
              <div className={styles.eventList}>
                {events.map((e, i) => <MemoryEventCard key={i} event={e} />)}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
