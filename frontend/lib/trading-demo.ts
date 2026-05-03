// trading-demo.ts
// Realistic perp trading agent swarm data structures.
// All domain-specific: funding rates, OI, margin health, liquidation zones.
// Agents: Research (thesis), Risk (margin/sizing veto), Execution (order staging), Wallet (signer/oracle)

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type DeskRange = "15m" | "1h" | "4h";
export type AgentId =
  | "signal"      // KappaSignal — detects patterns, regime shifts, funding anomalies
  | "research"    // AlphaOracle — thesis builder, evidence synthesis
  | "statistical" // BetaAnalyst — quantitative fit, momentum, volatility surface
  | "risk"        // ThetaRisk — margin, sizing, NAV veto
  | "counter"     // DeltaCritic — finds flaws in thesis before execution
  | "execution"   // execution agent — ladder, routing, passive fills
  | "factcheck"   // ZetaSentinel — validates external data, rejects bad signals
  | "wallet";    // TEE-verified signer — route + margin confirmation before signing
export type Tone = "bull" | "warn" | "flat";
export type DecisionState = "commit" | "reveal" | "approved" | "vetoed" | "revision";
export type OrderType = "limit" | "market" | "reduce_only";

export interface CandlePoint {
  label: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

// Market data specific to perpetual trading
export interface PerpMarketData {
  symbol: string;
  price: number;
  changePct: number;          // 24h price change %
  funding: number;             // current funding rate (e.g. 0.012 = 0.012%)
  fundingTrend: "rising" | "falling" | "stable";
  nextFunding: string;        // countdown string "HH:MM:SS"
  openInterest: string;        // formatted "$XXXM"
  oiChangePct: number;        // OI delta %
  basis: "contango" | "backwardation" | "flat";
  basisSpread: number;         // bps
  maxLeverage: number;         // x
  liquidationBuffer: number;   // % price must move against to trigger liquidation
  spotPrice: number;
  perpPrice: number;
  spotPerpBasis: number;      // perp - spot in bps
}

export interface LiquidationZone {
  level: number;
  side: "long" | "short";
  clusterUsd: string;         // cluster of liquidations at this level
  estLiquidationCount: number;
}

export interface WhalePosition {
  address: string;
  side: "long" | "short";
  sizeUsd: string;
  entry: number;
  pnl: string;
  leverage: number;
}

export interface MarginState {
  utilizationPct: number;     // current margin utilization
  maintenanceMargin: number;  // % of position value
  initialMargin: number;      // % required to open
  availableMargin: string;    // USDC available to draw
  totalExposure: string;      // total position size in USDC
  marginHealth: "healthy" | "warning" | "critical";
}

export interface OrderLeg {
  price: number;
  size: number;               // SOL per leg
  type: OrderType;
  reduceOnly: boolean;
  attachedStop?: number;
}

export interface RiskParameters {
  maxLeverage: number;        // desk cap
  maxLossPctNav: number;      // max loss as % of NAV
  stopLevel: number;           // hard invalidation price
  maxPositionSize: number;     // SOL
  approvedSizePct: number;     // % of intended size approved (0-100)
  marginBudget: string;        // USDC allocated for this trade
}

export interface AgentInference {
  id: string;
  requestId: number;           // protocol request ID
  attestationHash: string;    // from on-chain InferenceResult
  memoryHash: string;         // which memory slot informed this inference
  prompt: string;             // what was sent to the model
  response: string;           // what the model returned
  timestamp: number;           // unix
}

export interface AgentMemoryEvent {
  id: string;
  at: string;
  from: AgentId;
  to: AgentId;
  kind: "thesis" | "approval" | "execution" | "status" | "revision" | "veto";
  summary: string;
  detail: string;
  tags: string[];
  state: DecisionState;
  commitHash?: string;         // sha256 of sealed vote during commit phase
  attestationHash?: string;    // on-chain attestation after reveal
  sourceMessageIds: string[];
  agentInference?: AgentInference;  // real inference record if available
  riskParams?: RiskParameters;      // included for approval/execution events
}

export interface AgentCard {
  id: AgentId;
  label: string;
  role: string;
  roleDetail: string;         // domain-specific description
  status: string;             // current state
  lastInference?: AgentInference;
  onChainReputation?: number;  // from AMP protocol
}

export interface AgentChatMessage {
  id: string;
  at: string;
  from: AgentId;
  to: AgentId;
  body: string;
  tone: Tone;
  decisionId?: string;
  agentInference?: AgentInference;
}

// ---------------------------------------------------------------------------
// Market Snapshot — Perp-specific
// ---------------------------------------------------------------------------

export const perpMarket: PerpMarketData = {
  symbol: "SOL-PERP",
  price: 172.84,
  changePct: 3.4,
  funding: 0.012,             // 0.012% per 8h interval = ~13% annualized
  fundingTrend: "rising",     // funding has been creeping up
  nextFunding: "00:38:12",
  openInterest: "$412M",
  oiChangePct: 8.2,           // OI growing — crowd getting longer
  basis: "contango",
  basisSpread: 2.1,           // 2.1 bps — small contango, normal
  maxLeverage: 20,            // max allowed by venue
  liquidationBuffer: 4.9,     // % move against position triggers liquidation
  spotPrice: 172.65,
  perpPrice: 172.84,
  spotPerpBasis: 1.9,        // 1.9 bps (perp > spot = contango)
};

// ---------------------------------------------------------------------------
// Liquidation Heatmap
// ---------------------------------------------------------------------------

export const liquidationZones: LiquidationZone[] = [
  { level: 167.20, side: "long",  clusterUsd: "$2.4M", estLiquidationCount: 412 },
  { level: 168.40, side: "long",  clusterUsd: "$3.1M", estLiquidationCount: 547 },
  { level: 169.60, side: "long",  clusterUsd: "$1.8M", estLiquidationCount: 289 },
  { level: 174.10, side: "short", clusterUsd: "$1.2M", estLiquidationCount: 198 },
  { level: 175.30, side: "short", clusterUsd: "$2.7M", estLiquidationCount: 441 },
  { level: 176.80, side: "short", clusterUsd: "$4.1M", estLiquidationCount: 672 },
];

// ---------------------------------------------------------------------------
// Whale Positions (large perp positions on books)
// ---------------------------------------------------------------------------

export const whalePositions: WhalePosition[] = [
  { address: "7xLp1...k9m2", side: "long",  sizeUsd: "$8.2M",  entry: 158.40, pnl: "+$1.14M", leverage: 5.1 },
  { address: "AbcK9...r3p7", side: "long",  sizeUsd: "$5.7M",  entry: 165.20, pnl: "+$432K",  leverage: 3.8 },
  { address: "GhtY2...n8k1", side: "short", sizeUsd: "$3.1M",  entry: 178.50, pnl: "+$174K",  leverage: 2.2 },
  { address: "MnoP6...w4x9", side: "long",  sizeUsd: "$2.9M",  entry: 162.10, pnl: "+$312K",  leverage: 4.4 },
];

// ---------------------------------------------------------------------------
// Margin State
// ---------------------------------------------------------------------------

export const marginState: MarginState = {
  utilizationPct: 34,          // 34% — healthy, room to add
  maintenanceMargin: 0.5,      // 0.5% maintenance
  initialMargin: 5.0,         // 5% initial margin requirement
  availableMargin: "1,247 USDC",
  totalExposure: "892 USDC",
  marginHealth: "healthy",
};

// ---------------------------------------------------------------------------
// Key Levels — Perp specific
// ---------------------------------------------------------------------------

export const keyLevels = [
  { label: "Long liq cluster",  price: 167.20, tone: "warn" as const },  // first long liquidation wall above entry
  { label: "Risk invalidation", price: 168.40, tone: "flat" as const },  // hard stop — no debate
  { label: "Entry bid 2",       price: 170.80, tone: "bull" as const },
  { label: "Entry bid 1",       price: 171.40, tone: "bull" as const },
  { label: "Reclaim / fair",    price: 171.60, tone: "bull" as const },
  { label: "Current",           price: 172.84, tone: "flat" as const },
  { label: "Short liq cluster", price: 174.10, tone: "warn" as const },  // first short liquidation below current
  { label: "Expansion cap",     price: 176.80, tone: "warn" as const },  // second short liq cluster
];

// ---------------------------------------------------------------------------
// Position Snapshot
// ---------------------------------------------------------------------------

export const positionSnapshot = {
  side: "Flat",
  exposure: "0.00 / 2.40 SOL",
  leverage: "2.2x isolated",
  unrealized: "+0.00 USDC",
  thesis: "Reclaim zone hold (171.4-171.6) confirms market structure. Funding rising + OI growing long = risk of squeeze. Starter position only, passive fill.",
  // perp-specific additions
  marginUtilization: "34%",
  maxLossBudget: "0.8% NAV",
  timeToLiqLong: "4.9% move down",
  timeToLiqShort: "1.3% move up",
};

// ---------------------------------------------------------------------------
// Order Ticket — Perp-specific
// ---------------------------------------------------------------------------

export const orderTicket = {
  market: "SOL-PERP",
  entryZone: "171.4 - 170.8",
  stop: "168.40",
  takeProfit: "176.80",
  maxLoss: "0.8% NAV",
  mode: "TEE-verified / agent-staged",
  leverage: "2.2x isolated",
  orderType: "Limit + attached reduce-only stop",
  legs: [
    { price: 171.40, size: 0.80, type: "limit" as OrderType, reduceOnly: false },
    { price: 170.80, size: 0.60, type: "limit" as OrderType, reduceOnly: false },
    { price: 168.40, size: 1.40, type: "reduce_only" as OrderType, reduceOnly: true },
  ] as OrderLeg[],
};

// ---------------------------------------------------------------------------
// Order Book — Perp-specific
// ---------------------------------------------------------------------------

export const orderBook = {
  asks: [
    { price: "173.08", size: "142" },
    { price: "172.96", size: "118" },
    { price: "172.91", size: "96" },
    { price: "172.86", size: "88" },
  ],
  bids: [
    { price: "172.79", size: "105" },
    { price: "172.72", size: "131" },
    { price: "172.64", size: "154" },
    { price: "172.58", size: "173" },
  ],
};

// ---------------------------------------------------------------------------
// Execution Checklist — Shows each agent's gate in the pipeline
// ---------------------------------------------------------------------------

export const executionChecklist = [
  "signal: regime flagged, funding+OIOI state classified",
  "research: thesis built, directional bias confirmed",
  "statistical: edge +2.1% confirmed, momentum 0.73",
  "counter: flaws addressed, stop moved to 167.0",
  "risk: approved 25% size, margin 41%, stop 167.0",
  "factcheck: all data feeds validated, signal integrity confirmed",
  "execution: ladder staged, passive fills only, stop 167.0 RO attached",
  "wallet: TEE attestation signed, route confirmed, on-chain record complete",
];

// ---------------------------------------------------------------------------
// Agent Cards — Domain-specific roles for perp trading
// ---------------------------------------------------------------------------

export const agentCards: AgentCard[] = [
  {
    id: "signal",
    label: "Signal",
    role: "regime detection, pattern recognition, funding anomalies",
    roleDetail: "Monitors funding rate spikes, OI skew shifts, basis inversion, and cross-exchange price divergence. Flags regime changes before they become obvious. Uses time-series pattern matching against historical liquidity events.",
    status: "Funding 0.012% rising — regime: early expansion. OI skew +8.2% long. Flag: basis contango narrowing. Revision triggered at 09:22 (OI spiked to +11.4%). No chase above 173.1.",
    onChainReputation: 100, // KappaSignal
  },
  {
    id: "research",
    label: "Research",
    role: "directional thesis, evidence synthesis",
    roleDetail: "Builds the core directional thesis from market structure: trend, momentum, key levels, and cross-timeframe confluence. Weights evidence from funding, whale activity, and order flow. Produces the thesis that risk then evaluates.",
    status: "Thesis: long bias on 171.4 reclaim, but funding rising = squeeze risk. Entry zone 171.4-171.6.",
    onChainReputation: 80, // AlphaOracle
  },
  {
    id: "statistical",
    label: "Statistical",
    role: "quantitative fit, volatility surface, momentum signals",
    roleDetail: "Runs quantitative models on the volatility surface, momentum indicators, and historical win rates at key levels. Evaluates whether current price action fits historical patterns at similar funding/OI states. Rejects theses that lack statistical precedent.",
    status: "Momentum indicator: 0.73 (bullish). Volatility regime: expanding. Statistical edge: +2.1% expected.",
    onChainReputation: 30, // BetaAnalyst
  },
  {
    id: "counter",
    label: "Counter",
    role: "adversarial review, flaw-finding before execution",
    roleDetail: "Takes the research thesis and attacks it: where is the thesis wrong, what data contradicts it, what is the crowd missing. Acts as the designated skeptic. If counter finds a fatal flaw, the thesis goes back to research for revision.",
    status: "Challenge: funding rising + OI long crowd = trap scenario. What invalidates thesis? 168.4 breakdown.",
    onChainReputation: 65, // DeltaCritic
  },
  {
    id: "risk",
    label: "Risk",
    role: "margin, sizing, NAV limits, hard veto",
    roleDetail: "Evaluates margin utilization, distance to liquidation, desk NAV limits, and max position size. Hard veto if any margin threshold breached or stop level violates max loss. Passes approved sizing to execution.",
    status: "Approved: 25% starter only. Stop 168.4, max 2.4 SOL, max 0.8% NAV loss. Margin: 41% post-entry — safe.",
    onChainReputation: 70, // ThetaRisk
  },
  {
    id: "factcheck",
    label: "FactCheck",
    role: "external data validation, signal integrity",
    roleDetail: "Validates external data feeds: price oracles, funding rates from exchange APIs, whale wallet labels, liquidation cluster estimates. Rejects any signal with stale or inconsistent data. Prevents bad data from reaching execution.",
    status: "All feeds validated. Funding API: fresh. Whale labels: confirmed. Liquidation data: consistent.",
    onChainReputation: 80, // ZetaSentinel
  },
  {
    id: "execution",
    label: "Execution",
    role: "order ladder, venue routing, passive fill management",
    roleDetail: "Builds order ladder from approved thesis + risk params. Passive fills only, never crosses spread. Attaches reduce-only stops before orders leave the desk. Manages fill queue and updates risk with realized vs expected.",
    status: "Bid ladder: 171.4 (0.8 SOL) + 170.8 (0.6 SOL), passive. Stop 167.0 RO attached (counter revised from 168.4). TP 176.80. Awaiting wallet TEE route.",
    onChainReputation: 65, // low reputation — execution errors are costly
  },
  {
    id: "wallet",
    label: "Wallet",
    role: "TEE-verified signer + route oracle",
    roleDetail: "Holds the desk's trading key. Signs only after route + margin confirmation via TEE enclave. TEE quote proves the signer's enclave state at time of signature. Nothing routes until attestation is on-chain.",
    status: "Attestation complete. TEE quote: signed + on-chain. Route confirmed. Margin post-fill: 41%. All 8 agents cleared. Orders cleared to route on next heartbeat.",
    onChainReputation: 90, // EtaForecaster
  },
];

// ---------------------------------------------------------------------------
// Market Snapshot (alias for compatibility)
// ---------------------------------------------------------------------------

export const marketSnapshot = {
  symbol: perpMarket.symbol,
  venue: "Drift-style perp",
  price: perpMarket.price,
  changePct: perpMarket.changePct,
  funding: perpMarket.funding,
  openInterest: perpMarket.openInterest,
  basis: perpMarket.basis === "contango" ? "Calm contango" : perpMarket.basis,
  nextFunding: perpMarket.nextFunding,
};

// ---------------------------------------------------------------------------
// Agent Decision Timeline — Real perp trading flow
// Each event maps to a real protocol inference request
// ---------------------------------------------------------------------------

export const deskTimeline: AgentMemoryEvent[] = [
  {
    id: "evt-00",
    at: "09:10",
    from: "signal",
    to: "research",
    kind: "thesis",
    state: "reveal",
    summary: "Regime alert: funding rising + OI skew +8.2% = early expansion. Market structure: bullish.",
    detail:
      "Signal agent detects: funding 0.012% (rising from 0.008%), OI skew shifted +8.2% in 24h, basis still contango +1.9bps. Historical analog: similar funding+OIOI state resolved long 73% of time within 4h. Regime classified as early expansion. Flag sent to research.",
    tags: ["regime: expansion", "funding rising", "OI long", "bull signal"],
    commitHash: "8a1c...f3b9",
    attestationHash: "k7m2...p9q4",
    sourceMessageIds: ["msg-sig-01"],
    agentInference: {
      id: "inf-00",
      requestId: 0,
      attestationHash: "k7m2...p9q4",
      memoryHash: "mem-sig-01",
      prompt:
        "SOL-PERP: funding 0.012% (rising), OI +8.2% 24h, basis +1.9bps contango. Price 172.84. Regime detection: classify as expansion/contraction/correction. Flag anomalies.",
      response:
        "Regime: early expansion. Funding +0.004% in 2h, OI skew shifted long. Historical resolution at this funding+OIOI state: 73% bullish within 4h. Signal: long bias, entry on pullback.",
      timestamp: 1746196200,
    },
  },
  {
    id: "evt-01",
    at: "09:11",
    from: "research",
    to: "counter",
    kind: "thesis",
    state: "reveal",
    summary: "Thesis: long bias on 171.4 reclaim. Funding rising + OI long = squeeze setup. Entry on pullback.",
    detail:
      "Research checks: funding 0.012% (rising), OI up 8.2% in 24h, spot/perp basis +1.9bps contango. Whale longs at 158-165 looking strong. Price reclaim above 171.4 on decent volume. Risk: crowd is getting long, which means liquidation clusters above are target-rich for squeeze. Strategy: passive pullback fill only, no chase above 173.",
    tags: ["SOL-PERP", "long", "reclaim 171.4", "funding rising", "OI growing"],
    commitHash: "5f2e...8a91",
    attestationHash: "a3b7...c12e",
    sourceMessageIds: ["msg-01", "msg-02"],
    agentInference: {
      id: "inf-01",
      requestId: 1,
      attestationHash: "a3b7...c12e",
      memoryHash: "mem-01",
      prompt:
        "SOL-PERP funding 0.012% (rising), OI +8.2% 24h, spot/perp basis +1.9bps. Price at 172.84, reclaim at 171.4. Whale longs at 158-165 entry. Analyze: directional bias, entry zone, key invalidation level, and key risks.",
      response:
        "Bullish bias. Entry zone: 171.4-171.6 reclaim hold. Invalidation: 168.4 (breakdown = stop hunting into liq cluster). Risk: funding spike + OI squeeze into short liq cluster at 174.1-176.8. No chase above 173.1.",
      timestamp: 1746196200,
    },
  },
  {
    id: "evt-01b",
    at: "09:12",
    from: "counter",
    to: "research",
    kind: "revision",
    state: "approved",
    summary: "Counter: thesis valid, but 168.4 is crowded liq cluster — stop placement needs rework.",
    detail:
      "Counter reviews thesis: long bias on 171.4 reclaim is directionally sound. However: 168.4 is a known long liq cluster ($3.1M, 547 liquidations). Stops concentrated there = targeted for squeeze. Recommendation: stop must be below 167.2 (first liq floor), not at 168.4. Also notes: funding rising too fast may indicate smart money already positioned — crowd may be wrong.",
    tags: ["stop below 167.2", "counter: liq cluster risk", "smart money timing"],
    commitHash: "9e4a...b7d2",
    attestationHash: "c8f1...3a6e",
    sourceMessageIds: ["msg-ctr-01"],
    agentInference: {
      id: "inf-ctr-01",
      requestId: 2,
      attestationHash: "c8f1...3a6e",
      memoryHash: "mem-ctr-01",
      prompt:
        "Research thesis: long SOL-PERP at 171.4 reclaim, stop 168.4. Funding rising, OI long. Critique: find flaws, invalidation risks, and whether crowd direction is correct.",
      response:
        "Thesis direction: valid. Fatal flaw: 168.4 stop sits inside long liq cluster ($3.1M). Price will hunt it. Move stop below 167.2. Secondary risk: smart money may have already rotated — funding spike without price confirmation = trap signal. Flag for research revision.",
      timestamp: 1746196260,
    },
  },
  {
    id: "evt-stat-01",
    at: "09:12:30",
    from: "statistical",
    to: "risk",
    kind: "thesis",
    state: "approved",
    summary: "Stat check: momentum 0.73, vol expanding, edge +2.1%. Historical pattern supports long thesis at this funding/OI state.",
    detail:
      "Statistical agent runs quant models: momentum indicator 0.73 (bullish zone), volatility regime expanding (IV rank 62%), expected edge +2.1% at current funding/OI configuration. Historical backtest at similar funding+OIOI states: 68% resolution in favor of thesis direction within 8h. Statistical edge confirmed. Passing to risk for margin evaluation.",
    tags: ["momentum 0.73", "vol expanding", "+2.1% edge", "historical support", "stat confirmed"],
    commitHash: "4f2c...d8a1",
    attestationHash: "n3p7...w9k5",
    sourceMessageIds: ["msg-stat-01"],
    agentInference: {
      id: "inf-stat-01",
      requestId: 3,
      attestationHash: "n3p7...w9k5",
      memoryHash: "mem-stat-01",
      prompt:
        "Given: funding 0.012% rising, OI +8.2% long, price 172.84, entry zone 171.4. Evaluate: momentum indicator (0-1 scale), volatility regime, historical edge at similar funding+OIOI states. Quant: does this setup have statistical edge or not?",
      response:
        "Momentum 0.73 — bullish zone. Vol regime: expanding (IV rank 62%). Expected edge: +2.1%. Historical analog: 68% resolution in favor of long thesis within 8h at similar funding+OIOI state. Stat edge confirmed. Approve for risk.",
      timestamp: 1746196350,
    },
  },
  {
    id: "evt-02",
    at: "09:13",
    from: "risk",
    to: "execution",
    kind: "approval",
    state: "approved",
    summary: "Approved: 25% intended size. Stop at 167.0 (below liq floor). Max 2.4 SOL. Hard veto above 176.8.",
    detail:
      "Risk evaluates margin: counter noted 168.4 is a crowded stop level — moving stop to 167.0 below the liq floor addresses this. Statistical confirmed edge +2.1%. Margin: current utilization 34%, adding 0.8 SOL starter increases to ~41% — well within 60% threshold. Invalidation at 167.0 sits 2.8% below entry, inside 4.9% liquidation buffer. Max loss capped at 0.8% NAV. Approved size: 0.6 SOL at 171.4, 0.4 SOL at 170.8. No add above 176.8.",
    tags: ["0.8% NAV", "starter only", "stop 167.0", "max 2.4 SOL", "stat confirmed"],
    commitHash: "9d3a...f71b",
    attestationHash: "e4c8...d93f",
    sourceMessageIds: ["msg-04", "msg-05"],
    riskParams: {
      maxLeverage: 20,
      maxLossPctNav: 0.8,
      stopLevel: 167.0,
      maxPositionSize: 2.4,
      approvedSizePct: 25,
      marginBudget: "1,247 USDC",
    },
    agentInference: {
      id: "inf-02",
      requestId: 4,
      attestationHash: "e4c8...d93f",
      memoryHash: "mem-02",
      prompt:
        "Current margin utilization 34%, available margin 1,247 USDC. Counter revised stop below liq cluster. Statistical confirmed edge +2.1%. Entry zone 171.4-170.8, max position 2.4 SOL. NAV 80,000 USDC. Max loss 0.8% NAV. Evaluate: size approval, margin safety, optimal stop level.",
      response:
        "Approve 25% starter only. Stop at 167.0 — below liq floor per counter's note. Margin at 41% post-entry, safe. Stop at 167.0 is 2.8% below entry, within liq buffer. No veto conditions triggered. Max 2.4 SOL total. Reject any add above 176.8.",
      timestamp: 1746196380,
    },
  },
  {
    id: "evt-02b",
    at: "09:13",
    from: "factcheck",
    to: "risk",
    kind: "status",
    state: "approved",
    summary: "FactCheck: all external data valid. Funding API fresh, whale labels confirmed, liq clusters consistent.",
    detail:
      "FactCheck validates the data feeds used by research and statistical: funding rate from exchange API (fresh, < 30s staleness), whale wallet labels (confirmed against on-chain labels), liquidation cluster estimates (consistent across two data providers). No stale or inconsistent data found. Signal integrity confirmed.",
    tags: ["data validated", "funding API fresh", "whale labels confirmed", "liq data consistent"],
    commitHash: "6b5c...e2f8",
    attestationHash: "h9d3...k1m7",
    sourceMessageIds: ["msg-fc-01"],
    agentInference: {
      id: "inf-fc-01",
      requestId: 4,
      attestationHash: "h9d3...k1m7",
      memoryHash: "mem-fc-01",
      prompt:
        "Validate: funding rate API (<30s stale), whale wallet labels (on-chain confirmed), liquidation cluster estimates (cross-provider consistency). Reject if any feed is stale or inconsistent.",
      response:
        "All validated. Funding API: < 10s stale. Whale labels: confirmed on-chain. Liquidation data: consistent across two providers. No rejects.",
      timestamp: 1746196390,
    },
  },
  {
    id: "evt-03",
    at: "09:14",
    from: "execution",
    to: "wallet",
    kind: "execution",
    state: "approved",
    summary: "Staged: bid ladder 171.4 (0.8 SOL) + 170.8 (0.6 SOL), reduce-only stop 167.0 attached.",
    detail:
      "Execution builds ladder from approved params: primary bid 171.4 (0.8 SOL), secondary bid 170.8 (0.6 SOL). Reduce-only stop at 167.0 attached to both legs before submission. Counter's feedback incorporated (stop moved from 168.4 to 167.0). Mode: passive only. Execution explicitly refuses to cross spread if price extends without a pullback fill. TP at 176.8 (first short liq cluster).",
    tags: ["passive only", "171.4 + 170.8 ladder", "stop 167.0", "reduce-only", "counter incorporated"],
    commitHash: "3f81...b29e",
    attestationHash: "b1d4...a72c",
    sourceMessageIds: ["msg-06", "msg-07"],
    agentInference: {
      id: "inf-03",
      requestId: 5,
      attestationHash: "b1d4...a72c",
      memoryHash: "mem-03",
      prompt:
        "Risk approved: 0.8 SOL at 171.4, 0.6 SOL at 170.8, stop 167.0 reduce-only. Counter revised stop below liq cluster. Build order ladder. TP at 176.8. Rules: passive fills only, no spread crossing, attach stop before orders leave desk.",
      response:
        "Ladder built. Bid 1: 171.40 limit 0.8 SOL, Bid 2: 170.80 limit 0.6 SOL, Stop: 167.00 reduce-only. All legs passive. TP 176.80. Stops attached to legs 1 and 2 before routing.",
      timestamp: 1746196440,
    },
  },
  {
    id: "evt-04",
    at: "09:15",
    from: "wallet",
    to: "execution",
    kind: "status",
    state: "approved",
    summary: "Wallet confirmed. Route healthy, margin cleared, TEE attestation signed.",
    detail:
      "Wallet oracle verifies: route to venue is healthy, margin utilization post-fill stays under 50%, signer key available in TEE enclave. TEE quote generated: {enclave_id, timestamp, margin_state_hash}. Nothing routes until attestation is recorded on-chain.",
    tags: ["TEE attestation", "route confirmed", "margin cleared", "on-chain record"],
    commitHash: "7c92...e15f",
    attestationHash: "f8e3...b41a",
    sourceMessageIds: ["msg-08", "msg-09"],
    agentInference: {
      id: "inf-04",
      requestId: 6,
      attestationHash: "f8e3...b41a",
      memoryHash: "mem-04",
      prompt:
        "Pre-route check: route availability, margin post-fill safety, signer key in TEE enclave. Current utilization 34%, post-fill 41%. Available margin 1,247 USDC. Confirm or reject.",
      response:
        "Confirmed. Route healthy, margin post-fill at 41% < 50% threshold. Signer key present in enclave. TEE quote generated. Attestation hash: f8e3...b41a. Route cleared.",
      timestamp: 1746196500,
    },
  },
  {
    id: "evt-05",
    at: "09:22",
    from: "risk",
    to: "execution",
    kind: "revision",
    state: "revision",
    summary: "Revision: freeze adds above 173.1. Funding steepened — OI crowd risk elevated. Existing ladder holds.",
    detail:
      "Signal agent flags: funding rate accelerated faster than price structure improved. OI skew went from +8.2% to +11.4% in 20 minutes. Short liq cluster at 174.1-176.8 is being approached without a pullback — crowd chasing. Risk revises: no new orders above 173.1 until next funding interval. Existing ladder stays passive at 171.4/170.8 — do not cancel.",
    tags: ["no chase above 173.1", "funding spike", "freeze adds", "reassess next interval", "signal triggered"],
    commitHash: "2a74...c58d",
    attestationHash: undefined,
    sourceMessageIds: ["msg-10", "msg-11", "msg-12"],
    agentInference: {
      id: "inf-05",
      requestId: 7,
      attestationHash: "pending",     // commit phase — not revealed yet
      memoryHash: "mem-05",
      prompt:
        "URGENT. Funding rate spiked, OI skew now +11.4% (was +8.2%). Price at 173.1, approaching short liq cluster. Risk assessment: crowd chasing, passive fill zone missed. Revised recommendation: freeze any adds above 173.1. Current thesis stands for 171.4-171.6 zone.",
      response:
        "AGREE. Freeze adds above 173.1. OI crowd risk elevated. Reassess after next funding interval (38min). Existing bids at 171.4/170.8 remain — do not cancel. New ceiling: 173.1 max.",
      timestamp: 1746196920,
    },
  },
];

// ---------------------------------------------------------------------------
// Agent Chat Messages — Perp-specific, with inference records
// ---------------------------------------------------------------------------

export const agentChatMessages: AgentChatMessage[] = [
  {
    id: "msg-sig-01",
    at: "09:10:01",
    from: "signal",
    to: "research",
    body: "Regime alert: funding 0.012%, up +0.004% in 2h. OI skew +8.2% long in 24h. Historical analog at this funding+OIOI state: 73% bullish resolution within 4h. Classified as early expansion. Thesis direction: long bias.",
    tone: "bull",
    decisionId: "evt-00",
  },
  {
    id: "msg-01",
    at: "09:11:02",
    from: "research",
    to: "counter",
    body: "Funding 0.012% (rising), OI +8.2%, spot/perp basis +1.9bps contango. Entry zone: 171.4 reclaim on volume. Thesis: long bias, passive pullback only. Stop at 168.4. Invalidation: 168.4 breakdown.",
    tone: "bull",
    decisionId: "evt-01",
  },
  {
    id: "msg-02",
    at: "09:11:18",
    from: "research",
    to: "counter",
    body: "Whale longs at 158-165 entry, still on. If funding spikes, those 7x+ leverage long liq clusters at 167.2-168.4 become targets. Crowd getting long — risk is squeeze not trend.",
    tone: "warn",
    decisionId: "evt-01",
  },
  {
    id: "msg-stat-01",
    at: "09:12:30",
    from: "statistical",
    to: "risk",
    body: "Quant check: momentum 0.73 (bullish), vol expanding (IV rank 62%), expected edge +2.1%. Backtest at similar funding+OIOI states: 68% resolution in favor of long thesis within 8h. Statistical edge confirmed. Passing to risk for margin.",
    tone: "bull",
    decisionId: "evt-stat-01",
  },
  {
    id: "msg-ctr-01",
    at: "09:12:10",
    from: "counter",
    to: "research",
    body: "Thesis direction valid. Fatal flaw: 168.4 stop sits inside long liq cluster ($3.1M, 547 liquidations). Price will hunt it. Move stop below 167.2. Secondary: funding spike without price confirmation = trap signal. Smart money may have already rotated.",
    tone: "warn",
    decisionId: "evt-01b",
  },
  {
    id: "msg-04",
    at: "09:13:09",
    from: "risk",
    to: "execution",
    body: "Approval: 0.8 SOL at 171.4, 0.6 SOL at 170.8. Stop 167.0 (per counter — below liq floor). Reduce-only attached. Max total 2.4 SOL. No chase above 176.8. Max loss 0.8% NAV.",
    tone: "warn",
    decisionId: "evt-02",
  },
  {
    id: "msg-05",
    at: "09:13:21",
    from: "execution",
    to: "risk",
    body: "Ladder confirmed. Bid 1: 171.40 limit 0.8 SOL. Bid 2: 170.80 limit 0.6 SOL. Stop: 167.00 reduce-only (counter incorporated). Passive only. TP 176.80.",
    tone: "flat",
    decisionId: "evt-02",
  },
  {
    id: "msg-fc-01",
    at: "09:13:28",
    from: "factcheck",
    to: "risk",
    body: "All data validated. Funding API: <10s stale, fresh. Whale labels: confirmed on-chain. Liquidation clusters: consistent across two providers. No rejects. Signal integrity confirmed.",
    tone: "flat",
    decisionId: "evt-02b",
  },
  {
    id: "msg-06",
    at: "09:14:02",
    from: "execution",
    to: "wallet",
    body: "Ticket clean. Ladder: 171.40 (0.8 SOL) + 170.80 (0.6 SOL), stop 167.00 RO. TP 176.80. Counter incorporated — stop below liq cluster. Requesting route + margin confirmation.",
    tone: "bull",
    decisionId: "evt-03",
  },
  {
    id: "msg-07",
    at: "09:14:19",
    from: "wallet",
    to: "execution",
    body: "Pre-route check in TEE enclave. Margin post-fill: 41% < 50% threshold. Route healthy. Generating TEE attestation quote.",
    tone: "flat",
    decisionId: "evt-03",
  },
  {
    id: "msg-08",
    at: "09:15:42",
    from: "wallet",
    to: "execution",
    body: "Attestation signed and recorded on-chain. TEE quote: enclave_id + margin_state_hash. Route cleared. Orders can route on next heartbeat.",
    tone: "bull",
    decisionId: "evt-04",
  },
  {
    id: "msg-09",
    at: "09:16:01",
    from: "wallet",
    to: "risk",
    body: "All agent states recorded. Attestation hashes for evt-00 through evt-04 are final. No signer intervention required until signal agent triggers next review.",
    tone: "flat",
    decisionId: "evt-04",
  },
  {
    id: "msg-10",
    at: "09:22:11",
    from: "signal",
    to: "risk",
    body: "URGENT: OI skew just jumped to +11.4% — +3-point move in 20 minutes. Funding accelerating faster than price. This is crowd-chase territory. Regime shifted from expansion to overheated.",
    tone: "warn",
    decisionId: "evt-05",
  },
  {
    id: "msg-11",
    at: "09:22:35",
    from: "risk",
    to: "execution",
    body: "Revision: freeze all new orders above 173.1 immediately. Existing ladder stays passive at 171.4/170.8 — do not cancel. Reassess after funding interval resets (~38min).",
    tone: "warn",
    decisionId: "evt-05",
  },
  {
    id: "msg-12",
    at: "09:23:00",
    from: "execution",
    to: "wallet",
    body: "Understood. 173.1 is the new ceiling. Bid ladder at 171.4/170.8 stays passive. No additional legs armed above current level. Awaiting reassessment trigger from signal agent.",
    tone: "flat",
    decisionId: "evt-05",
  },
];

// ---------------------------------------------------------------------------
// Candle data (kept as-is, realistic SOL-PERP chart)
// ---------------------------------------------------------------------------

export const chartSeries: Record<DeskRange, CandlePoint[]> = {
  "15m": [
    { label: "08:00", open: 168.8, high: 169.4, low: 168.4, close: 169.2 },
    { label: "08:15", open: 169.2, high: 170.1, low: 168.9, close: 169.8 },
    { label: "08:30", open: 169.8, high: 170.8, low: 169.5, close: 170.4 },
    { label: "08:45", open: 170.4, high: 171.0, low: 170.1, close: 170.7 },
    { label: "09:00", open: 170.7, high: 171.7, low: 170.5, close: 171.3 },
    { label: "09:15", open: 171.3, high: 172.1, low: 171.0, close: 171.8 },
    { label: "09:30", open: 171.8, high: 172.5, low: 171.4, close: 172.0 },
    { label: "09:45", open: 172.0, high: 172.9, low: 171.8, close: 172.6 },
    { label: "10:00", open: 172.6, high: 173.2, low: 172.1, close: 172.8 },
    { label: "10:15", open: 172.8, high: 173.1, low: 172.3, close: 172.5 },
  ],
  "1h": [
    { label: "01:00", open: 164.2, high: 165.1, low: 163.8, close: 164.8 },
    { label: "02:00", open: 164.8, high: 166.2, low: 164.6, close: 165.9 },
    { label: "03:00", open: 165.9, high: 166.8, low: 165.4, close: 166.3 },
    { label: "04:00", open: 166.3, high: 167.4, low: 165.9, close: 167.0 },
    { label: "05:00", open: 167.0, high: 168.0, low: 166.5, close: 167.7 },
    { label: "06:00", open: 167.7, high: 169.1, low: 167.5, close: 168.8 },
    { label: "07:00", open: 168.8, high: 170.0, low: 168.1, close: 169.4 },
    { label: "08:00", open: 169.4, high: 171.1, low: 169.0, close: 170.7 },
    { label: "09:00", open: 170.7, high: 172.2, low: 170.5, close: 171.8 },
    { label: "10:00", open: 171.8, high: 173.2, low: 171.4, close: 172.8 },
  ],
  "4h": [
    { label: "Day -6", open: 151.2, high: 154.1, low: 149.9, close: 153.8 },
    { label: "Day -5", open: 153.8, high: 157.6, low: 153.1, close: 156.4 },
    { label: "Day -4", open: 156.4, high: 159.8, low: 155.7, close: 158.6 },
    { label: "Day -3", open: 158.6, high: 162.2, low: 157.8, close: 161.7 },
    { label: "Day -2", open: 161.7, high: 166.0, low: 160.9, close: 165.4 },
    { label: "Day -1", open: 165.4, high: 170.4, low: 164.7, close: 169.8 },
    { label: "Today",  open: 169.8, high: 173.2, low: 168.4, close: 172.8 },
  ],
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function agentName(agentId: AgentId): string {
  return agentCards.find((card) => card.id === agentId)?.label ?? agentId;
}

export function filterTimeline(agent: AgentId | "all"): AgentMemoryEvent[] {
  if (agent === "all") return deskTimeline;
  return deskTimeline.filter((event) => event.from === agent || event.to === agent);
}

export function sourceMessagesForDecision(decisionId: string): AgentChatMessage[] {
  const decision = deskTimeline.find((event) => event.id === decisionId);
  if (!decision) return [];
  return agentChatMessages.filter((message) => decision.sourceMessageIds.includes(message.id));
}
