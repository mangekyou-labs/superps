use anchor_lang::prelude::*;

// Conservative account sizes — generous for MVP, avoids InitSpace complexity
const SZ: usize = 8; // multiplier for String fields

#[account]
pub struct Config {
    pub authority: Pubkey,
    pub oracle: Pubkey,
    pub fee_treasury: Pubkey,
    pub is_signer: bool,
    // Expected TEE enclave identity. Attestations must come from this enclave.
    // Prevents compromised oracle from running fake enclave with different identity.
    pub enclave_id: Pubkey,  // default Pubkey = no enclave enforcement (MVP backward compat)
    // Per-inference fee in lamports. Set once at initialize_config, readable by anyone.
    pub inference_fee: u64,
}

impl Config {
    pub const INIT_SPACE: usize = 4 + 32 + 32 + 32 + 1 + 32 + 8; // +8 for inference_fee
}

#[account]
pub struct Agent {
    pub owner: Pubkey,
    pub name: String,
    pub bump: u8,
    pub memory_count: u64,
    pub inference_count: u64,
    pub registered_at: i64,
}

impl Agent {
    pub const INIT_SPACE: usize = 4 + 32 + (4 + 64 * SZ) + 1 + 8 + 8 + 8;
}

#[account]
pub struct MemoryEvent {
    pub agent: Pubkey,
    pub sequence: u64,        // Monotonic counter — proves ordering, enables retrieval
    pub event_type: String,   // "episodic" | "context" | "result"
    pub content_hash: String,  // SHA256 of off-chain content — verifiable provenance
    pub prior_hash: String,   // Chain link: sha256 of previous MemoryEvent's content_hash
    // ipfs_cid is the CID of the encrypted blob stored on IPFS.
    // Verifiers: sha256(cid|content_hash|prior_hash|nonce) must equal report_data.
    pub ipfs_cid: String,
    // report_data from the TEE attestation quote: sha256(cid|content_hash|prior_hash|nonce).
    // This is the binding field — proves the CID + hashes came from the TEE.
    pub report_data: String,
    // enclave_id is the enclave identity from the attestation quote (mr_enclave / MRTD).
    // Verified against Config.enclave_id if not Pubkey::default().
    pub enclave_id: String,
    // raw_quote is the raw TDX/SGX attestation quote bytes (hex).
    // Verifiers can decode and verify the hardware signature independently.
    pub raw_quote: String,
    pub slot: u64,
    pub timestamp: i64,
    pub bump: u8,
}

impl MemoryEvent {
    // INIT_SPACE = 4 + 32 + 8
    //   + (4 + 128*8)   event_type   = 1028
    //   + (4 + 64*8)    content_hash = 516
    //   + (4 + 64*8)    prior_hash   = 516
    //   + (4 + 64*8)    ipfs_cid     = 516  (CIDv1 ≈ 59 chars, over-allocate 64)
    //   + (4 + 64*8)    report_data  = 516  (sha256 hex = 64 bytes)
    //   + (4 + 64*8)    enclave_id   = 516  (sha256 hex = 64 bytes)
    //   + (4 + 512*8)   raw_quote    = 4100 (TDX quote ≈ 4KB hex)
    //   + 8 + 8 + 1
    pub const INIT_SPACE: usize =
        4 + 32 + 8
        + (4 + 128 * 8)
        + (4 + 64 * 8)
        + (4 + 64 * 8)
        + (4 + 64 * 8)        // ipfs_cid
        + (4 + 64 * 8)        // report_data
        + (4 + 64 * 8)        // enclave_id
        + (4 + 512 * 8)       // raw_quote
        + 8 + 8 + 1;
}

#[account]
pub struct InferenceResult {
    pub agent: Pubkey,
    pub request: Pubkey,
    pub request_id: u64,
    // NOTE: prompt is intentionally omitted here.
    // request_inference sends a prompt but it's consumed by the oracle off-chain.
    // The on-chain InferenceResult does not store the prompt — it's not needed for settlement.
    pub result: String,
    pub attestation_hash: String,
    pub memory_hash: String,
    pub slot: u64,
    pub timestamp: i64,
    pub bump: u8,
}

impl InferenceResult {
    pub const INIT_SPACE: usize =
        4 + 32 + 32 + 8 + (4 + 256 * SZ) + (4 + 256 * SZ) + (4 + 256 * SZ) + 8 + 8 + 1;
}

#[account]
pub struct InferenceRequest {
    pub agent: Pubkey,
    pub requester: Pubkey,
    pub request_id: u64,
    pub prompt: String,
    pub prompt_hash: [u8; 32],
    pub memory_slot: u64,
    // 0 = pending, 1 = fulfilled
    pub status: u8,
    pub result_pubkey: Pubkey,
    pub created_at: i64,
    pub processed_at: i64,
    pub bump: u8,
}

impl InferenceRequest {
    pub const STATUS_PENDING: u8 = 0;
    pub const STATUS_FULFILLED: u8 = 1;
    pub const INIT_SPACE: usize =
        4 + 32 + 32 + 8 + (4 + 256 * SZ) + 32 + 8 + 1 + 32 + 8 + 8 + 1;
}

#[account]
pub struct Arena {
    pub creator: Pubkey,
    pub name: String,
    pub entrance_fee: u64,
    pub participant_a: Pubkey,
    pub participant_a_owner: Pubkey,
    pub participant_b: Pubkey,
    pub participant_b_owner: Pubkey,
    pub status: String,
    pub winner: Pubkey,
    pub seed: Pubkey,      // P1 fix: use Pubkey instead of String (saves ~44 bytes)
    pub created_at: i64,
    pub resolved_at: i64,
    pub bump: u8,
}

impl Arena {
    // Conservative sizing for MVP:
    // creator + two participant PDAs + two payout owners + winner + seed pubkey
    // plus name/status strings and timestamps.
    // We conservatively over-allocate here. Real optimization: exact field measurement.
    pub const INIT_SPACE: usize =
        4
        + 32
        + (4 + 64 * SZ)
        + 8
        + 32
        + 32
        + 32
        + 32
        + (4 + 128 * SZ)
        + 32
        + 32
        + 8
        + 8
        + 1;
}
