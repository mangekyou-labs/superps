"use client";

import Link from "next/link";
import { useState } from "react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { CLUSTER } from "@/lib/constants";
import { agentCards, agentName, deskTimeline, filterTimeline, type AgentId } from "@/lib/trading-demo";
import { useLiveAgentState } from "@/lib/live-agent";
import styles from "./TradeAuditPage.module.css";

const FILTERS: Array<AgentId | "all"> = ["all", "research", "risk", "execution", "wallet"];

export default function TradeAuditPage() {
  const [filter, setFilter] = useState<AgentId | "all">("all");
  const { phase, agent } = useLiveAgentState();
  const timeline = filterTimeline(filter);

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div>
          <Link href="/" className={styles.backLink}>
            ← Back to desk
          </Link>
          <h1 className={styles.title}>Agent audit trail</h1>
          <p className={styles.subtitle}>
            Read-only memory for this trading demo is a compact ledger of inter-agent decisions, revisions, and venue status.
          </p>
        </div>

        <div className={styles.headerRight}>
          <Link href="/copilot" className={styles.headerLink}>
            Legacy copilot
          </Link>
          <Link href="/chain-memory" className={styles.headerLink}>
            Chain explorer
          </Link>
          <span className={styles.networkBadge}>{CLUSTER}</span>
          <WalletMultiButton />
        </div>
      </header>

      <main className={styles.main}>
        <section className={styles.summaryGrid}>
          <article className={styles.summaryCard}>
            <span className={styles.label}>Ledger shape</span>
            <strong className={styles.value}>{deskTimeline.length} compact handoffs</strong>
            <p className={styles.copy}>Each item is a short agent-to-agent decision record, not a chat transcript.</p>
          </article>
          <article className={styles.summaryCard}>
            <span className={styles.label}>Live state</span>
            <strong className={styles.value}>
              {phase === "ready" && agent ? `${agent.name} loaded` : phase === "idle" ? "Demo only" : phase}
            </strong>
            <p className={styles.copy}>
              Wallet connection augments the page with live devnet agent context, but the audit trail stays visible without it.
            </p>
          </article>
          <article className={styles.summaryCard}>
            <span className={styles.label}>Intent</span>
            <strong className={styles.value}>Perp-dex operator tooling</strong>
            <p className={styles.copy}>The memory is designed to sit next to chart, risk, execution, and wallet status surfaces.</p>
          </article>
        </section>

        <div className={styles.layout}>
          <section className={styles.timelinePanel}>
            <div className={styles.panelHeader}>
              <div>
                <h2 className={styles.panelTitle}>Decision ledger</h2>
                <p className={styles.copy}>Filter the rail by agent role to inspect who changed the plan and why.</p>
              </div>
              <div className={styles.filterRow}>
                {FILTERS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    className={`${styles.filterButton} ${filter === option ? styles.filterActive : ""}`}
                    onClick={() => setFilter(option)}
                  >
                    {option === "all" ? "All agents" : agentName(option)}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.timelineList}>
              {timeline.map((event) => (
                <article key={event.id} className={styles.timelineItem}>
                  <div className={styles.timelineMeta}>
                    <span className={styles.kindTag}>{event.kind}</span>
                    <span className={styles.route}>
                      {agentName(event.from)} → {agentName(event.to)} · {event.at}
                    </span>
                  </div>
                  <p className={styles.summary}>{event.summary}</p>
                  <p className={styles.detail}>{event.detail}</p>
                  <div className={styles.tagRow}>
                    {event.tags.map((tag) => (
                      <span key={tag} className={styles.tag}>
                        {tag}
                      </span>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </section>

          <aside className={styles.sidePanel}>
            <article className={styles.sideCard}>
              <h3 className={styles.panelTitle}>Why this memory exists</h3>
              <p className={styles.copy}>
                The demo needs a ledger that explains how a trade was formed, constrained, staged, and revised. That is more useful
                than a raw portfolio rule list because it preserves the evolving reasoning across agents.
              </p>
            </article>

            <article className={styles.sideCard}>
              <h3 className={styles.panelTitle}>Agent coverage</h3>
              <div className={styles.agentList}>
                {agentCards.map((agentCard) => (
                  <div key={agentCard.id} className={styles.agentItem}>
                    <strong>{agentCard.label}</strong>
                    <p className={styles.copy}>{agentCard.role}</p>
                    <span className={styles.route}>{agentCard.status}</span>
                  </div>
                ))}
              </div>
            </article>
          </aside>
        </div>
      </main>
    </div>
  );
}
