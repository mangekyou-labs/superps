import { network } from "hardhat";

const { ethers } = await network.connect({
  network: "zgTestnet",
  chainType: "l1",
});

const [deployer] = await ethers.getSigners();
console.log("Deploying with account:", deployer.address);

// Deploy MockVerifier
console.log("\nDeploying MockVerifier...");
const MockVerifier = await ethers.getContractFactory("MockVerifier");
const verifier = await MockVerifier.deploy();
await verifier.waitForDeployment();
const verifierAddr = await verifier.getAddress();
console.log("MockVerifier deployed to:", verifierAddr);

// Deploy SuperpsAgents
console.log("\nDeploying SuperpsAgents...");
const SuperpsAgents = await ethers.getContractFactory("SuperpsAgents");
const superps = await SuperpsAgents.deploy(verifierAddr);
await superps.waitForDeployment();
const superpsAddr = await superps.getAddress();
console.log("SuperpsAgents deployed to:", superpsAddr);

console.log("\n--- Copy these to frontend/lib/0g-inft-contract.ts ---");
console.log(`MOCK_VERIFIER_ADDRESS = "${verifierAddr}"`);
console.log(`SUPERPS_AGENTS_ADDRESS = "${superpsAddr}"`);
