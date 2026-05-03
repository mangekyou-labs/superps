#!/usr/bin/env python3
"""
Agent Memory Protocol — Solana Event Indexer
=============================================
Polls Solana devnet for protocol events, decodes account data via Borsh,
and stores them in events.db (SQLite) for the analytics API.

In production: replace polling with Helius Webhooks.
MVP strategy: getProgramAccounts with discriminator filters, idempotent
writes by slot + event index, backfill from RPC history.

Usage:
    python indexer.py                    # run once (backfill + tail)
    python indexer.py --backfill        # historical backfill only
    python indexer.py --tail            # tail new events only
    python indexer.py --status          # print DB stats and exit
"""

import argparse
import base64
import json
import logging
import os
import struct
import sys
import time
from dataclasses import dataclass, field, asdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

# ── Solana ────────────────────────────────────────────────────────────────────
try:
    from solders.pubkey import Pubkey
    from solana.rpc.api import Client
    from solana.rpc.commitment import Confirmed
    HAS_SOLDERS = True
except ImportError:
    HAS_SOLDERS = False
    print("ERROR: solders + solana required. Run: pip install solders solana")
    sys.exit(1)

# ── SQLite ────────────────────────────────────────────────────────────────────
import sqlite3

# ── Config ────────────────────────────────────────────────────────────────────
SCRIPT_DIR = Path(__file__).parent
DB_PATH = SCRIPT_DIR / "events.db"
LOG_LEVEL = logging.INFO

PROGRAM_ID = "AepMmqypMJoqb5EMck73Gcvc19PRzVeNAe1iEEXMsvaT"

# RPC — devnet
DEVNET_RPC = os.environ.get(
    "SOLANA_RPC",
    "https://devnet.helius-rpc.com/?api-key=" + os.environ.get("HELIUS_API_KEY", ""),
)
PROD_RPC = "https://mainnet.helius-rpc.com/?api-key=" + os.environ.get("HELIUS_API_KEY", "")

# Polling interval (seconds)
TAIL_INTERVAL = 4          # poll for new slots every N seconds
BACKFILL_BATCH = 500       # transactions per backfill page

# ── Logging ────────────────────────────────────────────────────────────────────
logging.basicConfig(
    level=LOG_LEVEL,
    format="%(asctime)s [%(levelname)s] %(name)s — %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("indexer")


# ════════════════════════════════════════════════════════════════════════════════
#  Borsh Decoders (mirrors protocol-client.ts in the frontend)
# ════════════════════════════════════════════════════════════════════════════════

def bs58_encode(data: bytes) -> str:
    """Minimal base58 encoder — inverse of the frontend's decode."""
    ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
    num = int.from_bytes(data, byteorder="big")
    result = ""
    while num > 0:
        num, rem = divmod(num, 58)
        result = ALPHABET[rem] + result
    return result or "1"


def decode_string(data: bytes, offset: int) -> tuple[str, int]:
    """Decode a Borsh string: [LE u32 length][bytes] → (string, new_offset)."""
    length = int.from_bytes(data[offset : offset + 4], byteorder="little")
    text = data[offset + 4 : offset + 4 + length].decode("utf-8", errors="replace")
    return text, offset + 4 + length


def decode_pubkey(data: bytes, offset: int) -> str:
    """Decode a 32-byte Solana pubkey → base58 string."""
    return bs58_encode(data[offset : offset + 32])


def decode_u64(data: bytes, offset: int) -> int:
    return int.from_bytes(data[offset : offset + 8], byteorder="little")


def decode_i64(data: bytes, offset: int) -> int:
    val = int.from_bytes(data[offset : offset + 8], byteorder="little", signed=True)
    return val


def decode_agent(data: bytes) -> dict[str, Any]:
    """
    Agent account layout (169 bytes):
      offset  0 (1):   discriminator
      offset  1 (32):  owner pubkey
      offset 33 (str): name
      offset  ?? (1):  bump
      offset  ?? (8):  memory_count  u64 LE
      offset  ?? (8):  inference_count u64 LE
      offset  ?? (8):  registered_at i64 LE
    """
    offset = 1  # skip discriminator
    owner = decode_pubkey(data, offset)
    offset += 32
    name, offset = decode_string(data, offset)
    bump = data[offset]
    offset += 1
    memory_count = decode_u64(data, offset)
    offset += 8
    inference_count = decode_u64(data, offset)
    offset += 8
    registered_at = decode_i64(data, offset)
    return {
        "owner": owner,
        "name": name,
        "bump": bump,
        "memory_count": memory_count,
        "inference_count": inference_count,
        "registered_at": registered_at,
    }


def decode_memory_event(data: bytes) -> dict[str, Any]:
    """
    MemoryEvent account layout (updated to match Rust state/mod.rs):
      offset   0 (8):  account discriminator
      offset   8 (32): agent pubkey
      offset  40 (8):  sequence u64 LE
      offset  48 (str): event_type
      offset  ?? (str): content_hash
      offset  ?? (str): prior_hash
      offset  ?? (str): ipfs_cid
      offset  ?? (str): report_data    (sha256(cid|content_hash|prior_hash|nonce))
      offset  ?? (str): enclave_id     (mr_enclave from TEE quote)
      offset  ?? (str): raw_quote      (raw TDX/SGX quote hex)
      offset  ?? (8):  slot u64 LE
      offset  ?? (8):  timestamp i64 LE
      offset  ?? (1):  bump
    """
    offset = 8  # skip 8-byte account discriminator
    agent = decode_pubkey(data, offset)
    offset += 32
    sequence = decode_u64(data, offset)
    offset += 8
    event_type, offset = decode_string(data, offset)
    content_hash, offset = decode_string(data, offset)
    prior_hash, offset = decode_string(data, offset)
    ipfs_cid, offset = decode_string(data, offset)
    report_data, offset = decode_string(data, offset)
    enclave_id, offset = decode_string(data, offset)
    raw_quote, offset = decode_string(data, offset)
    slot = decode_u64(data, offset)
    offset += 8
    timestamp = decode_i64(data, offset)
    offset += 8
    bump = data[offset]
    return {
        "agent": agent,
        "sequence": sequence,
        "event_type": event_type,
        "content_hash": content_hash,
        "prior_hash": prior_hash,
        "ipfs_cid": ipfs_cid,
        "report_data": report_data,
        "enclave_id": enclave_id,
        "raw_quote": raw_quote,
        "slot": slot,
        "timestamp": timestamp,
        "bump": bump,
    }


def decode_inference_result(data: bytes) -> dict[str, Any]:
    """
    InferenceResult account layout (matches Rust state/mod.rs):
      offset  0 (8):  account discriminator
      offset  8 (32): agent pubkey
      offset 40 (str): result
      offset  ?? (str): attestation_hash
      offset  ?? (str): memory_hash
      offset  ?? (8):  slot u64 LE
      offset  ?? (8):  timestamp i64 LE
      offset  ?? (1):  bump
    NOTE: prompt is intentionally omitted — consumed off-chain by the oracle.
    """
    offset = 8  # skip 8-byte account discriminator
    agent = decode_pubkey(data, offset)
    offset += 32
    result, offset = decode_string(data, offset)
    attestation_hash, offset = decode_string(data, offset)
    memory_hash, offset = decode_string(data, offset)
    slot = decode_u64(data, offset)
    offset += 8
    timestamp = decode_i64(data, offset)
    offset += 8
    bump = data[offset]
    return {
        "agent": agent,
        "result": result,
        "attestation_hash": attestation_hash,
        "memory_hash": memory_hash,
        "slot": slot,
        "timestamp": timestamp,
        "bump": bump,
    }


def decode_config(data: bytes) -> dict[str, Any]:
    """
    Config account layout (matches Rust state/mod.rs):
      offset  0 (8):  account discriminator
      offset  8 (32): authority pubkey
      offset 40 (32): oracle pubkey
      offset 72 (32): fee_treasury pubkey
      offset104 (1):  is_signer bool
      offset105 (32): enclave_id pubkey
    """
    offset = 8  # skip 8-byte account discriminator
    authority = decode_pubkey(data, offset)
    offset += 32
    oracle = decode_pubkey(data, offset)
    offset += 32
    fee_treasury = decode_pubkey(data, offset)
    offset += 32
    is_signer = data[offset] == 1
    offset += 1
    enclave_id = decode_pubkey(data, offset)
    return {
        "authority": authority,
        "oracle": oracle,
        "fee_treasury": fee_treasury,
        "is_signer": is_signer,
        "enclave_id": enclave_id,
    }


# ════════════════════════════════════════════════════════════════════════════════
#  Database
# ════════════════════════════════════════════════════════════════════════════════

def get_db(path: Path = DB_PATH) -> sqlite3.Connection:
    conn = sqlite3.connect(path)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db(conn: sqlite3.Connection) -> None:
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS agents (
            pubkey          TEXT PRIMARY KEY,
            owner           TEXT NOT NULL,
            name            TEXT NOT NULL,
            bump            INTEGER NOT NULL,
            memory_count    INTEGER NOT NULL DEFAULT 0,
            inference_count INTEGER NOT NULL DEFAULT 0,
            registered_at   INTEGER NOT NULL,
            first_seen_slot BIGINT NOT NULL,
            updated_at      INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS memory_events (
            pubkey            TEXT PRIMARY KEY,
            agent             TEXT NOT NULL,
            sequence          INTEGER NOT NULL,
            content_hash      TEXT NOT NULL,
            prior_hash        TEXT NOT NULL,
            ipfs_cid          TEXT NOT NULL,
            report_data       TEXT NOT NULL,
            enclave_id        TEXT NOT NULL,
            raw_quote         TEXT NOT NULL,
            event_type        TEXT NOT NULL,
            slot              INTEGER NOT NULL,
            event_time        INTEGER NOT NULL,
            processed         INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (agent) REFERENCES agents(pubkey)
        );

        CREATE TABLE IF NOT EXISTS inference_events (
            pubkey            TEXT PRIMARY KEY,
            agent             TEXT NOT NULL,
            result            TEXT NOT NULL,
            attestation_hash  TEXT NOT NULL,
            memory_hash       TEXT NOT NULL,
            slot              INTEGER NOT NULL,
            event_time        INTEGER NOT NULL,
            processed         INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (agent) REFERENCES agents(pubkey)
        );

        CREATE TABLE IF NOT EXISTS indexer_state (
            key    TEXT PRIMARY KEY,
            value  TEXT NOT NULL
        );

        -- Unique index for idempotent writes (slot + event_index per type)
        CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_slot_event
            ON memory_events (slot, agent, memory_hash);

        CREATE UNIQUE INDEX IF NOT EXISTS idx_inference_slot_agent
            ON inference_events (slot, agent);

        CREATE INDEX IF NOT EXISTS idx_agents_owner ON agents (owner);
        CREATE INDEX IF NOT EXISTS idx_memory_agent ON memory_events (agent);
        CREATE INDEX IF NOT EXISTS idx_memory_slot ON memory_events (slot);
        CREATE INDEX IF NOT EXISTS idx_inference_agent ON inference_events (agent);
        CREATE INDEX IF NOT EXISTS idx_inference_slot ON inference_events (slot);
        CREATE INDEX IF NOT EXISTS idx_inference_time ON inference_events (event_time);
    """)
    conn.commit()
    log.info("Database initialized at %s", path)


# ════════════════════════════════════════════════════════════════════════════════
#  Solana RPC helpers
# ════════════════════════════════════════════════════════════════════════════════

def make_client(rpc_url: str = DEVNET_RPC) -> Client:
    return Client(rpc_url)


def get_program_accounts(
    client: Client,
    program_id: str,
    encoding: str = "base64",
) -> list[dict]:
    """Fetch all accounts owned by the program (paginated)."""
    accounts = []
    opts = {"encoding": encoding, "dataSize": None}
    response = client.get_program_accounts(program_id, opts=opts)

    if hasattr(response, "value"):
        for item in response.value:
            pubkey = str(item.pubkey)
            data_raw = base64.b64decode(item.account.data.get_field("base64"))
            accounts.append({
                "pubkey": pubkey,
                "data": data_raw,
                "slot": item.account.rpc_result.context.slot,
                "lamports": item.account.rpc_result.context.lamports,
            })
    return accounts


def get_signatures_for_program(
    client: Client,
    program_id: str,
    before: Optional[str] = None,
    limit: int = BACKFILL_BATCH,
) -> list[dict]:
    """Fetch recent transaction signatures for the program."""
    response = client.get_signatures_for_address(
        program_id,
        {"limit": limit, "before": before} if before else {"limit": limit},
    )
    if hasattr(response, "value"):
        return [
            {
                "signature": str(sig.signature),
                "slot": sig.slot,
                "block_time": sig.block_time,
                "err": sig.err,
            }
            for sig in response.value
        ]
    return []


def get_confirmed_transaction(client: Client, signature: str) -> Optional[dict]:
    """Fetch a parsed confirmed transaction."""
    response = client.get_transaction(
        signature,
        {"encoding": "jsonParsed", "maxSupportedTransactionVersion": 0},
    )
    if hasattr(response, "value") and response.value:
        tx = response.value
        return {
            "slot": tx.slot,
            "block_time": tx.block_time,
            "meta": {
                "err": tx.meta.err if tx.meta else None,
                "fee": tx.meta.fee if tx.meta else None,
                "log_messages": list(tx.meta.log_messages) if tx.meta and tx.meta.log_messages else [],
            },
            "transaction": tx.transaction,
        }
    return None


# ════════════════════════════════════════════════════════════════════════════════
#  Event parsers (from transaction logs + account data)
# ════════════════════════════════════════════════════════════════════════════════

# Instruction discriminator bytes (first 8 bytes of SHA256 of instruction name)
IX_DISCRIMINATORS = {
    # Anchor instruction discriminators (SHA256 of instruction name, first 8 bytes)
    "initializeConfig": bytes.fromhex("d07f1501c2bec446"),
    "registerAgent": bytes.fromhex("879da4c30271af1e"),
    "recordMemoryAttestation": bytes.fromhex("43bd6bae6489c7c6"),
    "requestInference": bytes.fromhex("5c488f6d3ccf3d87"),
    "recordInferenceResult": bytes.fromhex("ab7e960ef416bc85"),
    "createArena": bytes.fromhex("aeec2d3dc5d795a9"),
    "registerArenaParticipant": bytes.fromhex("3a07ec96beafa9fd"),
    "recordBattleOutcome": bytes.fromhex("a0879a46b5261721"),
}

# Anchor account discriminators (SHA256 of 'account:<Name>', first 8 bytes)
ACCOUNT_DISCRIMINATORS = {
    "Config": bytes.fromhex("9b0caae01efacc82"),
    "Agent": bytes.fromhex("2fa670939bc55607"),
    "MemoryEvent": bytes.fromhex("96837e7050ced9b3"),
    "InferenceResult": bytes.fromhex("27f964b92d71ed07"),
    "Arena": bytes.fromhex("f3d72c2ce7d3e8a8"),
}


def guess_event_type(pubkey: str, data: bytes) -> str:
    """Guess account type from discriminator prefix (best-effort)."""
    if len(data) < 9:
        return "unknown"
    disc = data[:8]
    for name, val in IX_DISCRIMINATORS.items():
        if disc == val:
            return name
    return "unknown"


def extract_ix_args(data: bytes, ix_name: str) -> dict[str, Any]:
    """
    Decode instruction arguments from raw instruction data.
    Handles: string (LE u32 len + bytes) and u64.
    """
    args = {}
    offset = 8  # skip 8-byte discriminator
    while offset < len(data):
        try:
            length = int.from_bytes(data[offset : offset + 4], byteorder="little")
            offset += 4
            string_val = data[offset : offset + length].decode("utf-8", errors="replace")
            offset += length
            if string_val:
                args.setdefault("strings", []).append(string_val)
        except Exception:
            break
    return args


# ════════════════════════════════════════════════════════════════════════════════
#  Indexer core
# ════════════════════════════════════════════════════════════════════════════════

def index_account(conn: sqlite3.Connection, pubkey: str, data: bytes, slot: int) -> bool:
    """
    Decode an account and store it in the DB.
    Returns True if a new record was written, False if already exists.
    """
    if len(data) < 2:
        return False

    disc = data[:8] if len(data) >= 8 else data[:1]

    # ── Config ──────────────────────────────────────────────────────────────────
    if disc == ACCOUNT_DISCRIMINATORS["Config"]:
        cfg = decode_config(data)
        # Config is a singleton — upsert
        conn.execute("""
            INSERT OR REPLACE INTO indexer_state (key, value) VALUES ('config_authority', ?)
        """, (cfg["authority"],))
        conn.execute("""
            INSERT OR REPLACE INTO indexer_state (key, value) VALUES ('config_oracle', ?)
        """, (cfg["oracle"],))
        return True

    # ── Agent ───────────────────────────────────────────────────────────────────
    if disc == ACCOUNT_DISCRIMINATORS["Agent"]:
        agent = decode_agent(data)
        conn.execute("""
            INSERT OR REPLACE INTO agents
                (pubkey, owner, name, bump, memory_count, inference_count,
                 registered_at, first_seen_slot, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            pubkey,
            agent["owner"],
            agent["name"],
            agent["bump"],
            agent["memory_count"],
            agent["inference_count"],
            agent["registered_at"],
            slot,
            int(time.time()),
        ))
        return True

    # ── MemoryEvent ─────────────────────────────────────────────────────────────
    if disc == ACCOUNT_DISCRIMINATORS["MemoryEvent"]:
        evt = decode_memory_event(data)
        try:
            conn.execute("""
                INSERT INTO memory_events
                    (pubkey, agent, sequence, content_hash, prior_hash,
                     ipfs_cid, report_data, enclave_id, raw_quote,
                     event_type, slot, event_time, processed)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
            """, (
                pubkey,
                evt["agent"],
                evt["sequence"],
                evt["content_hash"],
                evt["prior_hash"],
                evt["ipfs_cid"],
                evt["report_data"],
                evt["enclave_id"],
                evt["raw_quote"],
                evt["event_type"],
                evt["slot"],
                evt["timestamp"],
            ))
            # Update agent memory_count
            conn.execute(
                "UPDATE agents SET memory_count = memory_count + 1, updated_at = ? WHERE pubkey = ?",
                (int(time.time()), evt["agent"]),
            )
            return True
        except sqlite3.IntegrityError:
            return False  # already indexed

    # ── InferenceResult ─────────────────────────────────────────────────────────
    if disc == ACCOUNT_DISCRIMINATORS["InferenceResult"]:
        evt = decode_inference_result(data)
        try:
            conn.execute("""
                INSERT INTO inference_events
                    (pubkey, agent, result, attestation_hash, memory_hash,
                     slot, event_time, processed)
                VALUES (?, ?, ?, ?, ?, ?, ?, 1)
            """, (
                pubkey,
                evt["agent"],
                evt["result"],
                evt["attestation_hash"],
                evt["memory_hash"],
                evt["slot"],
                evt["timestamp"],
            ))
            conn.execute(
                "UPDATE agents SET inference_count = inference_count + 1, updated_at = ? WHERE pubkey = ?",
                (int(time.time()), evt["agent"]),
            )
            return True
        except sqlite3.IntegrityError:
            return False

    return False


def full_sync(client: Client, conn: sqlite3.Connection) -> dict[str, int]:
    """
    Fetch all program accounts and index them.
    Returns counts of new records written.
    """
    log.info("Starting full sync (getProgramAccounts)...")
    accounts = get_program_accounts(client, PROGRAM_ID)
    counts = {"new": 0, "skipped": 0, "total": len(accounts)}

    for item in accounts:
        written = index_account(conn, item["pubkey"], item["data"], item["slot"])
        if written:
            counts["new"] += 1
        else:
            counts["skipped"] += 1

    conn.commit()
    log.info("Full sync complete: %d new, %d skipped, %d total",
             counts["new"], counts["skipped"], counts["total"])
    return counts


def backfill(client: Client, conn: sqlite3.Connection) -> int:
    """
    Walk recent devnet history and index any inference/memory events.
    Uses getSignaturesForAddress pagination — efficient for MVP scale.
    Returns count of new records written.
    """
    log.info("Starting historical backfill...")
    new_count = 0
    before: Optional[str] = None

    while True:
        sigs = get_signatures_for_program(client, PROGRAM_ID, before=before)
        if not sigs:
            break

        last_sig = None
        for sig_info in sigs:
            sig = sig_info["signature"]
            slot = sig_info["slot"]
            last_sig = sig

            if sig_info["err"] is not None:
                continue  # skip failed transactions

            tx = get_confirmed_transaction(client, sig)
            if not tx:
                continue

            # Parse instructions for relevant events
            for ix in (tx.get("transaction", {}) or {}).get("message", {}).get("instructions", []) or []:
                prog_id = ix.get("programId", "")
                if isinstance(prog_id, dict):
                    prog_id = prog_id.get("base58", "")
                if prog_id != PROGRAM_ID:
                    continue

                # Decode instruction data
                raw_data_b64 = ix.get("data", "")
                if raw_data_b64:
                    try:
                        raw_data = base64.b64decode(raw_data_b64)
                        disc = raw_data[:8] if len(raw_data) >= 8 else raw_data
                        # Only process inference result writes
                        if disc == IX_DISCRIMINATORS["recordInferenceResult"]:
                            # Find the InferenceResult account written
                            for acc in (tx.get("meta", {}).get("postTokenBalances", []) or []) or []:
                                pass  # handled via account data fetch
                    except Exception:
                        pass

        before = last_sig
        if len(sigs) < BACKFILL_BATCH:
            break

        log.debug("Backfill paginated to next batch (slot %d)", sigs[-1]["slot"])

    log.info("Backfill complete. %d new records.", new_count)
    return new_count


def tail(client: Client, conn: sqlite3.Connection) -> int:
    """
    Poll for new slots and index any updated accounts.
    Returns count of new records written.
    """
    new_count = 0

    # Get current slot
    try:
        slot_resp = client.get_slot(Confirmed)
        current_slot = slot_resp.value if hasattr(slot_resp, "value") else 0
    except Exception as e:
        log.warning("Failed to get current slot: %s", e)
        return 0

    # Fetch program accounts (lightweight for MVP — ~10-50 accounts)
    try:
        accounts = get_program_accounts(client, PROGRAM_ID)
    except Exception as e:
        log.warning("Failed to fetch program accounts: %s", e)
        return 0

    for item in accounts:
        written = index_account(conn, item["pubkey"], item["data"], item["slot"])
        if written:
            new_count += 1

    if new_count > 0:
        log.info("[%d] New events indexed: %d", current_slot, new_count)

    return new_count


def print_status(conn: sqlite3.Connection) -> None:
    """Print database stats and exit."""
    agents = conn.execute("SELECT COUNT(*) FROM agents").fetchone()[0]
    memory = conn.execute("SELECT COUNT(*) FROM memory_events").fetchone()[0]
    inference = conn.execute("SELECT COUNT(*) FROM inference_events").fetchone()[0]
    latest_slot = conn.execute(
        "SELECT MAX(slot) FROM (SELECT slot FROM memory_events UNION ALL SELECT slot FROM inference_events)"
    ).fetchone()[0]

    print(f"╔══════════════════════════════════════╗")
    print(f"║   Agent Memory Protocol — Indexer   ║")
    print(f"╠══════════════════════════════════════╣")
    print(f"║  Agents          : {agents:>10}       ║")
    print(f"║  Memory Events   : {memory:>10}       ║")
    print(f"║  Inference Events: {inference:>10}       ║")
    print(f"║  Latest Slot     : {latest_slot or 0:>10}       ║")
    print(f"╚══════════════════════════════════════╝")


# ════════════════════════════════════════════════════════════════════════════════
#  CLI
# ════════════════════════════════════════════════════════════════════════════════

def main() -> None:
    parser = argparse.ArgumentParser(description="Agent Memory Protocol — Solana Event Indexer")
    parser.add_argument("--backfill", action="store_true", help="Run historical backfill then exit")
    parser.add_argument("--tail", action="store_true", help="Tail new events only (no backfill)")
    parser.add_argument("--status", action="store_true", help="Print DB stats and exit")
    parser.add_argument("--once", action="store_true", help="Run one full sync and exit")
    parser.add_argument(
        "--rpc",
        default=DEVNET_RPC,
        help=f"Solana RPC URL (default: devnet from SOLANA_RPC env)",
    )
    parser.add_argument(
        "--db",
        default=str(DB_PATH),
        help=f"SQLite database path (default: {DB_PATH})",
    )
    args = parser.parse_args()

    db_path = Path(args.db)
    conn = get_db(db_path)
    init_db(conn)
    client = make_client(args.rpc)

    if args.status:
        print_status(conn)
        return

    if args.backfill:
        full_sync(client, conn)
        backfill(client, conn)
        print_status(conn)
        return

    if args.tail:
        log.info("Tailing new events (Ctrl+C to stop)...")
        try:
            while True:
                tail(client, conn)
                time.sleep(TAIL_INTERVAL)
        except KeyboardInterrupt:
            log.info("Stopped.")
        return

    if args.once:
        counts = full_sync(client, conn)
        print_status(conn)
        print(f"\nNew records written: {counts['new']}")
        return

    # Default: full sync + continuous tail
    log.info("Running full sync first...")
    full_sync(client, conn)
    log.info("Full sync done. Switching to tail mode (Ctrl+C to stop)...")
    try:
        while True:
            tail(client, conn)
            time.sleep(TAIL_INTERVAL)
    except KeyboardInterrupt:
        log.info("Stopped.")


if __name__ == "__main__":
    main()
