"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { CLUSTER, HELIUS_RPC, PDA_SEEDS, PROGRAM_ID as PROGRAM_ID_STR } from "@/lib/constants";
import {
  PROGRAM_ID,
  decodeAgent,
  decodeConfig,
  loadLatestInferenceState,
  decodeMemoryEvent,
  findAgentPDA,
  findConfigPDA,
  findMemoryPDA,
  type DecodedAgent,
  type DecodedConfig,
  type DecodedInferenceRequest,
  type DecodedInferenceResult,
  type DecodedMemoryEvent,
} from "@/lib/protocol-client";
import styles from "./DeveloperPortalPage.module.css";

type CopyState = "idle" | "copied";

interface ExplorerState {
  configPda: string | null;
  config: DecodedConfig | null;
  agentPda: string | null;
  agent: DecodedAgent | null;
  memoryEvents: DecodedMemoryEvent[];
  latestRequest: DecodedInferenceRequest | null;
  latestRequestPda: string | null;
  latestInference: DecodedInferenceResult | null;
  latestInferencePda: string | null;
}

interface StatusSummary {
  tone: "ok" | "warn" | "info";
  title: string;
  detail: string;
}

const QUICKSTART_SNIPPET = `import {
  buildRegisterAgentIx,
  findAgentPDA,
  prepareInferenceRequest,
} from "@/lib/protocol-client";

const [agentPda] = await findAgentPDA(wallet.publicKey);

// 1. Register a wallet-owned agent identity
const registerIx = buildRegisterAgentIx(wallet.publicKey, agentPda, "treasury-guardian-v1");

// 2. Resolve the full request lifecycle from config + agent state
const prepared = await prepareInferenceRequest(
  connection,
  wallet.publicKey,
  "Should I execute this wallet action now?",
  agent
);

// 3. Include prepared.requestPda in requestInference, then watch prepared.resultPda
//    recordInferenceResult => request_id + memory_hash + attestation_hash`;

const MEMORY_WRITE_SNIPPET = `// Oracle-side callback after memory is written and anchored
await program.methods
  .recordMemoryAttestation(
    contentHash,
    priorHash,
    "context",
    ipfsCid,
    reportData,
    enclaveId,
    rawQuote
  )
  .accounts({
    agent,
    memoryEvent,
    attestationSigner: oracleKeypair.publicKey,
    configAccount,
    payer,
  })
  .rpc();`;

const SOLANA_FLOW_SNIPPET = `// Inspired by Solana oracle callback patterns:
// request on-chain -> execute off-chain -> verify callback on-chain

pub fn request_inference(ctx: Context<RequestInference>, prompt: String, memory_slot: u64) -> Result<()> {
    // persist an InferenceRequest PDA with prompt_hash + requester + request_id
    // transfer fee to treasury
    // let the oracle pick up the stable request account off-chain
}

pub fn record_inference_result(
    ctx: Context<RecordInferenceResult>,
    result: String,
    memory_hash: String,
    attestation_hash: String,
) -> Result<()> {
    require_keys_eq!(ctx.accounts.oracle_signer.key(), ctx.accounts.config_account.oracle, ErrorCode::UnauthorizedOracle);
    // bind the receipt back to the request PDA and mark it fulfilled
}`;

const API_REFERENCE = [
  {
    name: "registerAgent",
    signature: "registerAgent(name: string)",
    summary: "Anchors a wallet-owned agent identity on Solana. Every memory event and inference receipt hangs off this PDA.",
  },
  {
    name: "recordMemoryAttestation",
    signature:
      "recordMemoryAttestation(content_hash, prior_hash, event_type, ipfs_cid, report_data, enclave_id, raw_quote)",
    summary: "Writes the memory-chain checkpoint with report data and enclave identity for auditability. Content stays off-chain; only anchors go on-chain.",
  },
  {
    name: "requestInference",
    signature: "requestInference(prompt: string, memory_slot: u64)",
    summary: "Creates a stable InferenceRequest PDA, binds it to the current memory checkpoint, and settles the fee on-chain.",
  },
  {
    name: "recordInferenceResult",
    signature: "recordInferenceResult(result, memory_hash, attestation_hash)",
    summary: "Posts the inference receipt on-chain and links it to the originating request for full lifecycle inspection.",
  },
];

const SIDEBAR_GROUPS = [
  {
    label: "Overview",
    items: [
      { href: "#overview", title: "Protocol Overview" },
      { href: "#architecture", title: "Architecture" },
      { href: "#trust-boundary", title: "Trust Boundary" },
    ],
  },
  {
    label: "Develop",
    items: [
      { href: "#explorer", title: "Agent Explorer" },
      { href: "#quickstart", title: "Quickstart" },
      { href: "#solana-api", title: "Solana API" },
      { href: "#account-layout", title: "Account Layout" },
    ],
  },
  {
    label: "Tools",
    items: [
      { href: "/chain-memory", title: "Chain Memory" },
      { href: "/", title: "Trust Review" },
      { href: "/desk", title: "AMP Desk" },
      { href: "/copilot", title: "Legacy Flow" },
    ],
  },
];

function shortValue(value: string, head = 8, tail = 6): string {
  if (!value) return "—";
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

function accountExplorerUrl(address: string): string {
  const clusterParam = CLUSTER === "devnet" ? "?cluster=devnet" : "";
  return `https://solscan.io/account/${address}${clusterParam}`;
}

function formatTimestamp(unix: number): string {
  if (!unix) return "—";
  return new Date(unix * 1000).toLocaleString();
}

function normalizeError(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string" && error) return error;
  return fallback;
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data.buffer as ArrayBuffer);
  return Array.from(new Uint8Array(digest))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<CopyState>("idle");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setState("idle"), 1600);
    } catch {
      setState("idle");
    }
  }, [value]);

  return (
    <button
      type="button"
      className={styles.copyButton}
      onClick={handleCopy}
      aria-label={`Copy ${label}`}
    >
      {state === "copied" ? "Copied" : "Copy"}
    </button>
  );
}

function ArtifactRow({
  label,
  value,
  href,
}: {
  label: string;
  value: string;
  href?: string;
}) {
  return (
    <div className={styles.artifactRow}>
      <span className={styles.artifactLabel}>{label}</span>
      <div className={styles.artifactValueWrap}>
        {href ? (
          <a className={styles.artifactLink} href={href} target="_blank" rel="noreferrer">
            {shortValue(value)}
          </a>
        ) : (
          <code className={styles.artifactValue} title={value}>
            {shortValue(value)}
          </code>
        )}
        <CopyButton value={value} label={label} />
      </div>
    </div>
  );
}

function CodeBlock({
  title,
  language,
  code,
}: {
  title: string;
  language: string;
  code: string;
}) {
  return (
    <section className={styles.codeBlock}>
      <div className={styles.codeHeader}>
        <div>
          <span className={styles.codeKicker}>{title}</span>
          <strong>{language}</strong>
        </div>
        <CopyButton value={code} label={title} />
      </div>
      <pre className={styles.pre}>
        <code>{code}</code>
      </pre>
    </section>
  );
}

function useExplorerState() {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const [state, setState] = useState<ExplorerState>({
    configPda: null,
    config: null,
    agentPda: null,
    agent: null,
    memoryEvents: [],
    latestRequest: null,
    latestRequestPda: null,
    latestInference: null,
    latestInferencePda: null,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const [configPda] = await findConfigPDA();
      const configInfo = await connection.getAccountInfo(configPda);
      const nextConfig = configInfo?.data
        ? decodeConfig(configInfo.data as Uint8Array)
        : null;

      if (!publicKey) {
        setState({
          configPda: configPda.toBase58(),
          config: nextConfig,
          agentPda: null,
          agent: null,
          memoryEvents: [],
          latestRequest: null,
          latestRequestPda: null,
          latestInference: null,
          latestInferencePda: null,
        });
        return;
      }

      const [agentPda] = await findAgentPDA(publicKey);
      const agentInfo = await connection.getAccountInfo(agentPda);

      if (!agentInfo?.data) {
        setState({
          configPda: configPda.toBase58(),
          config: nextConfig,
          agentPda: agentPda.toBase58(),
          agent: null,
          memoryEvents: [],
          latestRequest: null,
          latestRequestPda: null,
          latestInference: null,
          latestInferencePda: null,
        });
        return;
      }

      const agent = decodeAgent(agentInfo.data as Uint8Array);
      const memoryPairs = await Promise.all(
        Array.from({ length: agent.memory_count }, (_, index) =>
          findMemoryPDA(agentPda, BigInt(index))
        )
      );
      const memoryInfos = memoryPairs.length
        ? await connection.getMultipleAccountsInfo(memoryPairs.map(([pda]) => pda))
        : [];
      const memoryEvents = memoryInfos
        .map((info) => (info?.data ? decodeMemoryEvent(info.data as Uint8Array) : null))
        .filter((event): event is DecodedMemoryEvent => Boolean(event))
        .sort((left, right) => right.sequence - left.sequence);

      const latestLifecycle = await loadLatestInferenceState(connection, agentPda, agent);

      setState({
        configPda: configPda.toBase58(),
        config: nextConfig,
        agentPda: agentPda.toBase58(),
        agent,
        memoryEvents,
        latestRequest: latestLifecycle.request,
        latestRequestPda: latestLifecycle.requestPda,
        latestInference: latestLifecycle.result,
        latestInferencePda: latestLifecycle.resultPda,
      });
    } catch (error: unknown) {
      setError(normalizeError(error, "Could not load the current agent explorer state."));
    } finally {
      setLoading(false);
    }
  }, [connection, publicKey]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { state, loading, error, refresh };
}

function useChainSummary(events: DecodedMemoryEvent[]) {
  const [summary, setSummary] = useState<StatusSummary>({
    tone: "info",
    title: "Waiting for memory",
    detail: "No anchored memory events are available yet.",
  });

  useEffect(() => {
    let cancelled = false;

    async function verify() {
      if (!events.length) {
        setSummary({
          tone: "info",
          title: "No anchored memory yet",
          detail: "Once the oracle records memory checkpoints, the explorer will verify sequence order and prior-hash continuity here.",
        });
        return;
      }

      const ascending = [...events].sort((left, right) => left.sequence - right.sequence);
      for (let index = 0; index < ascending.length; index += 1) {
        const current = ascending[index];
        if (current.sequence !== index) {
          if (cancelled) return;
          setSummary({
            tone: "warn",
            title: "Sequence gap detected",
            detail: `Expected event ${index}, found event ${current.sequence}. The anchored memory chain is not contiguous.`,
          });
          return;
        }

        if (index === 0) continue;

        const previous = ascending[index - 1];
        const expectedPriorHash = await sha256Hex(previous.content_hash);
        if (current.prior_hash !== expectedPriorHash) {
          if (cancelled) return;
          setSummary({
            tone: "warn",
            title: "Prior-hash mismatch",
            detail: `Event ${current.sequence} does not point to the expected previous content hash.`,
          });
          return;
        }
      }

      if (cancelled) return;
      setSummary({
        tone: "ok",
        title: "Memory chain intact",
        detail: "Every anchored event is contiguous and links back to the previous memory checkpoint with the expected SHA-256 chain.",
      });
    }

    verify().catch(() => {
      if (cancelled) return;
      setSummary({
        tone: "warn",
        title: "Verification unavailable",
        detail: "The browser could not recompute the memory-chain hashes for this session.",
      });
    });

    return () => {
      cancelled = true;
    };
  }, [events]);

  return summary;
}

function useReceiptSummary(
  latestEvent: DecodedMemoryEvent | null,
  latestInference: DecodedInferenceResult | null
) {
  const [summary, setSummary] = useState<StatusSummary>({
    tone: "info",
    title: "No receipt loaded",
    detail: "Request an inference after memory is anchored to inspect the receipt binding.",
  });

  useEffect(() => {
    let cancelled = false;

    async function verify() {
      if (!latestEvent || !latestInference) {
        setSummary({
          tone: "info",
          title: "Waiting for a bound receipt",
          detail: "The explorer compares the latest receipt against the newest anchored memory event only after both exist.",
        });
        return;
      }

      const expectedMemoryHash = await sha256Hex(
        `${latestEvent.content_hash}${latestEvent.prior_hash}`
      );

      if (cancelled) return;

      if (latestInference.memory_hash !== expectedMemoryHash) {
        setSummary({
          tone: "warn",
          title: "Receipt mismatch",
          detail: "The latest inference receipt does not point at the newest anchored memory checkpoint.",
        });
        return;
      }

      setSummary({
        tone: "ok",
        title: "Receipt bound to memory",
        detail: "The latest on-chain inference receipt resolves to the same memory state currently shown in the explorer.",
      });
    }

    verify().catch(() => {
      if (cancelled) return;
      setSummary({
        tone: "warn",
        title: "Receipt verification unavailable",
        detail: "The browser could not recompute the expected memory hash from the latest anchored checkpoint.",
      });
    });

    return () => {
      cancelled = true;
    };
  }, [latestEvent, latestInference]);

  return summary;
}

function StatusCard({ summary }: { summary: StatusSummary }) {
  return (
    <article className={`${styles.statusCard} ${styles[`tone${summary.tone}`]}`}>
      <div className={styles.statusHeader}>
        <strong>{summary.title}</strong>
        <span className={styles.statusTone}>{summary.tone}</span>
      </div>
      <p>{summary.detail}</p>
    </article>
  );
}

function DeveloperPortalPage() {
  const { publicKey } = useWallet();
  const { state, loading, error, refresh } = useExplorerState();
  const latestEvent = state.memoryEvents[0] ?? null;
  const chainSummary = useChainSummary(state.memoryEvents);
  const receiptSummary = useReceiptSummary(latestEvent, state.latestInference);

  const metrics = useMemo(
    () => [
      {
        label: "Memory events",
        value: state.agent ? String(state.agent.memory_count) : "0",
        detail: "Anchored checkpoints",
      },
      {
        label: "Inference receipts",
        value: state.agent ? String(state.agent.inference_count) : "0",
        detail: "On-chain receipts",
      },
      {
        label: "Cluster",
        value: CLUSTER,
        detail: "Current network",
      },
      {
        label: "Oracle mode",
        value: state.config?.oracle ? "configured" : "unavailable",
        detail: "Config account state",
      },
    ],
    [state.agent, state.config]
  );

  return (
    <div className={styles.pageShell}>
      <aside className={styles.sidebar}>
        <div className={styles.sidebarBrand}>
          <div className={styles.brandMark}>AMP</div>
          <div>
            <strong>Agent Memory Protocol</strong>
            <p>Verifiable memory and inference for Solana agents</p>
          </div>
        </div>

        <nav className={styles.sidebarNav} aria-label="Page navigation">
          {SIDEBAR_GROUPS.map((group) => (
            <section key={group.label} className={styles.navGroup}>
              <span className={styles.navLabel}>{group.label}</span>
              {group.items.map((item) =>
                item.href.startsWith("#") ? (
                  <a key={item.title} href={item.href} className={styles.navLink}>
                    {item.title}
                  </a>
                ) : (
                  <Link key={item.title} href={item.href} className={styles.navLink}>
                    {item.title}
                  </Link>
                )
              )}
            </section>
          ))}
        </nav>

        <div className={styles.sidebarFoot}>
          <div className={styles.pillRow}>
            <span className={styles.sidebarPill}>Solana-native</span>
            <span className={styles.sidebarPill}>Solana PDA explorer</span>
          </div>
          <p>
            The docs lead with developer ergonomics. The explorer makes the memory-chain and
            inference receipts inspectable.
          </p>
        </div>
      </aside>

      <div className={styles.mainShell}>
        <header className={styles.topbar}>
          <label className={styles.searchWrap}>
            <span className={styles.searchLabel}>Search</span>
            <input
              className={styles.searchInput}
              type="search"
              placeholder="Find explorers, accounts, or Solana instructions"
              readOnly
              aria-label="Documentation search placeholder"
            />
          </label>

          <div className={styles.topbarActions}>
            <a className={styles.topbarLink} href="#explorer">
              Explorer
            </a>
            <a className={styles.topbarLink} href="#solana-api">
              API
            </a>
            <Link className={styles.topbarLink} href="/dev">
              Proof Review
            </Link>
            <WalletMultiButton />
          </div>
        </header>

        <main className={styles.content}>
          <section id="overview" className={styles.heroSection}>
            <div className={styles.heroCopy}>
              <span className={styles.eyebrow}>Developers Overview</span>
              <h1>Verifiable memory platform for Solana agents.</h1>
              <p className={styles.heroLead}>
                Build agents that store memory off-chain, anchor the memory-chain on Solana,
                settle inference on-chain, and expose receipts that third parties can inspect
                without trusting your backend.
              </p>
              <div className={styles.heroActions}>
                <a href="#quickstart" className={styles.primaryButton}>
                  Get started
                </a>
                <a href="#explorer" className={styles.secondaryButton}>
                  Open explorer
                </a>
              </div>
              <div className={styles.metricGrid}>
                {metrics.map((metric) => (
                  <article key={metric.label} className={styles.metricCard}>
                    <span>{metric.label}</span>
                    <strong>{metric.value}</strong>
                    <p>{metric.detail}</p>
                  </article>
                ))}
              </div>
            </div>

            <aside className={styles.heroPanel}>
              <div className={styles.panelHeader}>
                <span className={styles.eyebrow}>Live network snapshot</span>
                <strong>{publicKey ? "Connected wallet explorer" : "Connect a wallet to inspect an agent"}</strong>
              </div>
              <div className={styles.quickFacts}>
                <ArtifactRow
                  label="program_id"
                  value={PROGRAM_ID_STR}
                  href={accountExplorerUrl(PROGRAM_ID.toBase58())}
                />
                {state.configPda ? (
                  <ArtifactRow
                    label="config_pda"
                    value={state.configPda}
                    href={accountExplorerUrl(state.configPda)}
                  />
                ) : null}
                <ArtifactRow label="rpc" value={HELIUS_RPC} />
              </div>
              <div className={styles.inlineNotice}>
                The root surface now behaves like a developer portal: docs first, live proof state
                second, raw account inspection when you need it.
              </div>
            </aside>
          </section>

          <section id="architecture" className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.eyebrow}>Architecture</span>
              <h2>Memory-chain inside the enclave. Receipts on-chain. Explorer on top.</h2>
              <p>
                The flow follows the same shape serious oracle-backed Solana systems use: request
                on-chain, execute off-chain, verify callback on-chain, then expose the resulting
                state through a clean developer surface.
              </p>
            </div>

            <div className={styles.architectureGrid}>
              <article className={styles.flowCard}>
                <span className={styles.stepBadge}>01</span>
                <h3>Register the agent</h3>
                <p>
                  A wallet-owned agent PDA becomes the anchor for memory checkpoints and inference
                  receipts.
                </p>
              </article>
              <article className={styles.flowCard}>
                <span className={styles.stepBadge}>02</span>
                <h3>Anchor memory on Solana</h3>
                <p>
                  The encrypted memory blob stays off-chain while the enclave emits the report data,
                  enclave identity, and raw quote material needed to audit the checkpoint.
                </p>
              </article>
              <article className={styles.flowCard}>
                <span className={styles.stepBadge}>03</span>
                <h3>Request memory-bound inference</h3>
                <p>
                  The wallet settles the fee on Solana, and the oracle runs inference against the
                  latest memory-chain state.
                </p>
              </article>
              <article className={styles.flowCard}>
                <span className={styles.stepBadge}>04</span>
                <h3>Inspect the receipt</h3>
                <p>
                  The explorer compares the newest receipt with the latest memory checkpoint so a
                  third party can verify what state backed the response.
                </p>
              </article>
            </div>
          </section>

          <section id="explorer" className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.eyebrow}>Explorer</span>
              <h2>Inspect the agent that produced the memory-chain inference.</h2>
              <p>
                This explorer is built into the docs surface. It reads the connected wallet&apos;s
                agent, newest memory-chain checkpoints, and latest inference receipt directly from
                Solana.
              </p>
            </div>

            <div className={styles.explorerGrid}>
              <section className={styles.explorerCard}>
                <div className={styles.cardTopbar}>
                  <div>
                    <span className={styles.cardKicker}>Agent state</span>
                    <h3>Live account explorer</h3>
                  </div>
                  <button type="button" className={styles.refreshButton} onClick={refresh}>
                    Refresh
                  </button>
                </div>

                {loading ? (
                  <div className={styles.loadingGrid} aria-busy="true">
                    <div className={styles.skeletonCard} />
                    <div className={styles.skeletonCard} />
                    <div className={styles.skeletonCard} />
                  </div>
                ) : error ? (
                  <div className={styles.emptyState}>
                    <strong>Explorer unavailable.</strong>
                    <p>{error}</p>
                    <button type="button" className={styles.secondaryButton} onClick={refresh}>
                      Retry
                    </button>
                  </div>
                ) : (
                  <div className={styles.stack}>
                    {state.config ? (
                      <div className={styles.infoPanel}>
                        <div className={styles.infoHeader}>
                          <strong>Protocol config</strong>
                          <span>{CLUSTER}</span>
                        </div>
                        <ArtifactRow
                          label="oracle"
                          value={state.config.oracle}
                          href={accountExplorerUrl(state.config.oracle)}
                        />
                        <ArtifactRow
                          label="fee_treasury"
                          value={state.config.fee_treasury}
                          href={accountExplorerUrl(state.config.fee_treasury)}
                        />
                        <ArtifactRow label="enclave_id" value={state.config.enclave_id} />
                      </div>
                    ) : (
                      <div className={styles.emptyState}>
                        <strong>Config account missing.</strong>
                        <p>The explorer could not decode the protocol config PDA on this cluster.</p>
                      </div>
                    )}

                    {publicKey && state.agent ? (
                      <div className={styles.infoPanel}>
                        <div className={styles.infoHeader}>
                          <strong>{state.agent.name}</strong>
                          <span>{state.agent.memory_count} memories</span>
                        </div>
                        {state.agentPda ? (
                          <ArtifactRow
                            label="agent_pda"
                            value={state.agentPda}
                            href={accountExplorerUrl(state.agentPda)}
                          />
                        ) : null}
                        <ArtifactRow
                          label="owner"
                          value={state.agent.owner}
                          href={accountExplorerUrl(state.agent.owner)}
                        />
                        <div className={styles.inlineStatRow}>
                          <div>
                            <span>Registered</span>
                            <strong>{formatTimestamp(state.agent.registered_at)}</strong>
                          </div>
                          <div>
                            <span>Inference receipts</span>
                            <strong>{state.agent.inference_count}</strong>
                          </div>
                        </div>
                      </div>
                    ) : publicKey ? (
                      <div className={styles.emptyState}>
                        <strong>No agent registered for this wallet.</strong>
                        <p>
                          Connect through the legacy builder flow to create the wallet-owned agent
                          PDA, then come back here to inspect memory and receipts.
                        </p>
                        <Link href="/dev" className={styles.primaryButton}>
                          Open builder flow
                        </Link>
                      </div>
                    ) : (
                      <div className={styles.emptyState}>
                        <strong>Connect a wallet to inspect a live agent.</strong>
                        <p>
                          The protocol config is public, but the agent explorer needs a wallet so it
                          knows which PDA tree to load.
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </section>

              <section className={styles.explorerCard}>
                <div className={styles.cardTopbar}>
                  <div>
                    <span className={styles.cardKicker}>Verification</span>
                    <h3>Memory-chain and receipt status</h3>
                  </div>
                </div>

                <div className={styles.stack}>
                  <StatusCard summary={chainSummary} />
                  <StatusCard summary={receiptSummary} />

                  {state.latestInference ? (
                    <div className={styles.infoPanel}>
                      <div className={styles.infoHeader}>
                        <strong>Latest inference receipt</strong>
                        <span>{formatTimestamp(state.latestInference.timestamp)}</span>
                      </div>
                      {state.latestRequest ? (
                        <>
                          <ArtifactRow
                            label="request_id"
                            value={String(state.latestRequest.request_id)}
                          />
                          <ArtifactRow
                            label="request_status"
                            value={state.latestRequest.status}
                          />
                          <ArtifactRow
                            label="requester"
                            value={state.latestRequest.requester}
                            href={accountExplorerUrl(state.latestRequest.requester)}
                          />
                          <ArtifactRow
                            label="prompt_hash"
                            value={state.latestRequest.prompt_hash}
                          />
                        </>
                      ) : null}
                      {state.latestRequestPda ? (
                        <ArtifactRow
                          label="request_pda"
                          value={state.latestRequestPda}
                          href={accountExplorerUrl(state.latestRequestPda)}
                        />
                      ) : null}
                      {state.latestInferencePda ? (
                        <ArtifactRow
                          label="inference_pda"
                          value={state.latestInferencePda}
                          href={accountExplorerUrl(state.latestInferencePda)}
                        />
                      ) : null}
                      <ArtifactRow
                        label="memory_hash"
                        value={state.latestInference.memory_hash}
                      />
                      <ArtifactRow
                        label="attestation_hash"
                        value={state.latestInference.attestation_hash}
                      />
                      <p className={styles.receiptText}>{state.latestInference.result}</p>
                    </div>
                  ) : (
                    <div className={styles.emptyState}>
                      <strong>No inference receipt found.</strong>
                      <p>
                        After a successful oracle callback, the newest receipt will appear here with
                        its request record, bound memory hash, and attestation hash.
                      </p>
                    </div>
                  )}

                  <div className={styles.infoPanel}>
                    <div className={styles.infoHeader}>
                      <strong>Latest memory checkpoint</strong>
                      <span>{latestEvent ? `#${latestEvent.sequence}` : "none"}</span>
                    </div>
                    {latestEvent ? (
                      <>
                        <ArtifactRow label="content_hash" value={latestEvent.content_hash} />
                        <ArtifactRow label="prior_hash" value={latestEvent.prior_hash} />
                        <ArtifactRow label="report_data" value={latestEvent.report_data} />
                        <details className={styles.disclosure}>
                          <summary>Inspect anchor fields</summary>
                          <div className={styles.disclosureBody}>
                            <ArtifactRow label="enclave_id" value={latestEvent.enclave_id} />
                            {latestEvent.raw_quote ? (
                              <ArtifactRow label="raw_quote" value={latestEvent.raw_quote} />
                            ) : null}
                          </div>
                        </details>
                      </>
                    ) : (
                      <p className={styles.noteText}>
                        No memory checkpoints are visible yet. Seed the agent through the memory write
                        flow and return here to inspect the chain.
                      </p>
                    )}
                  </div>
                </div>
              </section>
            </div>
          </section>

          <section id="quickstart" className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.eyebrow}>Quickstart</span>
              <h2>Use the browser-safe TypeScript client or Anchor-compatible callbacks.</h2>
              <p>
                The frontend client keeps instruction encoding browser-safe, while the program and
                oracle pattern stay close to the Solana callback model you referenced.
              </p>
            </div>

            <div className={styles.docsGrid}>
              <CodeBlock title="Client Quickstart" language="TypeScript" code={QUICKSTART_SNIPPET} />
              <CodeBlock title="Memory Anchor Callback" language="TypeScript / Anchor" code={MEMORY_WRITE_SNIPPET} />
            </div>
          </section>

          <section id="solana-api" className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.eyebrow}>Solana API</span>
              <h2>Program instructions for memory, inference, and receipts.</h2>
              <p>
                The API is intentionally narrow. Wallets own agent identities, the oracle handles
                memory anchoring, and the explorer consumes the resulting PDAs.
              </p>
            </div>

            <div className={styles.apiGrid}>
              <div className={styles.referenceList}>
                {API_REFERENCE.map((item) => (
                  <article key={item.name} className={styles.referenceCard}>
                    <span className={styles.referenceName}>{item.name}</span>
                    <code className={styles.referenceSignature}>{item.signature}</code>
                    <p>{item.summary}</p>
                  </article>
                ))}
              </div>
              <CodeBlock title="Oracle Callback Shape" language="Rust / Anchor" code={SOLANA_FLOW_SNIPPET} />
            </div>
          </section>

          <section id="account-layout" className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.eyebrow}>Account Layout</span>
              <h2>Explorer-facing PDAs</h2>
              <p>
                The docs page and the standalone explorer are both reading the same on-chain account
                tree. These are the seeds that matter when you build new clients or auditors.
              </p>
            </div>

            <div className={styles.layoutGrid}>
              <article className={styles.seedCard}>
                <span className={styles.seedLabel}>Config</span>
                <code>["{PDA_SEEDS.config}"]</code>
                <p>Oracle authority, treasury, and enclave identity anchor.</p>
              </article>
              <article className={styles.seedCard}>
                <span className={styles.seedLabel}>Agent</span>
                <code>["{PDA_SEEDS.agent}", owner]</code>
                <p>Wallet-owned identity for memory-chain checkpoints and inference receipts.</p>
              </article>
              <article className={styles.seedCard}>
                <span className={styles.seedLabel}>Memory Event</span>
                <code>["{PDA_SEEDS.memory}", agent, sequence]</code>
                <p>Anchored memory checkpoint with prior-hash continuity and anchor fields.</p>
              </article>
              <article className={styles.seedCard}>
                <span className={styles.seedLabel}>Inference Request</span>
                <code>["{PDA_SEEDS.request}", agent, request_id]</code>
                <p>Stable request object with requester, prompt hash, memory slot, and callback status.</p>
              </article>
              <article className={styles.seedCard}>
                <span className={styles.seedLabel}>Inference Result</span>
                <code>["{PDA_SEEDS.inference}", agent, request_id]</code>
                <p>On-chain receipt keyed by the same request id, binding the model output to a specific memory hash.</p>
              </article>
            </div>
          </section>

          <section id="trust-boundary" className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.eyebrow}>Trust Boundary</span>
              <h2>What the browser proves now, and what still sits outside the glass.</h2>
            </div>
            <div className={styles.boundaryGrid}>
              <StatusCard
                summary={{
                  tone: "ok",
                  title: "Visible in this docs surface",
                  detail:
                    "Explorer-linked PDAs, memory sequence order, prior-hash continuity, and receipt-to-memory binding for the newest checkpoint.",
                }}
              />
              <StatusCard
                summary={{
                  tone: "info",
                  title: "Still an operator or backend step",
                  detail:
                    "Full anchor verification, deeper attestation parsing, and any compliance-specific policy logic still happen outside the browser.",
                }}
              />
              <StatusCard
                summary={{
                  tone: "warn",
                  title: "Why the docs page matters",
                  detail:
                    "Developers need one surface that explains the trust model, exposes the explorer, and shows the API shape without forcing them into disconnected demo routes.",
                }}
              />
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

export default DeveloperPortalPage;
