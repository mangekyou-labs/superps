// lib/0g-signer.ts
// Bridge between viem wallet client (from window.ethereum) and ethers Signer interface
// Used by useAgentInference to sign 0G Compute requests

import { Signer } from "ethers";
import { BrowserProvider, JsonRpcSigner } from "ethers";

// ── Signer bridge ───────────────────────────────────────────────────────────────

/**
 * Wrap a viem browser wallet (from window.ethereum) into an ethers v6 Signer.
 * Works with MetaMask, Coinbase Wallet, or any EIP-1193 provider.
 */
export async function getEthersSignerFromEvm(): Promise<Signer | null> {
  const eth = (window as any).ethereum;
  if (!eth) return null;

  try {
    const provider = new BrowserProvider(eth);
    const accounts = await provider.send("eth_requestAccounts", []);
    if (!accounts[0]) return null;
    const signer = await provider.getSigner();
    return signer;
  } catch (err) {
    console.error("Failed to get ethers signer from EVM wallet:", err);
    return null;
  }
}

/**
 * Get ethers Signer for a specific address.
 * Useful when you already have an address from useEvmWallet and want to
 * derive a full signer for on-chain writes.
 */
export async function getEthersSignerForAddress(address: string): Promise<Signer | null> {
  const eth = (window as any).ethereum;
  if (!eth) return null;

  try {
    const provider = new BrowserProvider(eth);
    // Ensure the correct account is selected
    const accounts = await provider.send("eth_requestAccounts", []);
    if (!accounts.includes(address)) {
      // Request account switch
      await eth.request({
        method: "wallet_requestAccounts",
        params: [{ account: address }],
      });
    }
    const signer = await provider.getSigner();
    // Verify signer matches requested address
    const signerAddr = await signer.getAddress();
    if (signerAddr.toLowerCase() !== address.toLowerCase()) {
      console.warn(`Signer address mismatch: expected ${address}, got ${signerAddr}`);
    }
    return signer;
  } catch (err) {
    console.error("Failed to get signer for address:", err);
    return null;
  }
}
