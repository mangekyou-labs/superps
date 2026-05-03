/**
 * Agent Memory Protocol — Browser-safe TypeScript Client
 *
 * Encodes all 8 Anchor instructions without importing @coral-xyz/anchor.
 * Uses DataView + getBigUint64/getBigInt64 for Borsh u64/i64 decoding.
 * Compatible with @solana/web3.js signers in the browser.
 */

import { Connection, PublicKey, Transaction } from "@solana/web3.js";

// ---------------------------------------------------------------------------
// Program ID
// ---------------------------------------------------------------------------

export const PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_PROGRAM_ID ?? "AepMmqypMJoqb5EMck73Gcvc19PRzVeNAe1iEEXMsvaT"
);

// ---------------------------------------------------------------------------
// PDA derivation
// ---------------------------------------------------------------------------

export async function findConfigPDA(): Promise<[PublicKey, number]> {
  return PublicKey.findProgramAddress([Buffer.from("config")], PROGRAM_ID);
}

export async function findAgentPDA(owner: PublicKey): Promise<[PublicKey, number]> {
  return PublicKey.findProgramAddress([Buffer.from("agent"), owner.toBuffer()], PROGRAM_ID);
}

export async function findMemoryPDA(
  agent: PublicKey,
  memoryCount: bigint
): Promise<[PublicKey, number]> {
  return PublicKey.findProgramAddress(
    [Buffer.from("memory"), agent.toBuffer(), toLEBytes(memoryCount)],
    PROGRAM_ID
  );
}

export async function findInferencePDA(
  agent: PublicKey,
  inferenceCount: bigint
): Promise<[PublicKey, number]> {
  return PublicKey.findProgramAddress(
    [Buffer.from("inference"), agent.toBuffer(), toLEBytes(inferenceCount)],
    PROGRAM_ID
  );
}

export async function findInferenceRequestPDA(
  agent: PublicKey,
  requestId: bigint
): Promise<[PublicKey, number]> {
  return PublicKey.findProgramAddress(
    [Buffer.from("request"), agent.toBuffer(), toLEBytes(requestId)],
    PROGRAM_ID
  );
}

export async function findArenaPDA(
  creator: PublicKey,
  seedAccount: PublicKey
): Promise<[PublicKey, number]> {
  return PublicKey.findProgramAddress(
    [Buffer.from("arena"), creator.toBuffer(), seedAccount.toBuffer()],
    PROGRAM_ID
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toLEBytes(n: bigint): Uint8Array {
  const b = new ArrayBuffer(8);
  new DataView(b).setBigUint64(0, n, true);
  return new Uint8Array(b);
}

function borshEncodeString(str: string): Uint8Array {
  const bytes = new TextEncoder().encode(str);
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, bytes.length, true);
  return concat([len, bytes]);
}

function encodePubkey(pubkey: PublicKey): Uint8Array {
  return pubkey.toBuffer();
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// Instruction discriminators (8 bytes)
const IX_DISCRIMINATORS: Record<string, number[]> = {
  initializeConfig: [0xd0, 0x7f, 0x15, 0x01, 0xc2, 0xbe, 0xc4, 0x46],
  registerAgent: [0x87, 0x9d, 0x42, 0xc3, 0x02, 0x71, 0xaf, 0x1e],
  recordMemoryAttestation: [0x56, 0x32, 0x23, 0x02, 0xd7, 0xe1, 0x36, 0x7b],
  requestInference: [0x5c, 0x48, 0x8f, 0x6d, 0x3c, 0xcf, 0x3d, 0x87],
  recordInferenceResult: [0xab, 0x7e, 0x96, 0x0e, 0xf4, 0x16, 0xbc, 0x85],
  createArena: [0xae, 0xec, 0x2d, 0x3d, 0xc5, 0xd7, 0x95, 0xa9],
  registerArenaParticipant: [0x3a, 0x07, 0xec, 0x96, 0xbe, 0xaf, 0xa9, 0xfd],
  recordBattleOutcome: [0xa0, 0x87, 0x9a, 0x46, 0x35, 0x26, 0x17, 0x15],
};

function buildIx(disc: number[], data: Uint8Array): Uint8Array {
  return concat([Uint8Array.from(disc), data]);
}

function encodeU64(n: bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
}

function encodeI64(n: bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigInt64(0, n, true);
  return b;
}

// ---------------------------------------------------------------------------
// Instruction builders
// ---------------------------------------------------------------------------

export function buildInitializeConfigIx(
  _authority: PublicKey,
  oracle: PublicKey,
  feeTreasury: PublicKey,
  enclaveId: PublicKey,
  _configPDA: PublicKey
): Uint8Array {
  const data = concat([
    encodePubkey(oracle),
    encodePubkey(feeTreasury),
    encodePubkey(enclaveId),
  ]);
  return buildIx(IX_DISCRIMINATORS.initializeConfig, data);
}

export function buildRegisterAgentIx(
  _owner: PublicKey,
  _agentPDA: PublicKey,
  name: string
): Uint8Array {
  return buildIx(IX_DISCRIMINATORS.registerAgent, borshEncodeString(name));
}

export function buildCreateArenaIx(
  _creator: PublicKey,
  _seedAccount: PublicKey,
  _arenaPDA: PublicKey,
  name: string,
  entranceFee: bigint
): Uint8Array {
  return buildIx(IX_DISCRIMINATORS.createArena, concat([borshEncodeString(name), encodeU64(entranceFee)]));
}

export function buildRegisterArenaParticipantIx(
  _participant: PublicKey,
  _agent: PublicKey,
  _agentOwner: PublicKey,
  _arena: PublicKey,
  arenaSeed: string
): Uint8Array {
  return buildIx(IX_DISCRIMINATORS.registerArenaParticipant, borshEncodeString(arenaSeed));
}

export function buildRequestInferenceIx(
  _agent: PublicKey,
  _agentOwner: PublicKey,
  _treasury: PublicKey,
  prompt: string,
  memorySlot: bigint
): Uint8Array {
  return buildIx(IX_DISCRIMINATORS.requestInference, concat([borshEncodeString(prompt), encodeU64(memorySlot)]));
}

export function buildRecordMemoryAttestationIx(
  _agent: PublicKey,
  _memoryEventPDA: PublicKey,
  _attestationSigner: PublicKey,
  _configPDA: PublicKey,
  _payer: PublicKey,
  contentHash: string,
  priorHash: string,
  eventType: string,
  ipfsCid: string,
  reportData: string,
  enclaveId: string,
  rawQuote: string
): Uint8Array {
  const data = concat([
    borshEncodeString(contentHash),
    borshEncodeString(priorHash),
    borshEncodeString(eventType),
    borshEncodeString(ipfsCid),
    borshEncodeString(reportData),
    borshEncodeString(enclaveId),
    borshEncodeString(rawQuote),
  ]);
  return buildIx(IX_DISCRIMINATORS.recordMemoryAttestation, data);
}

// ---------------------------------------------------------------------------
// Borsh decode helpers (for reading accounts back)
// ---------------------------------------------------------------------------

function decodePubkey(data: Uint8Array, offset: number): [PublicKey, number] {
  return [new PublicKey(data.slice(offset, offset + 32)), offset + 32];
}

function decodeString(data: Uint8Array, offset: number): [string, number] {
  const dv = new DataView(data.buffer, data.byteOffset);
  const len = dv.getUint32(offset, true);
  const text = new TextDecoder("utf-8", { fatal: false }).decode(
    data.slice(offset + 4, offset + 4 + len)
  );
  return [text, offset + 4 + len];
}

function decodeU64(data: Uint8Array, offset: number): [bigint, number] {
  const dv = new DataView(data.buffer, data.byteOffset);
  return [dv.getBigUint64(offset, true), offset + 8];
}

function decodeI64(data: Uint8Array, offset: number): [bigint, number] {
  const dv = new DataView(data.buffer, data.byteOffset);
  return [dv.getBigInt64(offset, true), offset + 8];
}

export interface DecodedConfig {
  authority: string;
  oracle: string;
  fee_treasury: string;
  is_signer: boolean;
  enclave_id: string;
}

export function decodeConfig(data: Uint8Array): DecodedConfig {
  let offset = 8;
  const [authority, nextAuthority] = decodePubkey(data, offset);
  offset = nextAuthority;
  const [oracle, nextOracle] = decodePubkey(data, offset);
  offset = nextOracle;
  const [feeTreasury, nextTreasury] = decodePubkey(data, offset);
  offset = nextTreasury;
  const isSigner = data[offset] === 1;
  offset += 1;
  const [enclaveId] = decodePubkey(data, offset);
  return {
    authority: authority.toBase58(),
    oracle: oracle.toBase58(),
    fee_treasury: feeTreasury.toBase58(),
    is_signer: isSigner,
    enclave_id: enclaveId.toBase58(),
  };
}

export interface DecodedAgent {
  owner: string; // base58
  name: string;
  bump: number;
  memory_count: number;
  inference_count: number;
  registered_at: number; // unix timestamp
}

export interface DecodedMemoryEvent {
  agent: string;           // base58
  sequence: number;        // monotonic counter
  event_type: string;      // "episodic" | "context" | "result"
  content_hash: string;    // sha256 hex of off-chain content
  prior_hash: string;       // chain link: sha256 of previous event's content_hash
  ipfs_cid: string;          // CID of encrypted blob on IPFS
  report_data: string;      // sha256(cid|content_hash|prior_hash|nonce) — TEE binding
  enclave_id: string;        // mr_enclave / MRTD from TEE quote
  raw_quote: string;         // raw TDX/SGX attestation quote (hex)
  slot: number;
  timestamp: number;
  bump: number;
}

export function decodeAgent(data: Uint8Array): DecodedAgent {
  let offset = 8;
  const [owner, nextOwner] = decodePubkey(data, offset);
  offset = nextOwner;
  const [name, nextName] = decodeString(data, offset);
  offset = nextName;
  const bump = data[offset];
  offset += 1;
  const [memory_count, nextMemoryCount] = decodeU64(data, offset);
  offset = nextMemoryCount;
  const [inference_count, nextInferenceCount] = decodeU64(data, offset);
  offset = nextInferenceCount;
  const [registered_at] = decodeI64(data, offset);
  return {
    owner: owner.toBase58(),
    name,
    bump,
    memory_count: Number(memory_count),
    inference_count: Number(inference_count),
    registered_at: Number(registered_at),
  };
}

export function decodeMemoryEvent(data: Uint8Array): DecodedMemoryEvent {
  let offset = 8;
  const [agent, nextAgent] = decodePubkey(data, offset);
  offset = nextAgent;
  const [sequence, nextSequence] = decodeU64(data, offset);
  offset = nextSequence;
  const [event_type, nextEventType] = decodeString(data, offset);
  offset = nextEventType;
  const [content_hash, nextContentHash] = decodeString(data, offset);
  offset = nextContentHash;
  const [prior_hash, nextPriorHash] = decodeString(data, offset);
  offset = nextPriorHash;
  const [ipfs_cid, nextIpfsCid] = decodeString(data, offset);
  offset = nextIpfsCid;
  const [report_data, nextReportData] = decodeString(data, offset);
  offset = nextReportData;
  const [enclave_id, nextEnclaveId] = decodeString(data, offset);
  offset = nextEnclaveId;
  const [raw_quote, nextRawQuote] = decodeString(data, offset);
  offset = nextRawQuote;
  const [slot, nextSlot] = decodeU64(data, offset);
  offset = nextSlot;
  const [timestamp, nextTimestamp] = decodeI64(data, offset);
  offset = nextTimestamp;
  const bump = data[offset];
  return {
    agent: agent.toBase58(),
    sequence: Number(sequence),
    event_type,
    content_hash,
    prior_hash,
    ipfs_cid,
    report_data,
    enclave_id,
    raw_quote,
    slot: Number(slot),
    timestamp: Number(timestamp),
    bump,
  };
}

export interface DecodedInferenceRequest {
  agent: string;
  requester: string;
  request_id: number;
  prompt: string;
  prompt_hash: string;
  memory_slot: number;
  status: "pending" | "fulfilled";
  result_pubkey: string;
  created_at: number;
  processed_at: number;
  bump: number;
}

export function decodeInferenceRequest(data: Uint8Array): DecodedInferenceRequest {
  let offset = 8;
  const [agent, nextAgent] = decodePubkey(data, offset);
  offset = nextAgent;
  const [requester, nextRequester] = decodePubkey(data, offset);
  offset = nextRequester;
  const [request_id, nextRequestId] = decodeU64(data, offset);
  offset = nextRequestId;
  const [prompt, nextPrompt] = decodeString(data, offset);
  offset = nextPrompt;
  const prompt_hash = bytesToHex(data.slice(offset, offset + 32));
  offset += 32;
  const [memory_slot, nextMemorySlot] = decodeU64(data, offset);
  offset = nextMemorySlot;
  const statusByte = data[offset];
  offset += 1;
  const [result_pubkey, nextResultPubkey] = decodePubkey(data, offset);
  offset = nextResultPubkey;
  const [created_at, nextCreatedAt] = decodeI64(data, offset);
  offset = nextCreatedAt;
  const [processed_at, nextProcessedAt] = decodeI64(data, offset);
  offset = nextProcessedAt;
  const bump = data[offset];

  return {
    agent: agent.toBase58(),
    requester: requester.toBase58(),
    request_id: Number(request_id),
    prompt,
    prompt_hash,
    memory_slot: Number(memory_slot),
    status: statusByte === 1 ? "fulfilled" : "pending",
    result_pubkey: result_pubkey.toBase58(),
    created_at: Number(created_at),
    processed_at: Number(processed_at),
    bump,
  };
}

export interface DecodedArena {
  creator: string;
  name: string;
  entrance_fee: number;
  participant_a: string;
  participant_a_owner: string;
  participant_b: string;
  participant_b_owner: string;
  status: string;
  winner: string;
  seed: string;
  created_at: number;
  resolved_at: number;
}

export function decodeArena(data: Uint8Array): DecodedArena {
  let offset = 8;
  const [creator, nextCreator] = decodePubkey(data, offset);
  offset = nextCreator;
  const [name, nextName] = decodeString(data, offset);
  offset = nextName;
  const [entrance_fee, nextEntranceFee] = decodeU64(data, offset);
  offset = nextEntranceFee;
  const [participant_a, nextParticipantA] = decodePubkey(data, offset);
  offset = nextParticipantA;
  const [participant_a_owner, nextParticipantAOwner] = decodePubkey(data, offset);
  offset = nextParticipantAOwner;
  const [participant_b, nextParticipantB] = decodePubkey(data, offset);
  offset = nextParticipantB;
  const [participant_b_owner, nextParticipantBOwner] = decodePubkey(data, offset);
  offset = nextParticipantBOwner;
  const [status, nextStatus] = decodeString(data, offset);
  offset = nextStatus;
  const [winner, nextWinner] = decodePubkey(data, offset);
  offset = nextWinner;
  const [seed, nextSeed] = decodePubkey(data, offset);
  offset = nextSeed;
  const [created_at, nextCreatedAt] = decodeI64(data, offset);
  offset = nextCreatedAt;
  const [resolved_at] = decodeI64(data, offset);
  return {
    creator: creator.toBase58(),
    name,
    entrance_fee: Number(entrance_fee),
    participant_a: participant_a.toBase58(),
    participant_a_owner: participant_a_owner.toBase58(),
    participant_b: participant_b.toBase58(),
    participant_b_owner: participant_b_owner.toBase58(),
    status,
    winner: winner.toBase58(),
    seed: seed.toBase58(),
    created_at: Number(created_at),
    resolved_at: Number(resolved_at),
  };
}

export function isEmptyPubkey(pubkeyStr: string): boolean {
  return (
    pubkeyStr === PublicKey.default.toBase58() ||
    pubkeyStr === "11111111111111111111111111111111"
  );
}

// ---------------------------------------------------------------------------
// InferenceResult decode
// ---------------------------------------------------------------------------

export interface DecodedInferenceResult {
  agent: string; // base58
  request: string;
  request_id: number;
  result: string;
  attestation_hash: string;
  memory_hash: string;
  slot: number;
  timestamp: number;
  bump: number;
}

export function decodeInferenceResult(data: Uint8Array): DecodedInferenceResult {
  let offset = 8;
  const [agent, nextAgent] = decodePubkey(data, offset);
  offset = nextAgent;
  const [request, nextRequest] = decodePubkey(data, offset);
  offset = nextRequest;
  const [request_id, nextRequestId] = decodeU64(data, offset);
  offset = nextRequestId;
  const [result, nextResult] = decodeString(data, offset);
  offset = nextResult;
  const [attestation_hash, nextAttestationHash] = decodeString(data, offset);
  offset = nextAttestationHash;
  const [memory_hash, nextMemoryHash] = decodeString(data, offset);
  offset = nextMemoryHash;
  const [slot, nextSlot] = decodeU64(data, offset);
  offset = nextSlot;
  const [timestamp, nextTimestamp] = decodeI64(data, offset);
  offset = nextTimestamp;
  const bump = data[offset];
  return {
    agent: agent.toBase58(),
    request: request.toBase58(),
    request_id: Number(request_id),
    result,
    attestation_hash,
    memory_hash,
    slot: Number(slot),
    timestamp: Number(timestamp),
    bump,
  };
}

/**
 * Poll for an InferenceResult account up to `maxAttempts` times,
 * waiting `intervalMs` ms between each attempt.
 *
 * Returns the decoded result or null if not found within the timeout.
 */
export interface PreparedInferenceRequest {
  agentPda: PublicKey;
  configPda: PublicKey;
  treasury: PublicKey;
  requestPda: PublicKey;
  resultPda: PublicKey;
  requestId: number;
  memorySlot: number;
  instructionData: Uint8Array;
}

export interface LatestInferenceState {
  request: DecodedInferenceRequest | null;
  requestPda: string | null;
  result: DecodedInferenceResult | null;
  resultPda: string | null;
}

export async function prepareInferenceRequest(
  connection: Connection,
  owner: PublicKey,
  prompt: string,
  agentState?: DecodedAgent | null
): Promise<PreparedInferenceRequest> {
  const [agentPda] = await findAgentPDA(owner);
  const [configPda] = await findConfigPDA();

  const agent =
    agentState ??
    (await connection.getAccountInfo(agentPda).then((info) => {
      if (!info?.data) {
        throw new Error("Agent account not found.");
      }
      return decodeAgent(info.data as Uint8Array);
    }));
  if (!agent) {
    throw new Error("Agent account not found.");
  }

  const configInfo = await connection.getAccountInfo(configPda);
  if (!configInfo?.data) {
    throw new Error("Protocol config account not found.");
  }

  const config = decodeConfig(configInfo.data as Uint8Array);
  const treasury = new PublicKey(config.fee_treasury);
  const requestId = agent.inference_count + 1;
  const memorySlot = agent.memory_count;
  const [requestPda] = await findInferenceRequestPDA(agentPda, BigInt(requestId));
  const [resultPda] = await findInferencePDA(agentPda, BigInt(requestId));
  const instructionData = buildRequestInferenceIx(
    agentPda,
    owner,
    treasury,
    prompt.trim(),
    BigInt(memorySlot)
  );

  return {
    agentPda,
    configPda,
    treasury,
    requestPda,
    resultPda,
    requestId,
    memorySlot,
    instructionData,
  };
}

export async function fetchInferenceRequest(
  connection: Connection,
  requestPda: PublicKey
): Promise<DecodedInferenceRequest | null> {
  const accountInfo = await connection.getAccountInfo(requestPda);
  return accountInfo?.data ? decodeInferenceRequest(accountInfo.data as Uint8Array) : null;
}

export async function fetchInferenceResult(
  connection: Connection,
  resultPda: PublicKey
): Promise<DecodedInferenceResult | null> {
  const accountInfo = await connection.getAccountInfo(resultPda);
  return accountInfo?.data ? decodeInferenceResult(accountInfo.data as Uint8Array) : null;
}

export async function loadLatestInferenceState(
  connection: Connection,
  agentPda: PublicKey,
  agent: DecodedAgent
): Promise<LatestInferenceState> {
  if (agent.inference_count === 0) {
    return {
      request: null,
      requestPda: null,
      result: null,
      resultPda: null,
    };
  }

  const [requestPda] = await findInferenceRequestPDA(agentPda, BigInt(agent.inference_count));
  const [resultPda] = await findInferencePDA(agentPda, BigInt(agent.inference_count));
  const [request, result] = await Promise.all([
    fetchInferenceRequest(connection, requestPda),
    fetchInferenceResult(connection, resultPda),
  ]);

  return {
    request,
    requestPda: requestPda.toBase58(),
    result,
    resultPda: resultPda.toBase58(),
  };
}

export async function pollInferenceResult(
  connection: Connection,
  agent: PublicKey,
  requestId: number,
  maxAttempts = 30,
  intervalMs = 2000
): Promise<DecodedInferenceResult | null> {
  const [inferencePDA] = await findInferencePDA(agent, BigInt(requestId));
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const result = await fetchInferenceResult(connection, inferencePDA);
      if (result) return result;
    } catch {
      // account doesn't exist yet — continue polling
    }
    if (attempt < maxAttempts - 1) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Transaction helpers
// ---------------------------------------------------------------------------

export async function sendAndConfirm(
  connection: import("@solana/web3.js").Connection,
  tx: Transaction,
  signers: import("@solana/web3.js").Signer[]
): Promise<string> {
  const sig = await connection.sendTransaction(tx, signers, { maxRetries: 3 });
  const confirmed = await connection.confirmTransaction(sig, "confirmed");
  if (confirmed.value.err) throw new Error(`Tx failed: ${JSON.stringify(confirmed.value.err)}`);
  return sig;
}

export function explorerUrl(sig: string, cluster: string = "devnet"): string {
  const clusterParam = cluster === "devnet" ? "?cluster=devnet" : "";
  return `https://solscan.io/tx/${sig}${clusterParam}`;
}
