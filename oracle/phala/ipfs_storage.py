"""
IPFS Storage Layer — Encrypted Memory Persistence
==================================================
Stores encrypted memory blobs on IPFS via Pinata (or any IPFS gateway).
Only the CID (Content Identifier) is stored on-chain.

Why IPFS + Pinata?
- Pinata provides a managed IPFS pinning service with reliable uptime
- Free tier: 1GB storage, 1GB bandwidth/month
- CIDs are content-addressed — same content always gets the same CID
- IPFS gateway provides global, CDN-backed content delivery

Flow:
  1. TEE enclave encrypts memory → encrypted_blob
  2. Oracle uploads encrypted_blob to IPFS → gets CID
  3. Oracle posts { content_hash, prior_hash, ipfs_cid, attestation } on-chain
  4. Later: anyone can fetch encrypted_blob from IPFS using CID
     (but only the TEE enclave can decrypt it)

On-chain storage (minimal, per event ~350 bytes):
  MemoryEvent.account:
    - content_hash:  sha256(plaintext)         = 64 hex chars
    - prior_hash:    sha256(prev.content_hash)  = 64 hex chars
    - ipfs_cid:      CIDv1 string               = ~59 chars
    - attestation:   hex-encoded SGX quote       = ~400-2000 chars

Off-chain storage (IPFS, unlimited):
  - encrypted_blob: AES-256-GCM ciphertext + nonce (~content_size + 28 bytes)
  - IPFS metadata:  JSON manifest with event metadata

Environment Variables
---------------------
PINATA_JWT         — Pinata API JWT
PINATA_GATEWAY     — Your Pinata gateway URL (optional, uses public if not set)
IPFS_GATEWAY       — Public IPFS gateway for reads (default: https://gateway.pinata.cloud)
"""

from __future__ import annotations

import base64
import io
import json
import os
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

import requests

from . import IPFSError

# ─── Constants ────────────────────────────────────────────────────────────────

DEFAULT_GATEWAY = "https://gateway.pinata.cloud"
PINATA_API = "https://api.pinata.cloud"

# ─── Exceptions ────────────────────────────────────────────────────────────────

class PinataUploadError(IPFSError):
    """Pinata API returned an error during upload."""
    pass


class CIDNotFoundError(IPFSError):
    """Content not found on IPFS (not pinned or expired)."""
    pass


# ─── Data types ───────────────────────────────────────────────────────────────

@dataclass
class IPFSMetadata:
    """
    Metadata stored alongside the encrypted blob on IPFS.
    Allows fetching agents to reconstruct the full MemoryEvent
    without needing on-chain data for everything.
    """
    agent_id: str
    sequence: int
    event_type: str
    content_hash: str               # sha256 of plaintext
    prior_hash: str                 # chain link
    encrypted_blob_cid: str         # CID of the encrypted blob itself
    enclave_id: str
    key_fingerprint: str            # sha256 of encryption key (first 16 chars)
    memory_hash: str                # sha256(content_hash + prior_hash)
    created_at: int = field(default_factory=lambda: int(time.time()))
    version: str = "1.0"


@dataclass
class IPFSUploadResult:
    """Result of uploading an encrypted memory blob to IPFS."""
    blob_cid: str                   # CID of the encrypted blob
    metadata_cid: str               # CID of the metadata JSON
    size_bytes: int                 # Total bytes uploaded
    pinned_at: int                  # Unix timestamp


# ─── IPFS Storage ─────────────────────────────────────────────────────────────

class IPFSStorage:
    """
    Encrypted memory blob storage via Pinata IPFS.

    Uploads two objects per memory event:
    1. The encrypted blob itself (named: `blob/{agent_id}/{sequence}.enc`)
    2. A metadata JSON file (named: `meta/{agent_id}/{sequence}.json`)

    Only the CIDs are needed on-chain — everything else lives on IPFS.

    For resilience in production: use multiple pinning services
    (Pinata + web3.storage or nft.storage) to avoid single points of failure.
    """

    def __init__(
        self,
        pinata_jwt: Optional[str] = None,
        pinata_gateway: Optional[str] = None,
        ipfs_gateway: Optional[str] = None,
    ):
        self.pinata_jwt = pinata_jwt or os.environ.get("PINATA_JWT", "")
        self.pinata_gateway = pinata_gateway or os.environ.get("PINATA_GATEWAY", "")
        self.ipfs_gateway = ipfs_gateway or os.environ.get(
            "IPFS_GATEWAY", DEFAULT_GATEWAY
        )
        self._session = requests.Session()
        self._session.headers.update({
            "User-Agent": "AgentMemoryProtocol/1.0",
        })

    # ─── Upload ─────────────────────────────────────────────────────────────

    def upload_encrypted_blob(
        self,
        encrypted_blob: bytes,
        agent_id: str,
        sequence: int,
        metadata: IPFSMetadata,
    ) -> IPFSUploadResult:
        """
        Upload an encrypted memory blob and its metadata to IPFS via Pinata.

        Steps:
          1. Upload the encrypted blob as a file
          2. Upload the metadata JSON
          3. Return both CIDs

        Args:
            encrypted_blob : AES-256-GCM ciphertext (nonce prepended)
            agent_id       : Agent's on-chain pubkey string
            sequence       : Memory event sequence number
            metadata       : IPFSMetadata for this event

        Returns:
            IPFSUploadResult with blob_cid, metadata_cid, size_bytes, pinned_at

        Raises:
            PinataUploadError if the Pinata API call fails
        """
        if not self.pinata_jwt:
            raise IPFSError(
                "PINATA_JWT not set. "
                "Get a free API key at https://pinata.cloud"
            )

        # ── 1. Upload the encrypted blob ──────────────────────────────────────
        blob_name = f"blob/{agent_id}/{sequence}.enc"
        blob_cid = self._pinata_pin(encrypted_blob, blob_name)
        metadata.encrypted_blob_cid = blob_cid

        # ── 2. Upload the metadata JSON ───────────────────────────────────────
        metadata_bytes = json.dumps(metadata.__dict__, indent=2).encode()
        meta_name = f"meta/{agent_id}/{sequence}.json"
        metadata_cid = self._pinata_pin(metadata_bytes, meta_name)

        total_size = len(encrypted_blob) + len(metadata_bytes)

        return IPFSUploadResult(
            blob_cid=blob_cid,
            metadata_cid=metadata_cid,
            size_bytes=total_size,
            pinned_at=int(time.time()),
        )

    def _pinata_pin(self, data: bytes, filename: str) -> str:
        """Pin a blob to Pinata IPFS and return its CID."""
        if isinstance(data, str):
            data = data.encode()

        files = {
            "file": (filename, io.BytesIO(data), "application/octet-stream"),
        }
        payload = {
            "pinataMetadata": {
                "name": filename,
                "keyvalues": {
                    "app": "agent-memory-protocol",
                    "filename": filename,
                },
            },
            "pinataOptions": {
                "cidVersion": 1,     # CIDv1 for content addressing
            },
        }

        headers = {
            "Authorization": f"Bearer {self.pinata_jwt}",
        }

        try:
            resp = self._session.post(
                f"{PINATA_API}/pinning/pinFileToIPFS",
                files=files,
                data={"pinataMetadata": json.dumps(payload["pinataMetadata"]),
                      "pinataOptions": json.dumps(payload["pinataOptions"])},
                headers=headers,
                timeout=60,
            )
        except requests.RequestException as e:
            raise PinataUploadError(f"Network error during Pinata upload: {e}") from e

        if resp.status_code not in (200, 201):
            raise PinataUploadError(
                f"Pinata API error {resp.status_code}: {resp.text}"
            )

        body = resp.json()
        cid = body.get("IpfsHash") or body.get("ipfsHash")
        if not cid:
            raise PinataUploadError(f"Pinata returned no CID: {body}")
        return cid

    # ─── Download ────────────────────────────────────────────────────────────

    def fetch_encrypted_blob(self, cid: str) -> bytes:
        """
        Fetch an encrypted memory blob from IPFS.

        Tries the Pinata gateway first (authenticated), then falls back
        to the public IPFS gateway.

        Args:
            cid : IPFS CID to fetch

        Returns:
            Raw bytes of the encrypted blob

        Raises:
            CIDNotFoundError if the content is not available on IPFS
        """
        errors = []

        # Try Pinata gateway (authenticated, more reliable)
        if self.pinata_gateway:
            gateways = [self.pinata_gateway]
        else:
            gateways = [
                f"{self.ipfs_gateway}/ipfs/{cid}",
                f"https://cloudflare-ipfs.com/ipfs/{cid}",
                f"https://ipfs.io/ipfs/{cid}",
            ]

        for gateway_url in gateways:
            try:
                resp = self._session.get(
                    gateway_url,
                    timeout=30,
                    headers={"User-Agent": "AgentMemoryProtocol/1.0"},
                )
                if resp.status_code == 200:
                    return resp.content
                elif resp.status_code == 404:
                    errors.append(f"404 on {gateway_url}")
                    continue
                else:
                    errors.append(f"{resp.status_code} on {gateway_url}")
            except requests.RequestException as e:
                errors.append(f"Error on {gateway_url}: {e}")

        raise CIDNotFoundError(
            f"Content not found for CID {cid}. "
            f"Tried: {[g for g in (gateways if self.pinata_gateway else gateways[1:])]}. "
            f"Errors: {errors}"
        )

    def fetch_metadata(self, cid: str) -> IPFSMetadata:
        """Fetch and parse IPFSMetadata from a metadata CID."""
        data = self.fetch_encrypted_blob(cid)
        meta_dict = json.loads(data)
        return IPFSMetadata(**meta_dict)

    # ─── Pinning management ─────────────────────────────────────────────────

    def list_pins(self, agent_id: Optional[str] = None, limit: int = 100) -> list[dict]:
        """
        List pinned CIDs from Pinata.

        Optionally filter by agent_id (via metadata keyvalues).
        """
        if not self.pinata_jwt:
            raise IPFSError("PINATA_JWT not set")

        headers = {"Authorization": f"Bearer {self.pinata_jwt}"}
        params = {"status": "pinned", "pageLimit": limit}
        if agent_id:
            params["metadata[keyvalues][app]]"] = "agent-memory-protocol"

        resp = self._session.get(
            f"{PINATA_API}/pinning/pinJobs",
            headers=headers,
            params=params,
            timeout=30,
        )
        if resp.status_code != 200:
            raise IPFSError(f"Pinata list error {resp.status_code}: {resp.text}")
        return resp.json().get("rows", [])

    def remove_pin(self, cid: str) -> bool:
        """Remove/unpin a CID from Pinata."""
        if not self.pinata_jwt:
            raise IPFSError("PINATA_JWT not set")

        headers = {
            "Authorization": f"Bearer {self.pinata_jwt}",
            "Content-Type": "application/json",
        }
        resp = self._session.delete(
            f"{PINATA_API}/pinning/unpin/{cid}",
            headers=headers,
            timeout=30,
        )
        return resp.status_code in (200, 202, 204)


# ─── Local fallback storage ──────────────────────────────────────────────────

class LocalStorage:
    """
    Local filesystem fallback when IPFS is unavailable.

    Stores encrypted blobs in:
      {storage_dir}/blob/{agent_id}/{sequence}.enc
      {storage_dir}/meta/{agent_id}/{sequence}.json

    NOT recommended for production — used only when PINATA_JWT is not configured.
    """

    def __init__(self, storage_dir: str = "./ipfs_storage"):
        self.storage_dir = Path(storage_dir)
        self.blob_dir = self.storage_dir / "blob"
        self.meta_dir = self.storage_dir / "meta"

    def upload_encrypted_blob(
        self,
        encrypted_blob: bytes,
        agent_id: str,
        sequence: int,
        metadata: IPFSMetadata,
    ) -> IPFSUploadResult:
        blob_path = self.blob_dir / agent_id / f"{sequence}.enc"
        meta_path = self.meta_dir / agent_id / f"{sequence}.json"

        blob_path.parent.mkdir(parents=True, exist_ok=True)
        blob_path.write_bytes(encrypted_blob)

        meta_path.parent.mkdir(parents=True, exist_ok=True)
        meta_path.write_text(json.dumps(metadata.__dict__, indent=2))

        return IPFSUploadResult(
            blob_cid=f"local:{blob_path.relative_to(self.storage_dir)}",
            metadata_cid=f"local:{meta_path.relative_to(self.storage_dir)}",
            size_bytes=len(encrypted_blob),
            pinned_at=int(time.time()),
        )

    def fetch_encrypted_blob(self, cid: str) -> bytes:
        if cid.startswith("local:"):
            path = self.storage_dir / cid[len("local:"):]
            if path.exists():
                return path.read_bytes()
        raise CIDNotFoundError(f"LocalStorage: CID not found: {cid}")

    def fetch_metadata(self, cid: str) -> IPFSMetadata:
        data = self.fetch_encrypted_blob(cid)
        return IPFSMetadata(**json.loads(data))
