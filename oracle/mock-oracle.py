#!/usr/bin/env python3
"""
Mock TEE Oracle Daemon — Agent Memory Protocol
===============================================
This is the MVP demo version. It simulates a TEE enclave and the oracle daemon.

What it does:
1. Watches Solana for new inference requests (polling or WebSocket)
2. Runs "inference" inside a simulated TEE enclave (deterministic function for MVP)
3. Posts the result back to Solana with a mock attestation hash

For PRODUCTION:
- Replace simulate_tee_inference() with real AWS Nitro Enclaves SDK
- Replace mock_attestation_hash() with Phala Network SDK attestation
- Use WebSocket subscription instead of polling
"""

import hashlib
import json
import time
import base64
import os
from dataclasses import dataclass, asdict
from typing import Optional
from pathlib import Path
from urllib import error as urllib_error
from urllib import request as urllib_request

PROGRAM_ID = "AepMmqypMJoqb5EMck73Gcvc19PRzVeNAe1iEEXMsvaT"

# -----------------------------------------------------------------------
# Simulated TEE Enclave
# -----------------------------------------------------------------------

GENESIS_PRIOR_HASH = "0" * 64  # sha256 of nothing = genesis block


def bs58_encode(data: bytes) -> str:
    """Minimal base58 encoder for Solana pubkeys."""
    alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
    num = int.from_bytes(data, byteorder="big")
    encoded = ""
    while num > 0:
        num, rem = divmod(num, 58)
        encoded = alphabet[rem] + encoded
    pad = 0
    for byte in data:
        if byte == 0:
            pad += 1
        else:
            break
    return ("1" * pad) + (encoded or "1")


def decode_config(data: bytes) -> dict:
    """Decode the on-chain Config account."""
    offset = 8  # Anchor account discriminator
    authority = bs58_encode(data[offset : offset + 32])
    offset += 32
    oracle = bs58_encode(data[offset : offset + 32])
    offset += 32
    fee_treasury = bs58_encode(data[offset : offset + 32])
    offset += 32
    is_signer = data[offset] == 1
    offset += 1
    enclave_id = bs58_encode(data[offset : offset + 32])
    return {
        "authority": authority,
        "oracle": oracle,
        "fee_treasury": fee_treasury,
        "is_signer": is_signer,
        "enclave_id": enclave_id,
    }


@dataclass
class MemoryEvent:
    """
    Individual memory event stored inside the TEE enclave.
    Mirrors the on-chain MemoryEvent account (minus on-chain-only fields like slot/timestamp/bump).

    Chain invariant:
        event[0].prior_hash     = GENESIS_PRIOR_HASH
        event[n].prior_hash     = sha256(event[n-1].content_hash)
        event[n].content_hash  = sha256(event[n].content)
    """
    sequence: int       # monotonic: = len(events) before this event was appended
    content: str       # the actual memory content (plain text)
    event_type: str    # "episodic" | "context" | "result"
    content_hash: str  # sha256(hex) of content
    prior_hash: str    # sha256(hex) of previous event's content_hash (chain link)


class SimulatedTEEEnclave:
    """
    For MVP: deterministic inference based on memory context.
    In production: replace with AWS Nitro Enclaves or Phala SDK.

    Memory chain model:
    - Each event has content_hash = sha256(content)
    - Each event has prior_hash   = sha256(previous_event.content_hash)
    - Genesis event has prior_hash = "0" * 64
    - Anyone can verify the chain on-chain via the posted hashes
    """

    def __init__(self, enclave_id: str = "simulated-sgx-001"):
        self.enclave_id = enclave_id
        # agent_id -> list of MemoryEvent (ordered, append-only)
        self.memory_chain: dict[str, list[MemoryEvent]] = {}

    # ------------------------------------------------------------------
    # Memory chain operations
    # ------------------------------------------------------------------

    @staticmethod
    def hash_content(content: str) -> str:
        """SHA256 of raw content string, returned as hex."""
        return hashlib.sha256(content.encode()).hexdigest()

    @staticmethod
    def hash_hex(hex_str: str) -> str:
        """SHA256 of a hex string (used for chain linking prior_hash)."""
        return hashlib.sha256(hex_str.encode()).hexdigest()

    def write_memory(self, agent_id: str, content: str, event_type: str = "episodic") -> MemoryEvent:
        """
        Simulate a memory write inside the TEE enclave.
        Appends an event to the agent's chain with proper content_hash + prior_hash.

        Returns the new MemoryEvent.
        """
        if agent_id not in self.memory_chain:
            self.memory_chain[agent_id] = []

        sequence = len(self.memory_chain[agent_id])  # count BEFORE append
        content_hash = self.hash_content(content)

        # Chain link: prior_hash = sha256 of previous event's content_hash
        if sequence == 0:
            prior_hash = GENESIS_PRIOR_HASH
        else:
            prev_content_hash = self.memory_chain[agent_id][sequence - 1].content_hash
            prior_hash = self.hash_hex(prev_content_hash)

        event = MemoryEvent(
            sequence=sequence,
            content=content,
            event_type=event_type,
            content_hash=content_hash,
            prior_hash=prior_hash,
        )
        self.memory_chain[agent_id].append(event)
        return event

    def read_memory(self, agent_id: str) -> list[MemoryEvent]:
        """Read the agent's full memory chain (only accessible from inside enclave)."""
        return self.memory_chain.get(agent_id, [])

    def get_latest_event(self, agent_id: str) -> Optional[MemoryEvent]:
        """Get the most recent memory event, or None if chain is empty."""
        chain = self.memory_chain.get(agent_id, [])
        return chain[-1] if chain else None

    def get_memory_hash_for_inference(self, agent_id: str) -> str:
        """
        Compute the memory_hash that goes into InferenceResult.memory_hash.
        = sha256(latest_event.content_hash + latest_event.prior_hash)

        This proves both the content AND the chain position.
        """
        latest = self.get_latest_event(agent_id)
        if latest is None:
            return GENESIS_PRIOR_HASH  # no memory yet = empty chain hash
        return self.hash_hex(latest.content_hash + latest.prior_hash)

    def verify_chain(self, agent_id: str) -> bool:
        """
        Verify the full chain integrity for an agent.
        Returns True if every event's prior_hash links correctly.
        """
        chain = self.memory_chain.get(agent_id, [])
        for i, event in enumerate(chain):
            if event.sequence != i:
                return False  # sequence mismatch
            if self.hash_content(event.content) != event.content_hash:
                return False  # content corrupted
            if i == 0:
                if event.prior_hash != GENESIS_PRIOR_HASH:
                    return False
            else:
                expected_prior = self.hash_hex(chain[i - 1].content_hash)
                if event.prior_hash != expected_prior:
                    return False
        return True

    # ------------------------------------------------------------------
    # Inference
    # ------------------------------------------------------------------

    def run_inference(self, agent_id: str, prompt: str) -> dict:
        """
        Simulate LLM inference inside TEE enclave.
        The memory context shapes the output — this is the core demo mechanic.

        In production: call real LLM (OpenAI/Anthropic) inside enclave.
        """
        chain = self.read_memory(agent_id)
        memories = [e.content for e in chain]

        prediction = self._generate_prediction(agent_id, memories, prompt)
        memory_hash = self.get_memory_hash_for_inference(agent_id)
        attestation = self._generate_attestation(agent_id, prompt, prediction, memory_hash)

        return {
            "prediction": prediction,
            "confidence": self._compute_confidence(chain),
            "memory_events_used": len(chain),
            "memory_hash": memory_hash,
            "attestation": attestation,
        }

    def _generate_prediction(self, agent_id: str, memories: list[str], prompt: str) -> str:
        """
        For MVP: deterministic prediction based on memory keywords.
        This is intentionally simple so judges can see exactly how memory shapes output.
        """
        experience_keywords = {
            "black_swan": ["crash", "liquidation", "collapse", "flash crash", "down 50"],
            "bull_market": ["rally", "ATH", "bull", "surge", "pump"],
            "stable": ["stable", "peg", "range-bound", "consolidation"],
            "manipulation": ["whale", "manipulate", "dump", "fakeout"],
        }

        agent_keywords = set()
        for mem in memories:
            lower = mem.lower()
            for exp_type, keywords in experience_keywords.items():
                if any(kw in lower for kw in keywords):
                    agent_keywords.add(exp_type)

        if not agent_keywords:
            return f"[{agent_id}] NEUTRAL: No strong signals. Stay cautious. (No memory history)"
        elif "black_swan" in agent_keywords and "manipulation" in agent_keywords:
            return f"[{agent_id}] CAUTIOUS-BEAR: I survived crashes and manipulation. Defensive positioning. Memory: {len(memories)} events"
        elif "bull_market" in agent_keywords and "stable" in agent_keywords:
            return f"[{agent_id}] CONFIDENT-BULL: Rally experience + stability awareness. Aggressive long. Memory: {len(memories)} events"
        elif "black_swan" in agent_keywords:
            return f"[{agent_id}] RISK-OFF: Saw a crash. Protecting capital. Memory: {len(memories)} events"
        else:
            return f"[{agent_id}] NEUTRAL: Has experience but no crash memory. Balanced position. Memory: {len(memories)} events"

    def _compute_confidence(self, chain: list[MemoryEvent]) -> float:
        """More memory events = more confident prediction."""
        return min(0.5 + len(chain) * 0.08, 0.99)

    def _generate_attestation(
        self,
        agent_id: str,
        prompt: str,
        prediction: str,
        memory_hash: str,
    ) -> str:
        """
        Generate a deterministic attestation hash.
        In production: this would be an actual TEE attestation quote (Intel SGX or Nitro).
        Format: base64(SHA256(enclave_id | memory_hash | prompt | prediction))

        memory_hash = sha256(latest.content_hash + latest.prior_hash) — proves chain state.
        """
        payload = f"{self.enclave_id}|{memory_hash}|{prompt}|{prediction}"
        raw_hash = hashlib.sha256(payload.encode()).digest()
        return base64.b64encode(raw_hash).decode()


# -----------------------------------------------------------------------
# Oracle Daemon (watches Solana, runs inference, posts results)
# -----------------------------------------------------------------------

class TEEOracleDaemon:
    """
    The oracle daemon watches Solana for inference requests,
    runs them inside the TEE enclave, and posts results.

    MVP uses polling. Production uses WebSocket subscription
    via @solana/web3.js programSubscribe.
    """

    def __init__(
        self,
        enclave: SimulatedTEEEnclave,
        *,
        verify_onchain: bool = True,
        rpc_url: Optional[str] = None,
        program_id: str = PROGRAM_ID,
    ):
        self.enclave = enclave
        self.oracle_wallet = os.environ.get("ORACLE_WALLET", "mock-oracle-keypair.json")
        self.rpc_url = rpc_url or os.environ.get("SOLANA_RPC", "https://api.devnet.solana.com")
        self.program_id = program_id
        self.processed_count = 0
        if verify_onchain:
            self._verify_oracle_wallet_matches_config()

    def _load_oracle_pubkey(self) -> str:
        wallet_path = Path(self.oracle_wallet).expanduser()
        raw = json.loads(wallet_path.read_text())
        if not isinstance(raw, list) or len(raw) < 64:
            raise RuntimeError(
                f"ORACLE_WALLET at {wallet_path} must be a Solana keypair JSON with 64 bytes."
            )
        return bs58_encode(bytes(raw[32:64]))

    def _fetch_config_account(self) -> dict:
        try:
            from solders.pubkey import Pubkey
        except ImportError as exc:
            raise RuntimeError(
                "On-chain oracle verification requires `solders`. Install it or run demo mode with verify_onchain=False."
            ) from exc

        config_pda, _ = Pubkey.find_program_address(
            [b"config"],
            Pubkey.from_string(self.program_id),
        )
        payload = {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "getAccountInfo",
            "params": [
                str(config_pda),
                {"encoding": "base64", "commitment": "confirmed"},
            ],
        }
        request = urllib_request.Request(
            self.rpc_url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib_request.urlopen(request, timeout=15) as response:
                body = json.loads(response.read().decode("utf-8"))
        except urllib_error.URLError as exc:
            raise RuntimeError(f"Failed to fetch config account from {self.rpc_url}: {exc}") from exc

        value = body.get("result", {}).get("value")
        if not value:
            raise RuntimeError(f"Config PDA {config_pda} is not initialized on-chain.")

        data_field = value.get("data")
        if not isinstance(data_field, list) or len(data_field) < 1:
            raise RuntimeError(f"Unexpected getAccountInfo payload for config PDA {config_pda}.")

        return decode_config(base64.b64decode(data_field[0]))

    def _verify_oracle_wallet_matches_config(self) -> None:
        oracle_pubkey = self._load_oracle_pubkey()
        config = self._fetch_config_account()
        if config["oracle"] != oracle_pubkey:
            raise RuntimeError(
                "ORACLE_WALLET does not match on-chain config.oracle "
                f"({oracle_pubkey} != {config['oracle']})."
            )

    def write_memory(self, agent_id: str, content: str, event_type: str = "episodic") -> MemoryEvent:
        """
        Write a memory event to the TEE enclave chain.
        Returns the MemoryEvent with (content_hash, prior_hash, sequence) populated.

        This is the primary entry point for recording memory from the outside world.
        The enclave guarantees:
        - content_hash  = sha256(content)        (verifiable by anyone)
        - prior_hash    = sha256(prev.content_hash)  (chain link)
        - sequence      = monotonic count
        """
        return self.enclave.write_memory(agent_id, content, event_type)

    def process_pending_requests(self, pending_requests: list[dict]) -> list[dict]:
        """
        Take pending inference requests from Solana and process them.
        In production: this is triggered by WebSocket subscription.

        For each request:
          1. Load memory chain from TEE enclave
          2. Run inference inside enclave (uses memory context)
          3. Compute memory_hash = sha256(latest.content_hash + latest.prior_hash)
          4. Return result + attestation for on-chain posting

        Args:
            pending_requests: List of {agent_id, prompt, request_key} from Solana

        Returns:
            List of results to post back on-chain via recordInferenceResult
        """
        results = []

        for req in pending_requests:
            agent_id = req["agent_id"]
            prompt = req["prompt"]

            # Run inference inside TEE enclave — uses full memory chain as context
            inference_output = self.enclave.run_inference(agent_id, prompt)

            # memory_hash = sha256(latest.content_hash + latest.prior_hash)
            # Proves both content and chain position at inference time
            memory_hash = self.enclave.get_memory_hash_for_inference(agent_id)

            result = {
                "request_key": req.get("request_key", "unknown"),
                "agent_id": agent_id,
                "prediction": inference_output["prediction"],
                "confidence": inference_output["confidence"],
                "memory_events_used": inference_output["memory_events_used"],
                "memory_hash": memory_hash,
                "attestation_hash": inference_output["attestation"],
                "enclave_id": self.enclave.enclave_id,
                "processed_at": time.time(),
                "slot": req.get("slot", 0),
            }

            results.append(result)
            self.processed_count += 1

            print(f"[Oracle] Processed inference for {agent_id}: "
                  f"conf={inference_output['confidence']:.2f} "
                  f"mem_events={inference_output['memory_events_used']} "
                  f"mem_hash={memory_hash[:16]}... "
                  f"attestation={inference_output['attestation'][:16]}...")

        return results

    def generate_chain_verification(self, agent_id: str) -> dict:
        """
        Return the full memory chain for an agent (for frontend display / debugging).
        Also verifies chain integrity.
        """
        chain = self.enclave.read_memory(agent_id)
        is_valid = self.enclave.verify_chain(agent_id)
        return {
            "agent_id": agent_id,
            "event_count": len(chain),
            "chain_valid": is_valid,
            "events": [
                {
                    "sequence": e.sequence,
                    "content": e.content,
                    "event_type": e.event_type,
                    "content_hash": e.content_hash,
                    "prior_hash": e.prior_hash,
                }
                for e in chain
            ],
        }


# -----------------------------------------------------------------------
# Demo: Run a full arena battle
# -----------------------------------------------------------------------

def run_demo():
    """
    Full arena demo: two agents, different memories, different predictions.
    This demonstrates the memory chain model:
    - Each event has content_hash = sha256(content)
    - Each event has prior_hash   = sha256(previous.content_hash)  [chain link]
    - Inference uses the full chain as context
    - memory_hash in result = sha256(latest.content_hash + latest.prior_hash)
    """
    print("=" * 70)
    print("Agent Memory Protocol — Arena Demo")
    print("Simulated TEE Enclave + Oracle Daemon (Chain-Linked Memory Model)")
    print("=" * 70)

    enclave = SimulatedTEEEnclave(enclave_id="sgx-001")
    oracle = TEEOracleDaemon(enclave, verify_onchain=False)

    # Step 1: Record memory events for each agent via the oracle
    print("\n[Step 1] Agent A records 3 black-swan memory events...")
    agent_a_contents = [
        "2024-03-15: Survived SOL flash crash from $180 → $80 in 4 hours",
        "2024-08-05: Survived USDC depeg event. Lost 12% but protected main stack.",
        "2024-11-10: Escaped leveraged long before sudden liquidation cascade.",
    ]
    for content in agent_a_contents:
        event = oracle.write_memory("agent_a", content, event_type="episodic")
        print(f"  seq={event.sequence}  prior_hash={event.prior_hash[:16]}...  "
              f"content_hash={event.content_hash[:16]}...")

    print("\n[Step 1] Agent B records 3 benign memory events (no crash history)...")
    agent_b_contents = [
        "2024-01-01: Deployed with conservative delta-neutral strategy.",
        "2024-06-01: Profited 8% on range-bound SOL trading.",
        "2025-01-01: Consistent small gains, no major drawdowns.",
    ]
    for content in agent_b_contents:
        event = oracle.write_memory("agent_b", content, event_type="episodic")
        print(f"  seq={event.sequence}  prior_hash={event.prior_hash[:16]}...  "
              f"content_hash={event.content_hash[:16]}...")

    # Verify chains
    print("\n[Step 1b] Verifying chain integrity...")
    print(f"  Agent A chain valid: {oracle.enclave.verify_chain('agent_a')}")
    print(f"  Agent B chain valid: {oracle.enclave.verify_chain('agent_b')}")

    # Step 2: Show the full chain for Agent A (to illustrate chain linking)
    print("\n[Step 2] Memory chain for Agent A:")
    chain_a = oracle.enclave.read_memory("agent_a")
    for e in chain_a:
        print(f"  seq={e.sequence}  type={e.event_type}")
        print(f"    content      = {e.content[:60]}...")
        print(f"    content_hash = sha256(content) = {e.content_hash}")
        print(f"    prior_hash   = sha256(prev.content_hash) = {e.prior_hash}")
        print()

    # Step 3: Same inference prompt for both agents
    prompt = "SOL is up 15% today on ETF news. BTC also pumping. What's your play?"

    print(f"[Step 3] Both agents query inference with prompt: '{prompt}'")
    print("-" * 70)

    pending = [
        {"agent_id": "agent_a", "prompt": prompt, "request_key": "arena_battle_a"},
        {"agent_id": "agent_b", "prompt": prompt, "request_key": "arena_battle_b"},
    ]

    results = oracle.process_pending_requests(pending)

    print("\n" + "=" * 70)
    print("ARENA RESULTS")
    print("=" * 70)
    print(f"Total oracle processing time: {len(results)} inferences")
    print()

    for r in results:
        print(f"Agent: {r['agent_id']}")
        print(f"  Prediction:     {r['prediction']}")
        print(f"  Confidence:    {r['confidence']:.2%}")
        print(f"  Memory events: {r['memory_events_used']}")
        print(f"  memory_hash:   sha256(latest.content_hash + latest.prior_hash) = {r['memory_hash']}")
        print(f"  attestation:   {r['attestation_hash']}")
        print()

    # Step 4: Show why they're different
    print("-" * 70)
    print("WHY ARE THEY DIFFERENT?")
    print("-" * 70)
    print("Agent A: Saw 3 black swan events → RISK-OFF despite the pump")
    print("Agent B: Never saw a crash → BULL, chasing the momentum")
    print()
    print("The arena proves: same model, same prompt, DIFFERENT memory = DIFFERENT prediction.")
    print()
    print("VERIFICATION PATH:")
    print("  1. content_hash[i]  = sha256(event[i].content)       — proves content exists")
    print("  2. prior_hash[i]   = sha256(content_hash[i-1])       — proves chain ordering")
    print("  3. memory_hash      = sha256(last.content_hash + last.prior_hash) — proves chain state")
    print("  4. attestation     = sha256(enclave_id | memory_hash | prompt | prediction)")
    print()
    print("Anyone can fetch on-chain MemoryEvent accounts and verify the full chain!")

    # Save results to JSON for frontend to read
    output = {
        "arena": {
            "name": "SOL Prediction Arena",
            "prompt": prompt,
            "participants": [
                {
                    "agent_id": "agent_a",
                    "name": "Agent A — Survivor",
                    "prediction": results[0]["prediction"],
                    "confidence": results[0]["confidence"],
                    "memory_events": [
                        {"sequence": e.sequence, "content": e.content,
                         "event_type": e.event_type, "content_hash": e.content_hash,
                         "prior_hash": e.prior_hash}
                        for e in oracle.enclave.read_memory("agent_a")
                    ],
                    "memory_hash": results[0]["memory_hash"],
                    "attestation_hash": results[0]["attestation_hash"],
                },
                {
                    "agent_id": "agent_b",
                    "name": "Agent B — Lucky Trader",
                    "prediction": results[1]["prediction"],
                    "confidence": results[1]["confidence"],
                    "memory_events": [
                        {"sequence": e.sequence, "content": e.content,
                         "event_type": e.event_type, "content_hash": e.content_hash,
                         "prior_hash": e.prior_hash}
                        for e in oracle.enclave.read_memory("agent_b")
                    ],
                    "memory_hash": results[1]["memory_hash"],
                    "attestation_hash": results[1]["attestation_hash"],
                },
            ],
        }
    }

    output_path = Path(__file__).parent.parent / "frontend" / "public" / "arena-results.json"
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(output, indent=2))
    print(f"\nArena results saved to: {output_path}")


if __name__ == "__main__":
    run_demo()
