import { network } from "hardhat";

const { ethers } = await network.connect({
  network: "zgTestnet",
  chainType: "l1",
});

const [deployer] = await ethers.getSigners();
console.log("Minting with account:", deployer.address);

const SuperpsAgents = await ethers.getContractFactory("SuperpsAgents");
const superps = SuperpsAgents.attach("0xC977ABf5F9c529C39dac9306998eC130439150c0");

// Agent definitions matching use-0g-agent.ts AGENT_PROMPTS
const agents = [
  {
    botId: "KappaSignal",
    domainTags: "regime-detection,funding-rate,open-interest",
    serviceOfferings: "market-regime-classification,liquidity-cluster-detection",
  },
  {
    botId: "AlphaOracle",
    domainTags: "thesis-building,directional-bias",
    serviceOfferings: "entry-zone-identification,risk-assessment",
  },
  {
    botId: "BetaAnalyst",
    domainTags: "quantitative-analysis,statistical-backtesting",
    serviceOfferings: "momentum-evaluation,volatility-regime-analysis",
  },
  {
    botId: "DeltaCritic",
    domainTags: "adversarial-review,liquidation-cluster-analysis",
    serviceOfferings: "crowded-stop-identification,smart-money-timing",
  },
  {
    botId: "ThetaRisk",
    domainTags: "risk-management,margin-control",
    serviceOfferings: "position-sizing-approval,margin-utilization-veto",
  },
  {
    botId: "ZetaSentinel",
    domainTags: "data-validation,oracle-verification",
    serviceOfferings: "feed-freshness-check,whale-label-validation",
  },
  {
    botId: "ExecutionAgent",
    domainTags: "order-execution,venue-routing",
    serviceOfferings: "order-ladder-construction,passive-fill-routing",
  },
  {
    botId: "EtaForecaster",
    domainTags: "tee-verification,route-health",
    serviceOfferings: "signer-attestation,margin-post-fill-safety",
  },
];

console.log("\nMinting agents...");
const deployedTokenIds: number[] = [];

for (const agent of agents) {
  console.log(`Minting ${agent.botId}...`);
  const tx = await superps.mintAgent(
    deployer.address,
    agent.botId,
    agent.domainTags,
    agent.serviceOfferings,
    [] // empty iDatas for now
  );
  const receipt = await tx.wait();
  const tokenId = await superps.totalMinted();
  console.log(`  ${agent.botId} → tokenId ${tokenId}, tx ${receipt.hash}`);
  deployedTokenIds.push(Number(tokenId));
}

console.log("\n--- Agent Token IDs ---");
agents.forEach((agent, i) => {
  console.log(`${agent.botId}: tokenId ${deployedTokenIds[i]}`);
});
