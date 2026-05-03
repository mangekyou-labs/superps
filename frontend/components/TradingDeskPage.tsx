"use client";

import Link from "next/link";
import { useState, useEffect, useRef } from "react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { useWallet } from "@solana/wallet-adapter-react";
import { CLUSTER } from "@/lib/constants";
import { EvmWalletButton } from "./EvmWalletButton";
import {
  agentCards,
  agentChatMessages,
  agentName,
  chartSeries,
  deskTimeline,
  executionChecklist,
  filterTimeline,
  keyLevels,
  liquidationZones,
  marginState,
  marketSnapshot,
  orderBook,
  orderTicket,
  perpMarket,
  positionSnapshot,
  sourceMessagesForDecision,
  whalePositions,
  type AgentChatMessage,
  type AgentId,
  type CandlePoint,
  type DeskRange,
  type AgentMemoryEvent,
} from "@/lib/trading-demo";
import { formatTimestamp, shortAddress, useLiveAgentState } from "@/lib/live-agent";
import { useEvmWallet, useUniPerpCollateral } from "@/lib/use-uniperp";
import styles from "./TradingDeskPage.module.css";

type DeskTab = "decision" | "orders" | "position" | "agents";

const RANGE_OPTIONS: DeskRange[] = ["15m", "1h", "4h"];
const TABS: Array<{ id: DeskTab; label: string; group: "trading" | "agents" }> = [
  { id: "orders", label: "Orders", group: "trading" },
  { id: "position", label: "Position", group: "trading" },
  { id: "decision", label: "Decision Log", group: "agents" },
  { id: "agents", label: "Agents", group: "agents" },
];

function chartExtents(points: CandlePoint[]) {
  const highs = points.map((point) => point.high);
  const lows = points.map((point) => point.low);
  return {
    min: Math.min(...lows) - 0.6,
    max: Math.max(...highs) + 0.6,
  };
}

function yPosition(value: number, min: number, max: number, height: number) {
  return ((max - value) / (max - min)) * height;
}

function CandleChart({ range }: { range: DeskRange }) {
  const containerId = "tv-chart";
  const interval = range === "15m" ? "15" : range === "1h" ? "60" : "240";

  useEffect(() => {
    const container = document.getElementById(containerId);
    if (!container) return;

    // Remove any existing iframe (stale widget on range change)
    container.querySelector("iframe")?.remove();

    const script = document.createElement("script");
    script.src = "https://s3.tradingview.com/tv.js";
    script.async = true;
    script.onload = () => {
      if (!(window as any).TradingView) {
        console.error("TradingView global missing after script load");
        return;
      }
      new (window as any).TradingView.widget({
        symbol: "COINBASE:SOLUSD",
        interval,
        container_id: containerId,
        autosize: true,
        theme: "Dark",
      });
    };
    script.onerror = () => console.error("Failed to load TradingView script");
    container.appendChild(script);
  }, [containerId, interval]);

  return <div id={containerId} className="h-[350px] md:h-[500px]" />;
}

function KeyLevelsOverlay({ range }: { range: DeskRange }) {
  const points = chartSeries[range];
  const height = 120;
  const { min, max } = chartExtents(points);

  return (
    <div className={styles.keyLevelsOverlay}>
      <span className={styles.overlayTitle}>Key Levels</span>
      <div className="flex flex-wrap gap-2 mt-1">
        {keyLevels.map((level) => {
          const y = yPosition(level.price, min, max, height);
          return (
            <div
              key={level.label}
              className={`${styles.levelBadge} ${styles[`tone${level.tone}`]}`}
            >
              <span className={styles.levelLabel}>{level.label}</span>
              <span className={styles.levelPrice}>{level.price.toFixed(1)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function LiveStateChip() {
  const { publicKey } = useWallet();
  const { phase, agent, error, retry } = useLiveAgentState();

  if (!publicKey) {
    return <div className={styles.liveChip}>Demo only</div>;
  }

  if (phase === "loading") {
    return <div className={styles.liveChip}>Loading agent...</div>;
  }

  if (phase === "error") {
    return (
      <button type="button" className={styles.liveChipButton} onClick={retry}>
        Retry live state
      </button>
    );
  }

  if (phase === "empty") {
    return <div className={styles.liveChip}>Wallet connected, no agent</div>;
  }

  if (!agent) {
    return <div className={styles.liveChip}>Live state unavailable</div>;
  }

  return (
    <div className={styles.liveChip}>
      {agent.name} · {agent.memory_count} mem · {agent.inference_count} inf
    </div>
  );
}

function LiveAgentDetail() {
  const { publicKey } = useWallet();
  const { phase, agent, error, retry } = useLiveAgentState();

  if (!publicKey) {
    return <p className={styles.panelCopy}>No wallet required for the demo desk. Connect only for live devnet agent state.</p>;
  }

  if (phase === "loading") {
    return (
      <div className={styles.stateStack} aria-busy="true">
        <div className={styles.skeletonRow} />
        <div className={styles.skeletonRow} />
      </div>
    );
  }

  if (phase === "error") {
    return (
      <div className={styles.stateStack}>
        <p className={styles.errorText}>{error}</p>
        <button type="button" className={styles.secondaryButton} onClick={retry}>
          Retry
        </button>
      </div>
    );
  }

  if (phase === "empty") {
    return (
        <div className={styles.stateStack}>
          <p className={styles.panelCopy}>Wallet {shortAddress(publicKey.toBase58())} has no registered devnet agent yet.</p>
          <Link href="/" className={styles.secondaryAction}>
            Open trust review
          </Link>
        </div>
      );
  }

  if (!agent) {
    return <p className={styles.panelCopy}>Live state unavailable.</p>;
  }

  return (
    <div className={styles.fieldGrid}>
      <div className={styles.metricBlock}>
        <span className={styles.metricLabel}>Agent</span>
        <strong className={styles.metricValue}>{agent.name}</strong>
      </div>
      <div className={styles.metricBlock}>
        <span className={styles.metricLabel}>Owner</span>
        <strong className={styles.metricValue}>{shortAddress(agent.owner)}</strong>
      </div>
      <div className={styles.metricBlock}>
        <span className={styles.metricLabel}>Memories</span>
        <strong className={styles.metricValue}>{agent.memory_count}</strong>
      </div>
      <div className={styles.metricBlock}>
        <span className={styles.metricLabel}>Registered</span>
        <strong className={styles.metricValue}>{formatTimestamp(agent.registered_at)}</strong>
      </div>
    </div>
  );
}

function CompactLogRow({ event }: { event: typeof deskTimeline[0] }) {
  const [expanded, setExpanded] = useState(false);
  const sources = sourceMessagesForDecision(event.id);
  const hasExplorer = event.commitHash || event.attestationHash;
  const stateColors: Record<string, string> = {
    commit: styles.rowCommit,
    reveal: styles.rowReveal,
    approved: styles.rowApproved,
    vetoed: styles.rowVetoed,
    revision: styles.rowRevision,
  };

  return (
    <article className={`${styles.logRow} ${stateColors[event.state] || ""}`}>
      {/* Always visible: kind + state + route + time */}
      <div className={styles.logTop}>
        <span className={styles.kindTag}>{event.kind}</span>
        <span className={`${styles.stateTag} ${styles[`state_${event.state}`]}`}>{event.state}</span>
        <span className={styles.logRoute}>
          {agentName(event.from)} → {agentName(event.to)} · {event.at}
        </span>
        {/* Always-visible explorer link */}
        {hasExplorer && (
          <div className={styles.hashRow}>
            {event.commitHash && (
              <a
                href={`https://devnet.helius.xyz/tx/${event.commitHash}`}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.explorerLink}
              >
                {event.state === "commit" ? "commit ↗" : "verify ↗"}
              </a>
            )}
            {event.attestationHash && (
              <a
                href={`https://devnet.helius.xyz/tx/${event.attestationHash}`}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.explorerLink}
              >
                attest ↗
              </a>
            )}
          </div>
        )}
      </div>

      {/* Compact summary — visible when collapsed */}
      <p className={styles.logSummary}>{event.summary}</p>

      {/* Expandable detail */}
      {expanded ? (
        <>
          <p className={styles.logDetail}>{event.detail}</p>

          {sources.length > 0 && (
            <div className={styles.sourceSection}>
              <span className={styles.sourceLabel}>Source messages ({sources.length})</span>
              <div className={styles.traceList}>
                {sources.map((message) => (
                  <div key={message.id} className={styles.traceRow}>
                    <div className={styles.traceMeta}>
                      <span className={`${styles.chatAgentPill} ${styles[`chat${message.from}`]}`}>{agentName(message.from)}</span>
                      <span className={styles.traceTime}>{message.at}</span>
                    </div>
                    <p className={styles.traceBody}>{message.body}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {event.agentInference && (
            <div className={styles.inferenceBlock}>
              <span className={styles.sourceLabel}>Inference record</span>
              <div className={styles.inferenceRow}>
                <span className={styles.commitLabel}>prompt</span>
                <span className={styles.inferenceText}>{event.agentInference.prompt}</span>
              </div>
              <div className={styles.inferenceRow}>
                <span className={styles.commitLabel}>response</span>
                <span className={styles.inferenceText}>{event.agentInference.response}</span>
              </div>
            </div>
          )}
        </>
      ) : null}

      {/* Expand/collapse toggle */}
      <button
        type="button"
        className={styles.traceButton}
        onClick={() => setExpanded((v) => !v)}
      >
        {expanded ? "▲ Collapse" : "▶ Expand"}
      </button>
    </article>
  );
}

function DecisionLogTab() {
  const [decisionView, setDecisionView] = useState<"compact" | "chat">("chat");
  const [chatMessages, setChatMessages] = useState<AgentChatMessage[]>([]);
  const [typingDots, setTypingDots] = useState(false);
  const [adminPaused, setAdminPaused] = useState(false);
  const [adminOverride, setAdminOverride] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const timeline = deskTimeline;

  // Ordered: oldest first (chat convention: newest at bottom)
  const orderedMessages = timeline.flatMap(event =>
    agentChatMessages.filter(m => m.decisionId === event.id)
  );
  const latestMessages = orderedMessages.slice(-6);

  // On switch to chat: animate messages oldest→newest (standard scroll)
  useEffect(() => {
    if (decisionView !== "chat") return;
    setChatMessages([]);
    setTypingDots(false);
    const msgs = latestMessages;
    msgs.forEach((msg, i) => {
      setTimeout(() => {
        setChatMessages(prev => [...prev, msg]);
        setTypingDots(i < msgs.length - 1);
        setTimeout(() => {
          scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
        }, 50);
      }, 400 + i * 800);
    });
  }, [decisionView]);

  const switchToChat = () => {
    setAdminOverride(false);
    setAdminPaused(false);
    setDecisionView("chat");
  };

  const agentMeta: Record<string, { label: string; color: string; initial: string }> = {
    signal:     { label: "Signal",     color: "#6b96ff", initial: "S" },
    research:   { label: "Research",  color: "#c07fd4", initial: "R" },
    statistical:{ label: "Statistical", color: "#50b4dc", initial: "Q" },
    counter:    { label: "Counter",   color: "#f0a050", initial: "C" },
    risk:       { label: "Risk",      color: "#f0c040", initial: "K" },
    factcheck:  { label: "Factcheck", color: "#64c8a0", initial: "F" },
    execution:  { label: "Execution", color: "#7de2c0", initial: "X" },
    wallet:     { label: "Wallet",    color: "#ff7d67", initial: "W" },
  };

  return (
    <>
      <div className={styles.decisionHeader}>
        <div className={styles.subTabRow}>
          <button
            type="button"
            className={`${styles.subTabButton} ${decisionView === "chat" ? styles.subTabActive : ""}`}
            onClick={switchToChat}
          >
            Chat
          </button>
          <button
            type="button"
            className={`${styles.subTabButton} ${decisionView === "compact" ? styles.subTabActive : ""}`}
            onClick={() => { setDecisionView("compact"); setTypingDots(false); setAdminOverride(false); setAdminPaused(false); }}
          >
            Decisions
          </button>
        </div>
      </div>

      {decisionView === "chat" ? (
        <div className={styles.agentChatWrap}>
          <div className={styles.agentChatList} ref={scrollRef} aria-live="polite">
            {chatMessages.map((msg: AgentChatMessage) => {
              const event = timeline.find(e => e.id === msg.decisionId);
              const meta = agentMeta[msg.from] ?? { label: msg.from, color: "#8fb0c8", initial: "?" };
              return (
                <div key={msg.id} className={styles.chatLine}>
                  <div className={styles.chatAvatar} style={{ background: meta.color + "33", border: `1.5px solid ${meta.color}66` }}>
                    <span style={{ color: meta.color }}>{meta.initial}</span>
                  </div>
                  <div className={styles.chatBubbleWrap}>
                    <div className={styles.chatBubbleMeta}>
                      <span className={styles.chatBubbleName} style={{ color: meta.color }}>{meta.label}</span>
                      <span className={styles.chatBubbleTime}>{msg.at}</span>
                    </div>
                    <div className={styles.chatBubble} style={{ borderColor: meta.color + "28", background: meta.color + "0d" }}>
                      <p className={styles.chatBubbleText}>{msg.body}</p>
                      {event?.commitHash && (
                        <a
                          href={`https://devnet.helius.xyz/tx/${event.commitHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={styles.chatVerifyLink}
                        >
                          verify ↗
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {typingDots && (
              <div className={styles.chatLine}>
                <div className={styles.chatAvatar} style={{ background: "#7de2c033", border: "1.5px solid #7de2c066" }}>
                  <span style={{ color: "#7de2c0" }}>X</span>
                </div>
                <div className={styles.chatBubbleWrap}>
                  <div className={styles.chatBubbleMeta}>
                    <span className={styles.chatBubbleName} style={{ color: "#7de2c0" }}>Execution</span>
                  </div>
                  <div className={styles.chatBubble} style={{ borderColor: "#7de2c028", background: "#7de2c00d" }}>
                    <div className={styles.typingDots}>
                      <span /><span /><span />
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Admin intervention panel */}
          <div className={styles.adminPanel}>
            <div className={styles.adminPanelHeader}>
              <span className={styles.adminPanelTitle}>Admin override</span>
              <div className={styles.adminPanelHint}>Pause or halt the swarm before final decision</div>
            </div>
            <div className={styles.adminPanelActions}>
              <button
                type="button"
                className={`${styles.adminBtn} ${adminPaused ? styles.adminBtnActive : ""}`}
                onClick={() => setAdminPaused(p => !p)}
              >
                {adminPaused ? "⏸ Paused" : "⏸ Pause"}
              </button>
              <button
                type="button"
                className={`${styles.adminBtn} ${styles.adminBtnHalt}`}
                onClick={() => setAdminOverride(true)}
                disabled={adminOverride}
              >
                {adminOverride ? "✓ Halted" : "⏹ Halt swarm"}
              </button>
            </div>
            {adminPaused && (
              <div className={styles.adminPauseNote}>Swarm paused. Resume to continue automation.</div>
            )}
            {adminOverride && (
              <div className={styles.adminOverrideNote}>
                Swarm halted. No further agent actions will be taken.
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className={styles.logList}>
          {timeline.map((event) => (
            <CompactLogRow key={event.id} event={event} />
          ))}
        </div>
      )}
    </>
  );
}

function OrdersTab() {
  return (
    <div className={styles.tabSplit}>
      <section className={styles.tabCard}>
        <h3 className={styles.tabTitle}>Staged ticket</h3>
        <div className={styles.fieldGrid}>
          <div className={styles.metricBlock}>
            <span className={styles.metricLabel}>Entry</span>
            <strong className={styles.metricValue}>{orderTicket.entryZone}</strong>
          </div>
          <div className={styles.metricBlock}>
            <span className={styles.metricLabel}>Stop</span>
            <strong className={styles.metricValue}>{orderTicket.stop}</strong>
          </div>
          <div className={styles.metricBlock}>
            <span className={styles.metricLabel}>Take profit</span>
            <strong className={styles.metricValue}>{orderTicket.takeProfit}</strong>
          </div>
          <div className={styles.metricBlock}>
            <span className={styles.metricLabel}>Mode</span>
            <strong className={styles.metricValue}>{orderTicket.mode}</strong>
          </div>
        </div>
        <div className={styles.checkRow}>
          {executionChecklist.map((item) => (
            <div key={item} className={styles.checkItem}>
              {item}
            </div>
          ))}
        </div>
      </section>

      <section className={styles.tabCard}>
        <h3 className={styles.tabTitle}>Book snapshot</h3>
        <div className={styles.bookColumns}>
          <div className={styles.bookSide}>
            <span className={styles.metricLabel}>Asks</span>
            {orderBook.asks.map((row) => (
              <div key={`ask-${row.price}`} className={styles.bookRow}>
                <span className={styles.askTone}>{row.price}</span>
                <span>{row.size}</span>
              </div>
            ))}
          </div>
          <div className={styles.bookSide}>
            <span className={styles.metricLabel}>Bids</span>
            {orderBook.bids.map((row) => (
              <div key={`bid-${row.price}`} className={styles.bookRow}>
                <span className={styles.bidTone}>{row.price}</span>
                <span>{row.size}</span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

function PositionTab() {
  const { address: evmAddress } = useEvmWallet();
  const { freeCollateral, totalCollateral, loading: collatLoading } = useUniPerpCollateral(
    evmAddress as `0x${string}` | undefined
  );

  return (
    <div className={styles.tabSplit}>
      <section className={styles.tabCard}>
        <h3 className={styles.tabTitle}>Position state</h3>
        <div className={styles.fieldGrid}>
          <div className={styles.metricBlock}>
            <span className={styles.metricLabel}>Bias</span>
            <strong className={styles.metricValue}>{positionSnapshot.side}</strong>
          </div>
          <div className={styles.metricBlock}>
            <span className={styles.metricLabel}>Exposure</span>
            <strong className={styles.metricValue}>{positionSnapshot.exposure}</strong>
          </div>
          <div className={styles.metricBlock}>
            <span className={styles.metricLabel}>Leverage</span>
            <strong className={styles.metricValue}>{positionSnapshot.leverage}</strong>
          </div>
          <div className={styles.metricBlock}>
            <span className={styles.metricLabel}>uPnL</span>
            <strong className={styles.metricValue}>{positionSnapshot.unrealized}</strong>
          </div>
        </div>
        <p className={styles.panelCopy}>{positionSnapshot.thesis}</p>
        <div className={styles.tradeActions}>
          <button type="button" className={styles.btnLong}>Buy / Long</button>
          <button type="button" className={styles.btnShort}>Sell / Short</button>
          <button type="button" className={styles.btnClose}>Close</button>
        </div>
        <div className={styles.tradeActions} style={{ marginTop: "8px" }}>
          <button type="button" className={styles.btnSecondary}>Add Margin</button>
          <button type="button" className={styles.btnSecondary}>Reduce</button>
        </div>
      </section>

      <section className={styles.tabCard}>
        <h3 className={styles.tabTitle}>Levels in play</h3>
        <div className={styles.levelStack}>
          {keyLevels.map((level) => (
            <div key={level.label} className={`${styles.levelRow} ${styles[`tone${level.tone}`]}`}>
              <span>{level.label}</span>
              <strong>{level.price.toFixed(1)}</strong>
            </div>
          ))}
        </div>
        {evmAddress && (
          <div className={styles.uniperpBlock}>
            <span className={styles.uniperpLabel}>uniiPERP · Unichain Sepolia</span>
            <div className={styles.marginRow}>
              <span className={styles.metricLabel}>Free collateral</span>
              <span className={styles.marginValue}>{collatLoading ? "..." : freeCollateral}</span>
            </div>
            <div className={styles.marginRow}>
              <span className={styles.metricLabel}>Total collateral</span>
              <span className={styles.marginValue}>{collatLoading ? "..." : totalCollateral}</span>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function AgentsTab() {
  // Map agent IDs to live phase indicators for animation
  const agentPhases: Record<AgentId, "idle" | "waiting" | "commit" | "reveal" | "approved" | "vetoed" | "error"> = {
    signal: "waiting",    // OI spike — monitoring
    research: "approved", // thesis approved
    statistical: "approved", // stat confirmed
    counter: "approved", // counter addressed
    risk: "approved",    // risk approved
    factcheck: "approved", // data validated
    execution: "reveal", // wallet TEE route — active reveal phase
    wallet: "commit",    // attestation committing on-chain
  };

  return (
    <div className={styles.tabSplit}>
      <section className={styles.tabCard}>
        <h3 className={styles.tabTitle}>Agent swarm — live states</h3>
        <div className={styles.agentList}>
          {agentCards.map((agent) => {
            const phase = agentPhases[agent.id];
            return (
              <div key={agent.id} className={styles.agentRow}>
                <div className={styles.agentInfo}>
                  <div className={styles.agentStatusRow}>
                    <span className={`${styles.agentLiveDot} ${styles[`dot${phase.charAt(0).toUpperCase() + phase.slice(1)}`]}`} />
                    <strong className={styles.agentName}>{agent.label}</strong>
                    <span className={styles.phaseBadge}>{phase}</span>
                  </div>
                  <p className={styles.agentRoleText}>{agent.role}</p>
                  {agent.onChainReputation !== undefined && (
                    <span className={styles.agentRep}>
                      rep {agent.onChainReputation}
                    </span>
                  )}
                  {(phase === "commit" || phase === "reveal" || phase === "waiting") && (
                    <div className={styles.agentActivityBar} />
                  )}
                </div>
                <div className={styles.agentStatusBlock}>
                  <span className={styles.agentStatusText}>{agent.status}</span>
                  {agent.lastInference && (
                    <span className={styles.agentInfCount}>
                      #{agent.lastInference.requestId}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className={styles.tabCard}>
        <h3 className={styles.tabTitle}>Margin + market state</h3>
        <div className={styles.marginBlock}>
          <div className={styles.marginRow}>
            <span className={styles.metricLabel}>Margin util</span>
            <span className={`${styles.marginValue} ${styles[`margin_${marginState.marginHealth}`]}`}>
              {marginState.utilizationPct}%
            </span>
          </div>
          <div className={styles.marginRow}>
            <span className={styles.metricLabel}>Health</span>
            <span className={`${styles.marginValue} ${styles[`health_${marginState.marginHealth}`]}`}>
              {marginState.marginHealth}
            </span>
          </div>
          <div className={styles.marginRow}>
            <span className={styles.metricLabel}>Available</span>
            <span className={styles.marginValue}>{marginState.availableMargin}</span>
          </div>
          <div className={styles.marginRow}>
            <span className={styles.metricLabel}>OI delta</span>
            <span className={`${styles.marginValue} ${perpMarket.oiChangePct > 5 ? styles.warnVal : ""}`}>
              +{perpMarket.oiChangePct}%
            </span>
          </div>
          <div className={styles.marginRow}>
            <span className={styles.metricLabel}>Funding</span>
            <span className={`${styles.marginValue} ${perpMarket.fundingTrend === "rising" ? styles.warnVal : ""}`}>
              {perpMarket.funding.toFixed(3)}% {perpMarket.fundingTrend === "rising" ? "↑" : perpMarket.fundingTrend === "falling" ? "↓" : "→"}
            </span>
          </div>
          <div className={styles.marginRow}>
            <span className={styles.metricLabel}>Basis</span>
            <span className={styles.marginValue}>{perpMarket.basis} {perpMarket.basisSpread}bps</span>
          </div>
        </div>

        <h4 className={styles.tabSubTitle}>Whale positions</h4>
        <div className={styles.whaleList}>
          {whalePositions.map((w) => (
            <div key={w.address} className={styles.whaleRow}>
              <span className={`${styles.whaleSide} ${w.side === "long" ? styles.bullVal : styles.bearVal}`}>
                {w.side.toUpperCase()}
              </span>
              <span className={styles.whaleSize}>{w.sizeUsd}</span>
              <span className={styles.whaleEntry}>@{w.entry}</span>
              <span className={`${styles.whalePnl} ${w.pnl.startsWith("+") ? styles.bullVal : styles.bearVal}`}>
                {w.pnl}
              </span>
            </div>
          ))}
        </div>

        <h4 className={styles.tabSubTitle}>Liquidation zones</h4>
        <div className={styles.liqList}>
          {liquidationZones.map((z) => (
            <div key={z.level} className={`${styles.liqRow} ${z.side === "long" ? styles.bullLiq : styles.bearLiq}`}>
              <span className={styles.liqLevel}>{z.level}</span>
              <span className={styles.liqSide}>{z.side}</span>
              <span className={styles.liqCluster}>{z.clusterUsd}</span>
              <span className={styles.liqCount}>~{z.estLiquidationCount}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export default function TradingDeskPage() {
  const [range, setRange] = useState<DeskRange>("1h");
  const [activeTab, setActiveTab] = useState<DeskTab>("orders");

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.brandBlock}>
          <div className={styles.brandLine}>
            <span className={styles.brandTitle}>AMP Desk</span>
            <span className={styles.symbolPill}>{marketSnapshot.symbol}</span>
            <span className={styles.livePrice}>${marketSnapshot.price.toFixed(2)}</span>
            <span className={styles.liveChange}>+{marketSnapshot.changePct.toFixed(1)}%</span>
          </div>
          <div className={styles.subLine}>
            funding {perpMarket.fundingTrend === "rising" ? "↑" : perpMarket.fundingTrend === "falling" ? "↓" : "→"} {perpMarket.funding.toFixed(3)}% · oi {perpMarket.openInterest} · next {perpMarket.nextFunding}
          </div>
        </div>

        <div className={styles.headerNav}>
          <Link href="/" className={styles.navLink}>
            Trust Review
          </Link>
          <Link href="/developers" className={styles.navLink}>
            Developers
          </Link>
          <Link href="/memory" className={styles.navLink}>
            Audit
          </Link>
          <Link href="/chain-memory" className={styles.navLink}>
            Chain
          </Link>
          <Link href="/copilot" className={styles.navLink}>
            Legacy
          </Link>
          <span className={styles.statusCluster}>{CLUSTER}</span>
          <LiveStateChip />
          <WalletMultiButton />
          <EvmWalletButton />
        </div>
      </header>

      <main className={styles.workspace}>
        <section className={styles.mainPanel}>
          <div className={styles.chartToolbar}>
            <div className={styles.toolRail} aria-label="Chart tools">
              <button type="button" className={styles.toolButton} aria-label="Crosshair">
                +
              </button>
              <button type="button" className={styles.toolButton} aria-label="Trend line">
                /
              </button>
              <button type="button" className={styles.toolButton} aria-label="Fib">
                F
              </button>
            </div>

            <div className={styles.chartPanel}>
              <div className={styles.panelTopbar}>
                <div className={styles.panelMeta}>
                  <span className={styles.panelTitle}>Chart</span>
                  <span className={styles.panelHint}>agent memory is pushed into tabs below</span>
                </div>
                <div className={styles.timeframeGroup} role="tablist" aria-label="Chart range">
                  {RANGE_OPTIONS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={`${styles.rangeButton} ${range === option ? styles.rangeActive : ""}`}
                      onClick={() => setRange(option)}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              </div>

              <CandleChart range={range} />
              <KeyLevelsOverlay range={range} />
            </div>
          </div>

          <section className={styles.tabPanel}>
            <div className={styles.tabHeader} role="tablist" aria-label="Desk tabs">
              <div className={styles.tabGroupLabel}>Trading</div>
              {TABS.filter((t) => t.group === "trading").map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  className={`${styles.tabButton} ${activeTab === tab.id ? styles.tabActive : ""}`}
                  onClick={() => setActiveTab(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
              <div className={styles.tabSpacer} />
              <div className={styles.tabGroupLabel}>Agents</div>
              {TABS.filter((t) => t.group === "agents").map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  className={`${styles.tabButton} ${activeTab === tab.id ? styles.tabActive : ""}`}
                  onClick={() => setActiveTab(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className={styles.tabBody} role="tabpanel">
              {activeTab === "orders" && <OrdersTab />}
              {activeTab === "position" && <PositionTab />}
              {activeTab === "decision" && <DecisionLogTab />}
              {activeTab === "agents" && <AgentsTab />}
            </div>
          </section>
        </section>

        <aside className={styles.sideRail}>
          <section className={styles.sideCard}>
            <div className={styles.sideHead}>
              <span className={styles.panelTitle}>Position</span>
              <span className={styles.sideValue}>{positionSnapshot.side}</span>
            </div>
            <div className={styles.sideMetrics}>
              <div className={styles.sideMetric}>
                <span className={styles.metricLabel}>Exposure</span>
                <strong className={styles.metricValue}>{positionSnapshot.exposure}</strong>
              </div>
              <div className={styles.sideMetric}>
                <span className={styles.metricLabel}>Lev</span>
                <strong className={styles.metricValue}>{positionSnapshot.leverage}</strong>
              </div>
              <div className={styles.sideMetric}>
                <span className={styles.metricLabel}>uPnL</span>
                <strong className={styles.metricValue}>{positionSnapshot.unrealized}</strong>
              </div>
            </div>
          </section>

          <section className={styles.sideCard}>
            <div className={styles.sideHead}>
              <span className={styles.panelTitle}>Ticket</span>
              <span className={styles.sideValue}>{orderTicket.maxLoss}</span>
            </div>
            <div className={styles.compactRows}>
              <div className={styles.compactRow}>
                <span>Entry</span>
                <strong>{orderTicket.entryZone}</strong>
              </div>
              <div className={styles.compactRow}>
                <span>Stop</span>
                <strong>{orderTicket.stop}</strong>
              </div>
              <div className={styles.compactRow}>
                <span>TP</span>
                <strong>{orderTicket.takeProfit}</strong>
              </div>
            </div>
          </section>
        </aside>
      </main>
    </div>
  );
}
