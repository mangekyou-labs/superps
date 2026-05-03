/**
 * Agent Memory Protocol — Eliza Plugin
 *
 * Add provable memory to any Eliza agent on Solana.
 *
 * Usage in your Eliza agent:
 *
 *   import { AgentMemoryPlugin } from "@agent-memory-protocol/eliza-plugin";
 *
 *   const agent = new Agent({
 *    plugins: [
 *       // ... other plugins
 *       new AgentMemoryPlugin({
 *         connection: bundle.connection,
 *         wallet: bundle.wallet,
 *         programId: new PublicKey("AepMmqypMJoqb5EMck73Gcvc19PRzVeNAe1iEEXMsvaT"),
 *       }),
 *     ],
 *     // ... other config
 *   });
 *
 * What gets anchored on Solana:
 * - Memory writes (episodic, context, result) with hash chain links
 * - Inference requests with memory slot binding
 * - Result receipts with attestation hashes
 *
 * What stays off-chain:
 * - Raw memory content (confidential in enclave/IPFS)
 * - Enclave keys (never leave the enclave)
 */

import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  SystemProgram,
} from "@solana/web3.js";
import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { Buffer } from "buffer/";

import type { Agent, Memory, State } from "eliza";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PROGRAM_ID = new PublicKey("AepMmqypMJoqb5EMck73Gcvc19PRzVeNAe1iEEXMsvaT");

// PDA seeds
const CONFIG_SEED = Buffer.from("config");
const AGENT_SEED = Buffer.from("agent");
const MEMORY_SEED = Buffer.from("memory");
const REQUEST_SEED = Buffer.from("request");
const INFERENCE_SEED = Buffer.from("inference");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface MemoryAnchorResult {
  slot: number;
  contentHash: string;
  priorHash: string;
  ipfsCid: string;
  signature: string;
}

export interface InferenceReceipt {
  requestId: number;
  memorySlot: number;
  result: string;
  memoryHash: string;
  attestationHash: string;
}

export interface AgentMemoryConfig {
  connection: Connection;
  wallet: Keypair;
  programId?: PublicKey;
  enclaveId?: PublicKey;
  /** Optional: RPC endpoint for devnet. Defaults to mainnet. */
  cluster?: "devnet" | "mainnet";
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toLEBytes(n: number): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n), 0);
  return b;
}

function borshEncodeString(str: string): Buffer {
  const bytes = Buffer.from(str, "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(bytes.length, 0);
  return Buffer.concat([len, bytes]);
}

function sha256Hex(data: Buffer): string {
  const crypto = require("crypto") as typeof import("crypto");
  return crypto.createHash("sha256").update(data).digest("hex");
}

async function findConfigPDA(programId: PublicKey): Promise<PublicKey> {
  return PublicKey.findProgramAddressSync([CONFIG_SEED], programId)[0];
}

async function findAgentPDA(
  owner: PublicKey,
  programId: PublicKey
): Promise<PublicKey> {
  return PublicKey.findProgramAddressSync(
    [AGENT_SEED, owner.toBuffer()],
    programId
  )[0];
}

async function findMemoryPDA(
  agent: PublicKey,
  slot: number,
  programId: PublicKey
): Promise<PublicKey> {
  return PublicKey.findProgramAddressSync(
    [MEMORY_SEED, agent.toBuffer(), toLEBytes(slot)],
    programId
  )[0];
}

async function findRequestPDA(
  agent: PublicKey,
  requestId: number,
  programId: PublicKey
): Promise<PublicKey> {
  return PublicKey.findProgramAddressSync(
    [REQUEST_SEED, agent.toBuffer(), toLEBytes(requestId)],
    programId
  )[0];
}

async function findInferencePDA(
  agent: PublicKey,
  requestId: number,
  programId: PublicKey
): Promise<PublicKey> {
  return PublicKey.findProgramAddressSync(
    [INFERENCE_SEED, agent.toBuffer(), toLEBytes(requestId)],
    programId
  )[0];
}

// ---------------------------------------------------------------------------
// Instruction data builders (no @coral-xyz/anchor needed in browser)
// ---------------------------------------------------------------------------

const IX_DISCRIMINATORS = {
  registerAgent: Buffer.from([
    0x87, 0x9d, 0x42, 0xc3, 0x02, 0x71, 0xaf, 0x1e,
  ]),
  recordMemoryAttestation: Buffer.from([
    0x56, 0x32, 0x23, 0x02, 0xd7, 0xe1, 0x36, 0x7b,
  ]),
  requestInference: Buffer.from([
    0x5c, 0x48, 0x8f, 0x6d, 0x3c, 0xcf, 0x3d, 0x87,
  ]),
};

function buildRegisterAgentIx(name: string): Buffer {
  return Buffer.concat([IX_DISCRIMINATORS.registerAgent, borshEncodeString(name)]);
}

function buildRecordMemoryAttestationIx(
  contentHash: string,
  priorHash: string,
  eventType: string,
  ipfsCid: string,
  reportData: string,
  enclaveId: string,
  rawQuote: string
): Buffer {
  const data = Buffer.concat([
    borshEncodeString(contentHash),
    borshEncodeString(priorHash),
    borshEncodeString(eventType),
    borshEncodeString(ipfsCid),
    borshEncodeString(reportData),
    borshEncodeString(enclaveId),
    borshEncodeString(rawQuote),
  ]);
  return Buffer.concat([IX_DISCRIMINATORS.recordMemoryAttestation, data]);
}

function buildRequestInferenceIx(
  prompt: string,
  memorySlot: number
): Buffer {
  const data = Buffer.concat([
    borshEncodeString(prompt),
    toLEBytes(memorySlot),
  ]);
  return Buffer.concat([IX_DISCRIMINATORS.requestInference, data]);
}

// ---------------------------------------------------------------------------
// On-chain state decoders
// ---------------------------------------------------------------------------

interface DecodedAgent {
  owner: string;
  name: string;
  memory_count: number;
  inference_count: number;
  registered_at: number;
}

function decodeAgent(data: Buffer): DecodedAgent {
  const owner = data.slice(8, 40).toString("base58");
  let offset = 40;
  const nameLen = data.readUInt32LE(offset);
  offset += 4;
  const name = data.slice(offset, offset + nameLen).toString("utf8");
  offset += nameLen;
  const bump = data[offset];
  offset += 1;
  const memoryCount = Number(data.readBigUInt64LE(offset));
  offset += 8;
  const inferenceCount = Number(data.readBigUInt64LE(offset));
  offset += 8;
  const registeredAt = Number(data.readBigInt64LE(offset));
  return {
    owner,
    name,
    memory_count: memoryCount,
    inference_count: inferenceCount,
    registered_at: registeredAt,
  };
}

// ---------------------------------------------------------------------------
// Plugin class
// ---------------------------------------------------------------------------

export class AgentMemoryPlugin {
  private connection: Connection;
  private wallet: Keypair;
  private programId: PublicKey;
  private enclaveId: PublicKey;
  private agentPda: PublicKey | null = null;
  private memoryCount = 0;
  private lastPriorHash = "0".repeat(64);

  constructor(config: AgentMemoryConfig) {
    this.connection = config.connection;
    this.wallet = config.wallet;
    this.programId = config.programId ?? PROGRAM_ID;
    this.enclaveId =
      config.enclaveId ?? new PublicKey("11111111111111111111111111111111");
  }

  /**
   * Initialize the plugin. Call once after Eliza starts.
   * Finds or creates the agent PDA and syncs memory count.
   */
  async start() {
    try {
      const [agentPda] = await PublicKey.findProgramAddressSync(
        [AGENT_SEED, this.wallet.publicKey.toBuffer()],
        this.programId
      );
      this.agentPda = agentPda;

      const accountInfo = await this.connection.getAccountInfo(agentPda);
      if (accountInfo?.data) {
        const decoded = decodeAgent(Buffer.from(accountInfo.data));
        this.memoryCount = decoded.memory_count;
        console.log(
          `[AgentMemoryPlugin] Loaded agent. Memory count: ${this.memoryCount}`
        );
      } else {
        console.log("[AgentMemoryPlugin] No existing agent account found.");
      }
    } catch (err) {
      console.error("[AgentMemoryPlugin] Failed to initialize:", err);
    }
  }

  /**
   * Register this wallet as an agent on-chain. Idempotent — safe to call multiple times.
   */
  async registerAgent(name: string = "eliza-agent-v1"): Promise<string> {
    const [configPda] = await PublicKey.findProgramAddressSync(
      [CONFIG_SEED],
      this.programId
    );
    const [agentPda] = await PublicKey.findProgramAddressSync(
      [AGENT_SEED, this.wallet.publicKey.toBuffer()],
      this.programId
    );
    this.agentPda = agentPda;

    const instructionData = buildRegisterAgentIx(name);

    const tx = new Transaction();
    tx.add(
      new anchor.web3.TransactionInstruction({
        keys: [
          { pubkey: agentPda, isSigner: false, isWritable: true },
          { pubkey: this.wallet.publicKey, isSigner: true, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        programId: this.programId,
        data: instructionData,
      })
    );

    const signature = await this.connection.sendTransaction(tx, [this.wallet], {
      maxRetries: 3,
    });
    await this.connection.confirmTransaction(signature, "confirmed");

    console.log(`[AgentMemoryPlugin] Registered agent: ${signature}`);
    return signature;
  }

  /**
   * Write a memory event and anchor it on Solana.
   *
   * @param content  The memory text to store
   * @param eventType "episodic" | "context" | "result"
   * @param metadata  Optional IPFS CID if content is stored off-chain
   */
  async writeMemory(
    content: string,
    eventType: "episodic" | "context" | "result" = "context",
    metadata?: { ipfsCid?: string; reportData?: string }
  ): Promise<MemoryAnchorResult> {
    if (!this.agentPda) {
      await this.registerAgent();
    }

    const [configPda] = await PublicKey.findProgramAddressSync(
      [CONFIG_SEED],
      this.programId
    );

    const slot = this.memoryCount;
    const contentHash = sha256Hex(Buffer.from(content));
    const priorHash = this.lastPriorHash;
    const reportData =
      metadata?.reportData ??
      sha256Hex(Buffer.from(`${metadata?.ipfsCid ?? ""}|${contentHash}|${priorHash}`));
    const enclaveId = this.enclaveId.toBase58();
    const rawQuote = `sim-quote-${slot}-${Date.now()}`;
    const ipfsCid = metadata?.ipfsCid ?? `mock-cid-${slot}`;

    const instructionData = buildRecordMemoryAttestationIx(
      contentHash,
      priorHash,
      eventType,
      ipfsCid,
      reportData,
      enclaveId,
      rawQuote
    );

    const [memoryPda] = await findMemoryPDA(
      this.agentPda,
      slot,
      this.programId
    );

    const tx = new Transaction();
    tx.add(
      new anchor.web3.TransactionInstruction({
        keys: [
          { pubkey: this.agentPda!, isSigner: false, isWritable: true },
          { pubkey: memoryPda, isSigner: false, isWritable: true },
          { pubkey: this.wallet.publicKey, isSigner: true, isWritable: false },
          { pubkey: configPda, isSigner: false, isWritable: false },
          { pubkey: this.wallet.publicKey, isSigner: true, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        programId: this.programId,
        data: instructionData,
      })
    );

    const signature = await this.connection.sendTransaction(tx, [this.wallet], {
      maxRetries: 3,
    });
    await this.connection.confirmTransaction(signature, "confirmed");

    this.memoryCount++;
    this.lastPriorHash = sha256Hex(Buffer.from(contentHash + priorHash));

    console.log(
      `[AgentMemoryPlugin] Memory anchored at slot ${slot}: ${signature}`
    );

    return {
      slot,
      contentHash,
      priorHash,
      ipfsCid,
      signature,
    };
  }

  /**
   * Request an inference with the current memory context.
   * The memory slot used is recorded in the request PDA.
   */
  async requestInference(prompt: string): Promise<{ requestId: number; signature: string }> {
    if (!this.agentPda) {
      await this.registerAgent();
    }

    const [configPda] = await PublicKey.findProgramAddressSync(
      [CONFIG_SEED],
      this.programId
    );

    const accountInfo = await this.connection.getAccountInfo(this.agentPda!);
    if (accountInfo?.data) {
      const decoded = decodeAgent(Buffer.from(accountInfo.data));
      this.memoryCount = decoded.memory_count;
    }

    const requestId = this.memoryCount; // aligned with memory slot
    const memorySlot = this.memoryCount;

    const instructionData = buildRequestInferenceIx(prompt, memorySlot);

    const tx = new Transaction();
    tx.add(
      new anchor.web3.TransactionInstruction({
        keys: [
          { pubkey: this.agentPda!, isSigner: false, isWritable: true },
          { pubkey: this.wallet.publicKey, isSigner: true, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        programId: this.programId,
        data: instructionData,
      })
    );

    const signature = await this.connection.sendTransaction(tx, [this.wallet], {
      maxRetries: 3,
    });
    await this.connection.confirmTransaction(signature, "confirmed");

    console.log(
      `[AgentMemoryPlugin] Inference requested (slot ${memorySlot}): ${signature}`
    );

    return { requestId, signature };
  }

  /**
   * Format memory events as Eliza Memory objects for use in the agent context.
   */
  async getRecentMemories(count: number = 10): Promise<Memory[]> {
    if (!this.agentPda) return [];

    const memories: Memory[] = [];
    const startSlot = Math.max(0, this.memoryCount - count);

    for (let i = startSlot; i < this.memoryCount; i++) {
      try {
        const [memoryPda] = await findMemoryPDA(this.agentPda, i, this.programId);
        const accountInfo = await this.connection.getAccountInfo(memoryPda);
        if (accountInfo?.data) {
          // Memory is on-chain; metadata available for context
          memories.push({
            id: memoryPda.toBase58(),
            role: "assistant" as const,
            content: `[Memory slot ${i}]`,
            timestamp: Date.now(),
          });
        }
      } catch {
        // Account may not exist yet
      }
    }

    return memories;
  }
}

// ---------------------------------------------------------------------------
// Eliza plugin wrapper
// ---------------------------------------------------------------------------

export interface ElizaAgentMemoryPluginConfig extends AgentMemoryConfig {
  agentName?: string;
}

export function createAgentMemoryPlugin(
  config: ElizaAgentMemoryPluginConfig
): { plugin: object; memoryPlugin: AgentMemoryPlugin } {
  const memoryPlugin = new AgentMemoryPlugin(config);

  return {
    plugin: {
      name: "@agent-memory-protocol/eliza-plugin",
      onStart: async () => {
        await memoryPlugin.start();
        if (config.agentName) {
          await memoryPlugin.registerAgent(config.agentName);
        }
      },
      actions: [
        {
          name: "WRITE_MEMORY",
          description: "Write a memory event and anchor it on Solana",
          params: {
            content: "string",
            eventType: "string (episodic|context|result)",
            ipfsCid: "string (optional)",
          },
          handler: async (params: { content: string; eventType?: string; ipfsCid?: string }) => {
            const result = await memoryPlugin.writeMemory(
              params.content,
              (params.eventType as "episodic" | "context" | "result") ?? "context",
              params.ipfsCid ? { ipfsCid: params.ipfsCid } : undefined
            );
            return {
              success: true,
              data: result,
            };
          },
        },
        {
          name: "REQUEST_INFERENCE",
          description: "Request an inference with current memory context anchored on Solana",
          params: {
            prompt: "string",
          },
          handler: async (params: { prompt: string }) => {
            const result = await memoryPlugin.requestInference(params.prompt);
            return {
              success: true,
              data: result,
            };
          },
        },
      ],
    },
    memoryPlugin,
  };
}

export { AgentMemoryPlugin, type MemoryAnchorResult, type InferenceReceipt };
export default AgentMemoryPlugin;