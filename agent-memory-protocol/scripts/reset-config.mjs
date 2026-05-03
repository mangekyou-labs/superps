import { Connection, PublicKey, Keypair, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import fs from "fs";
import os from "os";

const PROGRAM_ID = new PublicKey(
  process.env.PROGRAM_ID || "AepMmqypMJoqb5EMck73Gcvc19PRzVeNAe1iEEXMsvaT"
);
const RPC =
  process.env.AGENT_MEMORY_RPC_URL ||
  process.env.SOLANA_RPC_URL ||
  "https://api.devnet.solana.com";
const conn = new Connection(RPC, "confirmed");

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required.`);
  }
  return value;
}

function readKeypair(filePath) {
  return Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(filePath, "utf8")))
  );
}

function decodeConfigAccount(data) {
  let offset = 8;
  const authority = new PublicKey(data.subarray(offset, offset + 32));
  offset += 32;
  const oracle = new PublicKey(data.subarray(offset, offset + 32));
  offset += 32;
  const feeTreasury = new PublicKey(data.subarray(offset, offset + 32));
  offset += 32;
  const isSigner = data[offset] === 1;
  offset += 1;
  const enclaveId = new PublicKey(data.subarray(offset, offset + 32));
  return { authority, oracle, feeTreasury, isSigner, enclaveId };
}

const payer = Keypair.fromSecretKey(
  Uint8Array.from(
    JSON.parse(
      fs.readFileSync(
        process.env.ANCHOR_WALLET || `${os.homedir()}/.config/solana/id.json`,
        "utf8"
      )
    )
  )
);
const oracleKeypair = readKeypair(requiredEnv("ORACLE_WALLET"));
const configPDA = PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM_ID)[0];

console.log("Payer:", payer.publicKey.toBase58());
console.log("Oracle:", oracleKeypair.publicKey.toBase58());
console.log("Config:", configPDA.toBase58());

// Verify current oracle
const info = await conn.getAccountInfo(configPDA);
if (!info?.data) {
  throw new Error("Config account not found on-chain.");
}
const currentConfig = decodeConfigAccount(info.data);
const currentOracle = currentConfig.oracle;
console.log("Current on-chain oracle:", currentOracle.toBase58());
if (currentOracle.toBase58() === oracleKeypair.publicKey.toBase58()) {
  console.log("Oracle already correct — no reset needed");
  process.exit(0);
}

// reset_config discriminator: [81, 97, 49, 46, 19, 200, 8, 99]
const resetDisc = Buffer.from([81, 97, 49, 46, 19, 200, 8, 99]);

function serString(str) {
  const strBuf = Buffer.from(str, "utf8");
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32LE(strBuf.byteLength, 0);
  return Buffer.concat([lenBuf, strBuf]);
}

function serPubkey(pubkey) {
  return pubkey.toBuffer(); // raw 32 bytes — Anchor Pubkey deserializes from LE bytes
}

const feeTreasury = new PublicKey(
  process.env.FEE_TREASURY || currentConfig.feeTreasury.toBase58()
);
const enclaveId = new PublicKey(
  process.env.ENCLAVE_ID || currentConfig.enclaveId.toBase58()
);

const data = Buffer.concat([
  resetDisc,
  serPubkey(oracleKeypair.publicKey),
  serPubkey(feeTreasury),
  serPubkey(enclaveId),
]);

const ix = {
  keys: [
    { pubkey: configPDA, isSigner: false, isWritable: true },
    { pubkey: payer.publicKey, isSigner: true, isWritable: false },
  ],
  programId: PROGRAM_ID,
  data,
};

const tx = new Transaction().add(ix);
const sig = await sendAndConfirmTransaction(conn, tx, [payer]);
console.log("reset_config sig:", sig);

// Verify
const info2 = await conn.getAccountInfo(configPDA);
if (!info2?.data) {
  throw new Error("Config account missing after reset.");
}
const nextConfig = decodeConfigAccount(info2.data);
console.log("On-chain oracle after reset:", nextConfig.oracle.toBase58());
console.log("On-chain treasury after reset:", nextConfig.feeTreasury.toBase58());
console.log("On-chain enclave_id after reset:", nextConfig.enclaveId.toBase58());
console.log("MATCH:", nextConfig.oracle.toBase58() === oracleKeypair.publicKey.toBase58());
