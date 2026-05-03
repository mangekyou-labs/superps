import { Connection, Keypair, PublicKey, Transaction, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import fs from "fs";
import os from "os";

const PROGRAM_ID = new PublicKey("AepMmqypMJoqb5EMck73Gcvc19PRzVeNAe1iEEXMsvaT");
const RPC_URL = process.env.AGENT_MEMORY_RPC_URL || process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
const connection = new Connection(RPC_URL, "confirmed");
const walletPath = process.env.ANCHOR_WALLET || os.homedir() + "/.config/solana/id.json";
const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(walletPath, "utf-8"))));
console.log("Payer:", payer.publicKey.toBase58());

if (!process.env.ORACLE_WALLET) {
  throw new Error("ORACLE_WALLET is required for diagnostics.");
}
const oracleWalletPath = process.env.ORACLE_WALLET;
const oracle = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(oracleWalletPath, "utf-8"))));
console.log("Oracle:", oracle.publicKey.toBase58());

const ARENA_SEED = Buffer.from("arena");
const CONFIG_SEED = Buffer.from("config");
const AGENT_SEED = Buffer.from("agent");

function derivePDA(seeds) { return PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0]; }
function serString(str) { const b=Buffer.from(str,"utf8"); const len=Buffer.allocUnsafe(4); len.writeUInt32LE(b.byteLength,0); return Buffer.concat([len, b]); }
function serU64(n) { const b=Buffer.allocUnsafe(8); b.writeBigUInt64LE(n,0); return b; }
function serPubkey(pubkey) { return pubkey.toBuffer(); }
function accMeta(pubkey, isSigner=false, isWritable=false) { return { pubkey, isSigner, isWritable }; }

const DISCR = {
  createArena: Buffer.from([174, 236, 45, 61, 197, 215, 149, 169]),
  registerArenaParticipant: Buffer.from([58, 7, 236, 150, 190, 175, 169, 253]),
  recordBattleOutcome: Buffer.from([160, 135, 154, 70, 53, 38, 23, 21]),
  registerAgent: Buffer.from([135, 157, 66, 195, 2, 113, 175, 30]),
};

function buildIx(discriminator, fields, keys) {
  return new TransactionInstruction({ programId: PROGRAM_ID, keys, data: Buffer.concat([discriminator, ...fields]) });
}

async function sendRawTx(allSigners, ...ixs) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = payer.publicKey;
  const { blockhash } = await connection.getLatestBlockhash();
  tx.recentBlockhash = blockhash;

  // Compile to determine required signers (this is what makes seedAccount a required signer
  // for createArena even though SystemProgram.transfer doesn't explicitly need it)
  tx.compile();
  const compiledMsg = tx.compileMessage();
  const numSigners = compiledMsg.header.numRequiredSignatures;
  const requiredSignerPks = new Set(
    compiledMsg.accountKeys.slice(0, numSigners).map(k => k.toBase58())
  );
  // Reset compiled state so we can partialSign and serialize fresh
  tx._message = null;

  // Only sign with keypairs that are required by the compiled message
  const signersToUse = allSigners.filter(kp => requiredSignerPks.has(kp.publicKey.toBase58()));
  if (signersToUse.length === 0) throw new Error("No signers available for compiled message");

  // We need to re-compile after resetting _message
  tx.compile();
  tx.partialSign(...signersToUse);
  const serialized = Buffer.from(tx.serialize());
  const sig = await connection.sendRawTransaction(serialized, { sigVerify: false, skipPreflight: true });
  await connection.confirmTransaction(sig, "confirmed");
  return sig;
}

// Check config oracle: Anchor Account = disc(8) + authority(32) + oracle(32) + fee_treasury(32) + is_signer(1)
// Oracle starts at byte 8+32 = 40
const configPDA = derivePDA([CONFIG_SEED]);
const info = await connection.getAccountInfo(configPDA);
if (!info) { console.log("Config not initialized!"); process.exit(1); }
console.log("Config data length:", info.data.length, "(expected ~97)");
const onChainOracle = new PublicKey(info.data.slice(40, 72));
console.log("On-chain oracle:  ", onChainOracle.toBase58());
console.log("Test oracle:      ", oracle.publicKey.toBase58());
console.log("ORACLE MATCH:", onChainOracle.toBase58() === oracle.publicKey.toBase58());

const seedAccount = Keypair.generate();
const arenaPDA = derivePDA([ARENA_SEED, payer.publicKey.toBuffer(), seedAccount.publicKey.toBuffer()]);
const agentPDA = derivePDA([AGENT_SEED, payer.publicKey.toBuffer()]);
const entranceFee = 5_000_000n;
const arenaRent = await connection.getMinimumBalanceForRentExemption(2225);

console.log("\n--- Step 1: Fund + Create arena ---");
const fundA = SystemProgram.transfer({
  fromPubkey: payer.publicKey, toPubkey: arenaPDA,
  lamports: BigInt(arenaRent) + 10_000_000n,
});
const createIx = buildIx(
  DISCR.createArena,
  [serString("Test Battle"), serU64(entranceFee)],
  [
    accMeta(arenaPDA,             false, true),
    accMeta(seedAccount.publicKey, false, true),
    accMeta(payer.publicKey,     true,  true),
    accMeta(SystemProgram.programId),
  ]
);
const sig1 = await sendRawTx([payer, seedAccount], fundA, createIx);
console.log("Created arena:", arenaPDA.toBase58(), "tx:", sig1);

const arenaInfo = await connection.getAccountInfo(arenaPDA);
console.log("Arena exists:", arenaInfo !== null, "len:", arenaInfo?.data.length);

const agentBKey = Keypair.generate();
const agentBPDA = derivePDA([AGENT_SEED, agentBKey.publicKey.toBuffer()]);
const agentBRent = await connection.getMinimumBalanceForRentExemption(569);

console.log("\n--- Step 2: Fund + Register Agent B ---");
const fundAgentB = SystemProgram.transfer({
  fromPubkey: payer.publicKey, toPubkey: agentBKey.publicKey,
  lamports: BigInt(agentBRent) + entranceFee + 1_000_000n,
});
await sendRawTx([payer], fundAgentB);
const registerAgentBIx = buildIx(DISCR.registerAgent, [serString("Agent B")], [
  accMeta(agentBPDA, false, true),
  accMeta(agentBKey.publicKey, true, true),
  accMeta(SystemProgram.programId),
]);
await sendRawTx([agentBKey], registerAgentBIx);
console.log("Registered agentB:", agentBPDA.toBase58());

console.log("\n--- Step 3: Fund arena + Register participants ---");
const fundB = SystemProgram.transfer({
  fromPubkey: payer.publicKey, toPubkey: arenaPDA, lamports: entranceFee,
});
const regA = buildIx(DISCR.registerArenaParticipant, [serString("")], [
  accMeta(arenaPDA, false, true),
  accMeta(agentPDA, false, true),
  accMeta(payer.publicKey, true, true),
  accMeta(SystemProgram.programId),
]);
const regB = buildIx(DISCR.registerArenaParticipant, [serString("")], [
  accMeta(arenaPDA, false, true),
  accMeta(agentBPDA, false, true),
  accMeta(agentBKey.publicKey, true, true),
  accMeta(SystemProgram.programId),
]);
await sendRawTx([payer, agentBKey], fundB, regA, regB);
console.log("Participants registered");

const arenaInfo2 = await connection.getAccountInfo(arenaPDA);
const pA = new PublicKey(arenaInfo2.data.slice(80, 112));
const pB = new PublicKey(arenaInfo2.data.slice(112, 144));
console.log("  participant_a:", pA.toBase58(), "matches agentPDA:", pA.toBase58() === agentPDA.toBase58());
console.log("  participant_b:", pB.toBase58(), "matches agentBPDA:", pB.toBase58() === agentBPDA.toBase58());

console.log("\n--- Step 4: Record battle outcome ---");
console.log("Oracle signer:", oracle.publicKey.toBase58());
console.log("Winner:", agentPDA.toBase58(), "(= participant_a)");
console.log("On-chain oracle expects:", onChainOracle.toBase58());
console.log("Oracle key MATCH:", oracle.publicKey.toBase58() === onChainOracle.toBase58());

const resolveIx = buildIx(
  DISCR.recordBattleOutcome,
  [serString(""), serPubkey(agentPDA)],
  [
    accMeta(arenaPDA,         true,  true),
    accMeta(oracle.publicKey, true,  false),
    accMeta(configPDA,        false, false),
    accMeta(payer.publicKey,  false, true),
    accMeta(SystemProgram.programId),
  ]
);

// Check what compileMessage requires
const preflightTx = new Transaction().add(resolveIx);
preflightTx.feePayer = payer.publicKey;
const { blockhash: bh5 } = await connection.getLatestBlockhash();
preflightTx.recentBlockhash = bh5;
const compiledMsg = preflightTx.compileMessage();
const numSigners = compiledMsg.header.numRequiredSignatures;
const compiledSigners = compiledMsg.accountKeys.slice(0, numSigners).map((k,i) => `${k.toBase58()}@${i}`);
console.log("Compiled signers required:", compiledSigners.join(", "));

try {
  await sendRawTx([oracle, payer], resolveIx);
  console.log("SUCCESS: battle outcome recorded!");
  const arenaFinal = await connection.getAccountInfo(arenaPDA);
  const winnerPk = new PublicKey(arenaFinal.data.slice(168, 200));
  console.log("Winner on-chain:", winnerPk.toBase58());
} catch(e) {
  console.log("FAILED:", e.message);
  // Simulate to get the actual program error
  const simTx = new Transaction().add(resolveIx);
  simTx.feePayer = payer.publicKey;
  const { blockhash: bhSim } = await connection.getLatestBlockhash();
  simTx.recentBlockhash = bhSim;
  simTx.partialSign(oracle, payer);
  const simResult = await connection.simulateTransaction(Buffer.from(simTx.serialize()), { sigVerify: false });
  console.log("Simulation logs:", simResult.value.logs?.join("\n") || "no logs");
}
