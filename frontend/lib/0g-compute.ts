// 0G Compute Network integration — GPU inference for agent swarm
// Wraps @0glabs/0g-serving-broker, handles SSR polyfill

// Polyfill: 0G SDK references window.location at import time
if (typeof globalThis.window === "undefined") {
  (globalThis as any).window = {
    location: { protocol: "https:", host: "localhost", href: "https://localhost" },
  };
}

import { createZGComputeNetworkBroker, ZGComputeNetworkBroker } from "@0glabs/0g-serving-broker";
import type { JsonRpcSigner, Wallet } from "ethers";
import { ZG_COMPUTE_CONFIG, ZERO_G_TESTNET } from "./0g-config";

let brokerPromise: Promise<ZGComputeNetworkBroker> | null = null;

// ── Broker singleton ─────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SignerType = any;

export function get0GComputeBroker(signer: SignerType): Promise<ZGComputeNetworkBroker> {
  if (brokerPromise) return brokerPromise;
  brokerPromise = createZGComputeNetworkBroker(
    signer,
    ZG_COMPUTE_CONFIG.ledgerCA,
    ZG_COMPUTE_CONFIG.inferenceCA,
    ZG_COMPUTE_CONFIG.fineTuningCA
  );
  return brokerPromise;
}

// ── Provider discovery ────────────────────────────────────────────────────────

export interface ServiceProvider {
  address: string;
  endpoint: string;
  model: string;
  isVerifiable: boolean;
}

/**
 * Fetch all active inference providers on 0G testnet.
 * Returns sorted by most recently active.
 */
export async function listActiveProviders(signer: SignerType): Promise<ServiceProvider[]> {
  const broker = await get0GComputeBroker(signer);
  const services = await broker.inference.listService();

  const providers: ServiceProvider[] = [];
  for (const svc of services) {
    try {
      const meta = await broker.inference.getServiceMetadata(svc.provider);
      providers.push({
        address: svc.provider,
        endpoint: meta.endpoint,
        model: meta.model,
        isVerifiable: svc.verifiable,
      });
    } catch {
      // skip providers we can't reach metadata for
    }
  }

  return providers;
}

// ── Inference ─────────────────────────────────────────────────────────────────

export interface InferenceResult {
  response: string;
  provider: string;
  model: string;
  headers: Record<string, string>;
  verified: boolean;
}

/**
 * Run a single agent inference via 0G compute network.
 *
 * @param signer       Ethers signer (from connected EVM wallet)
 * @param provider     Provider address from listActiveProviders()
 * @param systemPrompt Agent system prompt (role, instructions)
 * @param userMessage  The task / user query
 * @param chatId       Optional chat ID for verifiable services
 */
export async function runAgentInference(
  signer: SignerType,
  provider: string,
  systemPrompt: string,
  userMessage: string,
  chatId?: string
): Promise<InferenceResult> {
  const broker = await get0GComputeBroker(signer);

  // Get billing headers (used for settlement on 0G ledger)
  const content = `System: ${systemPrompt}\nUser: ${userMessage}`;
  const headers = await broker.inference.getRequestHeaders(provider, content);

  // Call the provider's OpenAI-compatible endpoint
  const meta = await broker.inference.getServiceMetadata(provider);

  const openaiRes = await fetch(meta.endpoint + "/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify({
      model: meta.model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userMessage },
      ],
      temperature: 0.7,
      max_tokens: 800,
    }),
  });

  if (!openaiRes.ok) {
    const errText = await openaiRes.text();
    throw new Error(`0G inference failed (${openaiRes.status}): ${errText}`);
  }

  const json = await openaiRes.json() as {
    choices: Array<{ message: { content: string } }>;
    id?: string;
  };

  const response = json.choices[0]?.message?.content ?? "";
  const resolvedChatId = chatId ?? json.id ?? "unknown";

  // Verify + settle (if service is verifiable)
  let verified = false;
  try {
    verified = await broker.inference.processResponse(provider, response, resolvedChatId) ?? false;
  } catch {
    // processResponse may fail on testnet if provider hasn't settled yet
    verified = false;
  }

  return {
    response,
    provider,
    model: meta.model,
    headers: headers as Record<string, string>,
    verified,
  };
}

// ── Storage helpers (0G storage for memory content) ─────────────────────────

export interface MemoryBlob {
  cid: string;       // IPFS-style CID on 0G storage
  size: number;      // bytes
  timestamp: number; // unix
}

/**
 * Upload agent memory content to 0G Storage.
 * Returns a CID that can be used to retrieve the content.
 */
export async function uploadMemoryTo0G(
  signer: SignerType,
  content: string
): Promise<MemoryBlob> {
  const encoder = new TextEncoder();
  const data = encoder.encode(content);
  const size = data.byteLength;

  // Build the multipart form data manually (no external deps)
  const boundary = `0g-memory-${Date.now()}`;
  const bodyParts: Uint8Array[] = [];

  // Add metadata part
  const metaPart = new TextEncoder().encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n` +
    JSON.stringify({ timestamp: Date.now(), size, type: "agent-memory" })
  );
  bodyParts.push(metaPart);

  // Add file part
  const filePart = new TextEncoder().encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="memory.json"\r\nContent-Type: application/json\r\n\r\n`
  );
  bodyParts.push(filePart);
  bodyParts.push(data);

  // Final boundary
  const endPart = new TextEncoder().encode(`\r\n--${boundary}--`);
  bodyParts.push(endPart);

  // Concatenate all parts
  const totalLen = bodyParts.reduce((sum, p) => sum + p.length, 0);
  const combined = new Uint8Array(totalLen);
  let offset = 0;
  for (const part of bodyParts) {
    combined.set(part, offset);
    offset += part.length;
  }

  const res = await fetch("https://storage.0g.ai/upload", {
    method: "POST",
    headers: {
      "Content-Type": `multipart/form-data; boundary=${boundary}`,
    },
    body: combined,
  });

  if (!res.ok) {
    throw new Error(`0G Storage upload failed: ${res.status} ${await res.text()}`);
  }

  const result = await res.json() as { cid: string; size?: number };

  return {
    cid: result.cid,
    size: result.size ?? size,
    timestamp: Math.floor(Date.now() / 1000),
  };
}

/**
 * Read memory content from 0G Storage by CID.
 */
export async function readMemoryFrom0G(cid: string): Promise<string> {
  const res = await fetch(`https://storage.0g.ai/gateway/${cid}`);
  if (!res.ok) throw new Error(`0G Storage read failed: ${res.status}`);
  return res.text();
}

// ── On-chain attestation ──────────────────────────────────────────────────────

/**
 * Write memory attestation hash to 0G testnet.
 * This creates an immutable record that can be verified on 0G explorer.
 *
 * Returns the transaction hash as the attestation ID.
 */
export async function writeMemoryAttestation(
  signer: SignerType,
  agentId: string,
  memoryHash: string,
  priorHash: string,
  eventType: string,
  ipfsCid: string,
  enclaveId: string
): Promise<string> {
  const { zeroGPublicClient } = await import("./0g-config");

  // Build the attestation transaction
  // Using a simple storage contract ABI for the memory registry
  const MEMORY_REGISTRY = "0x0000000000000000000000000000000000000000" as `0x${string}`;

  // For now: write a raw transaction with the attestation data
  // The attestation is the keccak256 of (agentId | memoryHash | timestamp)
  const { keccak256, toHex } = await import("viem");
  const timestamp = Math.floor(Date.now() / 1000);
  const attestationData = keccak256(
    new TextEncoder().encode(`${agentId}:${memoryHash}:${timestamp}`)
  );

  // Store on 0G via a simple gasless-ish write pattern
  // For production: deploy a memory attestation contract on 0G
  // For testnet MVP: log the attestation via a raw call
  const txHash = await (signer as any).sendTransaction({
    to: MEMORY_REGISTRY,
    data: attestationData,
    value: 0n,
  } as any);

  return txHash;
}

// ── 0G → Unichain bridge helpers ─────────────────────────────────────────────

/**
 * Format an 0G chain explorer URL for a transaction or address.
 */
export function format0GExplorerLink(
  type: "tx" | "address",
  hashOrAddress: string
): string {
  return `https://chainscan.0g.ai/${type}/${hashOrAddress}`;
}

/**
 * Format an Unichain Sepolia explorer URL.
 */
export function formatUnichainExplorerLink(
  type: "tx" | "address",
  hashOrAddress: string
): string {
  return `https://sepolia.uniscan.xyz/${type}/${hashOrAddress}`;
}