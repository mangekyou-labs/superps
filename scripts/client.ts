import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  SystemProgram,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import IDL from "../agent-memory-protocol/target/idl/agent_memory_protocol.json";

// -----------------------------------------------------------------------
// Program ID — update this after deploying to devnet
// -----------------------------------------------------------------------
export const PROGRAM_ID = new PublicKey(
  "AepMmqypMJoqb5EMck73Gcvc19PRzVeNAe1iEEXMsvaT"
);

// -----------------------------------------------------------------------
// PDA Derivation Helpers
// -----------------------------------------------------------------------
export async function getAgentPDA(owner: PublicKey): Promise<PublicKey> {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("agent"), owner.toBuffer()],
    PROGRAM_ID
  )[0];
}

export async function getMemoryPDA(
  agent: PublicKey,
  memoryCount: number
): Promise<PublicKey> {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("memory"), agent.toBuffer(), Buffer.from(memoryCount.toString())],
    PROGRAM_ID
  )[0];
}

export async function getInferencePDA(
  agent: PublicKey,
  inferenceCount: number
): Promise<PublicKey> {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("inference"), agent.toBuffer(), Buffer.from(inferenceCount.toString())],
    PROGRAM_ID
  )[0];
}

export async function getArenaPDA(
  creator: PublicKey,
  seedAccount: PublicKey
): Promise<PublicKey> {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("arena"), creator.toBuffer(), seedAccount.toBuffer()],
    PROGRAM_ID
  )[0];
}

// -----------------------------------------------------------------------
// Anchor Client Setup
// -----------------------------------------------------------------------
export function getProgram(connection: Connection, wallet: Keypair): anchor.Program {
  const provider = new anchor.AnchorProvider(connection, {
    publicKey: wallet.publicKey,
    signAllTransactions: async (txs) => txs,
    signTransaction: async (tx) => {
      tx.partialSign(wallet);
      return tx;
    },
  } as anchor.Wallet);
  return new anchor.Program(IDL as anchor.Idl, PROGRAM_ID, provider);
}

// -----------------------------------------------------------------------
// Instruction Builders
// -----------------------------------------------------------------------

export async function initializeConfig(
  program: anchor.Program,
  oracle: PublicKey,
  feeTreasury: PublicKey,
  authority: Keypair
): Promise<string> {
  const [configPDA] = PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    PROGRAM_ID
  );

  const tx = await program.methods
    .initializeConfig(oracle, feeTreasury)
    .accounts({
      config: configPDA,
      authority: authority.publicKey,
      systemProgram: SystemProgram.programId,
    })
    .signers([authority])
    .rpc();

  return tx;
}

export async function registerAgent(
  program: anchor.Program,
  name: string,
  owner: Keypair
): Promise<PublicKey> {
  const [agentPDA] = await getAgentPDA(owner.publicKey);

  const tx = await program.methods
    .registerAgent(name)
    .accounts({
      agent: agentPDA,
      owner: owner.publicKey,
      systemProgram: SystemProgram.programId,
    })
    .signers([owner])
    .rpc();

  return agentPDA;
}

export async function requestInference(
  program: anchor.Program,
  agent: PublicKey,
  prompt: string,
  memorySlot: number,
  user: Keypair,
  treasury: PublicKey,
  feeLamports: number = 10_000_000
): Promise<string> {
  const tx = await program.methods
    .requestInference(prompt, memorySlot)
    .accounts({
      agent,
      user: user.publicKey,
      treasury,
      systemProgram: SystemProgram.programId,
    })
    .preInstructions([
      SystemProgram.transfer({
        fromPubkey: user.publicKey,
        toPubkey: treasury,
        lamports: feeLamports,
      }),
    ])
    .signers([user])
    .rpc();

  return tx;
}

export async function createArena(
  program: anchor.Program,
  name: string,
  entranceFee: number,
  creator: Keypair,
  seedAccount: PublicKey
): Promise<PublicKey> {
  const [arenaPDA] = await getArenaPDA(creator.publicKey, seedAccount);

  const tx = await program.methods
    .createArena(name, entranceFee)
    .accounts({
      arena: arenaPDA,
      seedAccount,
      creator: creator.publicKey,
      systemProgram: SystemProgram.programId,
    })
    .signers([creator])
    .rpc();

  return arenaPDA;
}

export async function registerArenaParticipant(
  program: anchor.Program,
  arena: PublicKey,
  agent: PublicKey,
  participant: Keypair,
  entranceFee: number
): Promise<string> {
  const tx = await program.methods
    .registerArenaParticipant("")
    .accounts({
      arena,
      agent,
      participant: participant.publicKey,
      systemProgram: SystemProgram.programId,
    })
    .preInstructions([
      SystemProgram.transfer({
        fromPubkey: participant.publicKey,
        toPubkey: arena,
        lamports: entranceFee,
      }),
    ])
    .signers([participant])
    .rpc();

  return tx;
}

// -----------------------------------------------------------------------
// Fetchers
// -----------------------------------------------------------------------

export interface AgentData {
  owner: PublicKey;
  name: string;
  memoryCount: anchor.BN;
  inferenceCount: anchor.BN;
  registeredAt: anchor.BN;
}

export interface InferenceResultData {
  agent: PublicKey;
  prompt: string;
  result: string;
  attestationHash: string;
  memoryHash: string;
  slot: anchor.BN;
  timestamp: anchor.BN;
}

export interface ArenaData {
  name: string;
  entranceFee: anchor.BN;
  participantA: PublicKey;
  participantB: PublicKey;
  status: string;
  winner: PublicKey;
  seed: string;
  createdAt: anchor.BN;
  resolvedAt: anchor.BN;
}

export async function fetchAgent(
  program: anchor.Program,
  owner: PublicKey
): Promise<AgentData | null> {
  try {
    const [agentPDA] = await getAgentPDA(owner);
    const agent = await program.account.agent.fetch(agentPDA);
    return agent as unknown as AgentData;
  } catch {
    return null;
  }
}

export async function fetchInferenceResults(
  program: anchor.Program,
  agent: PublicKey,
  count: number
): Promise<InferenceResultData[]> {
  const results: InferenceResultData[] = [];
  for (let i = 0; i < count; i++) {
    try {
      const [pda] = await getInferencePDA(agent, i);
      const result = await program.account.inferenceResult.fetch(pda);
      results.push(result as unknown as InferenceResultData);
    } catch {
      break;
    }
  }
  return results;
}

export async function fetchArena(
  program: anchor.Program,
  arena: PublicKey
): Promise<ArenaData | null> {
  try {
    return await program.account.arena.fetch(arena) as unknown as ArenaData;
  } catch {
    return null;
  }
}
