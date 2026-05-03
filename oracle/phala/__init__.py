"""
Phala SDK — Agent Memory Protocol
==================================
Provable memory anchoring layer using Phala Network's Intel SGX / TDX enclaves.

Architecture
-------------
1. TEEEnclave       — Abstraction over Phala dstack service (Intel TDX/SGX).
                      Generates attestation quotes via the dstack SDK when available.
2. EncryptedMemory  — AES-256-GCM encryption layer inside the enclave.
                      Keys never leave the enclave.
3. MemoryChain      — Append-only chain of encrypted memory events.
                      Each event links to the previous via cryptographic hash.

On-Chain Memory Anchor Flow
---------------------------
1. Client → oracle: "write_memory(agent_id, plaintext_content)"
2. Enclave encrypts content, stores in IPFS, returns IPFS CID
3. Enclave generates memory anchor: anchor_hash = sha256(CID | content_hash | prior_hash)
4. Oracle posts to Solana:
     • MemoryEvent: { content_hash, prior_hash, ipfs_cid, anchor_hash }
     • Only hashes + CID go on-chain — content is off-chain and private
5. Verifier (anyone): fetch on-chain events → verify memory anchor chain

Environment Variables
---------------------
DSTACK_ENDPOINT      — dstack service endpoint (Unix socket or HTTP URL).
                       Default: /var/run/dstack.sock (production) or
                       http://localhost:8090 (simulator/dev)
TEE_SECRET_SALT      — Salt for deterministic key derivation (default below)
ORACLE_WALLET        — Path to oracle keypair JSON
IPFS_PINATA_JWT      — Pinata API JWT for IPFS uploads
IPFS_GATEWAY         — Public IPFS gateway (default: https://gateway.pinata.cloud)
SOLANA_RPC           — Solana RPC URL
"""

import os
from dataclasses import dataclass, field
from typing import Optional

# AES encryption
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

# Hashing
import hashlib

# JSON for IPFS metadata
import json

# ─── dstack SDK (Phala) ──────────────────────────────────────────────────────
# Real TEE attestation via Phala dstack service.
# Install: pip install dstack-sdk
# Docs: https://docs.phala.com/developer-tools/python-sdk
#
# Fallback: simulation mode works without dstack installed.
# Set simulation=True in TEEEnclave to use the simulation path always.

try:
    from dstack_sdk import (
        DstackClient,
        AsyncDstackClient,
        GetQuoteResponse,
        GetKeyResponse,
        InfoResponse,
        TcbInfo,
    )
    HAS_DSTACK = True
except ImportError:
    DstackClient = None  # type: ignore[assignment, misc]
    AsyncDstackClient = None  # type: ignore[assignment, misc]
    GetQuoteResponse = None  # type: ignore[assignment, misc]
    GetKeyResponse = None  # type: ignore[assignment, misc]
    InfoResponse = None  # type: ignore[assignment, misc]
    TcbInfo = None  # type: ignore[assignment, misc]
    HAS_DSTACK = False

# ─── Constants ────────────────────────────────────────────────────────────────

GENESIS_PRIOR_HASH = "0" * 64
CHAIN_NONCE_SIZE = 12          # bytes — standard for AES-GCM
CHAIN_TAG_SIZE = 16             # bytes — AES-GCM auth tag
KEY_SIZE = 32                   # bytes — AES-256
NONCE_BYTES = os.urandom(CHAIN_NONCE_SIZE)

# ─── Exceptions ────────────────────────────────────────────────────────────────

class TEEError(Exception):
    """Base exception for TEE operations."""
    pass


class AttestationError(TEEError):
    """Attestation quote generation or verification failed."""
    pass


class EncryptionError(TEEError):
    """Memory encryption / decryption failed."""
    pass


class EnclaveUnavailableError(TEEError):
    """Cannot reach the Phala Worker."""
    pass


class IPFSError(TEEError):
    """IPFS upload or retrieval failed."""
    pass

