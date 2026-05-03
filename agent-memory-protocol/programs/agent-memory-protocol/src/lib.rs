use anchor_lang::prelude::*;
use anchor_lang::solana_program::hash;
use bs58;

pub mod state;

declare_id!("AepMmqypMJoqb5EMck73Gcvc19PRzVeNAe1iEEXMsvaT");

// ---------------------------------------------------------------------------
// Error codes
// ---------------------------------------------------------------------------

#[error_code]
pub enum ErrorCode {
    #[msg("Unauthorized: Oracle signature required")]
    UnauthorizedOracle,
    #[msg("Treasury does not match protocol config")]
    InvalidTreasury,
    #[msg("Arena is full")]
    ArenaFull,
    #[msg("Arena is not active")]
    ArenaNotActive,
    #[msg("Winner must be a registered arena participant")]
    InvalidWinner,
    #[msg("Account is already initialized")]
    AlreadyInitialized,
    #[msg("Winner account cannot be the arena itself")]
    SelfTransfer,
    #[msg("memory_slot must match agent's current memory_count")]
    InvalidMemorySlot,
    #[msg("Inference request has already been fulfilled")]
    InferenceAlreadyProcessed,
    #[msg("Inference request does not match the target agent")]
    InvalidInferenceRequest,
    #[msg("Winner payout account does not match the registered participant owner")]
    InvalidWinnerAccount,
}

// ---------------------------------------------------------------------------
// Instruction handlers
// ---------------------------------------------------------------------------

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(init, payer = authority, space = state::Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, state::Config>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ResetConfig<'info> {
    #[account(mut)]
    pub config: Account<'info, state::Config>,
    /// Must be the current config authority — prevents arbitrary reset
    #[account(signer)]
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct RegisterAgent<'info> {
    #[account(init, payer = owner, space = state::Agent::INIT_SPACE, seeds = [b"agent", owner.key().as_ref()], bump)]
    pub agent: Account<'info, state::Agent>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RecordMemoryAttestation<'info> {
    #[account(mut)]
    pub agent: Account<'info, state::Agent>,
    #[account(init, payer = payer, space = state::MemoryEvent::INIT_SPACE, seeds = [b"memory", agent.key().as_ref(), &agent.memory_count.to_le_bytes()], bump)]
    pub memory_event: Account<'info, state::MemoryEvent>,
    /// Attestation signer must match the configured oracle pubkey
    #[account(signer)]
    pub attestation_signer: Signer<'info>,
    #[account(seeds = [b"config"], bump)]
    pub config_account: Account<'info, state::Config>,
    /// Payer funds the memory_event account — must be a funded system account, not necessarily a signer
    #[account(mut)]
    pub payer: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RequestInference<'info> {
    #[account(mut)]
    pub agent: Account<'info, state::Agent>,
    #[account(
        init,
        payer = user,
        space = state::InferenceRequest::INIT_SPACE,
        seeds = [b"request", agent.key().as_ref(), &(agent.inference_count + 1).to_le_bytes()],
        bump
    )]
    pub inference_request: Account<'info, state::InferenceRequest>,
    /// P0 fix: user must be the agent owner — prevents anyone from incrementing an agent's inference counter
    #[account(signer, address = agent.owner)]
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [b"config"], bump)]
    pub config_account: Account<'info, state::Config>,
    #[account(mut, address = config_account.fee_treasury @ ErrorCode::InvalidTreasury)]
    pub treasury: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RecordInferenceResult<'info> {
    pub agent: Account<'info, state::Agent>,
    #[account(
        mut,
        seeds = [b"request", agent.key().as_ref(), &inference_request.request_id.to_le_bytes()],
        bump = inference_request.bump,
        constraint = inference_request.agent == agent.key() @ ErrorCode::InvalidInferenceRequest,
        constraint = inference_request.status == state::InferenceRequest::STATUS_PENDING @ ErrorCode::InferenceAlreadyProcessed,
    )]
    pub inference_request: Account<'info, state::InferenceRequest>,
    #[account(
        init,
        payer = payer,
        space = state::InferenceResult::INIT_SPACE,
        seeds = [b"inference", agent.key().as_ref(), &inference_request.request_id.to_le_bytes()],
        bump
    )]
    pub inference_result: Account<'info, state::InferenceResult>,
    /// Oracle signing key — must match the oracle configured in Config
    #[account(signer)]
    pub oracle_signer: Signer<'info>,
    #[account(seeds = [b"config"], bump)]
    pub config_account: Account<'info, state::Config>,
    /// Payer funds the inference_result account
    #[account(mut)]
    pub payer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CreateArena<'info> {
    #[account(init, payer = creator, space = state::Arena::INIT_SPACE, seeds = [b"arena", creator.key().as_ref(), seed_account.key().as_ref()], bump)]
    pub arena: Account<'info, state::Arena>,
    #[account(mut)]
    pub seed_account: SystemAccount<'info>,
    #[account(mut)]
    pub creator: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RegisterArenaParticipant<'info> {
    #[account(mut)]
    pub arena: Account<'info, state::Arena>,
    #[account(mut)]
    pub agent: Account<'info, state::Agent>,
    /// P0 fix: participant signer must be the agent owner — prevents registering someone else's agent
    #[account(signer, address = agent.owner)]
    #[account(mut)]
    pub participant: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RecordBattleOutcome<'info> {
    /// P0 fix: must be marked signer so invoke_signed generates a real runtime signature.
    /// Without this, SystemProgram::transfer rejects the CPI because the `from` account
    /// lacks the signer flag in the compiled message — invoke_signed generates the signature
    /// but the SystemProgram checks is_signer before accepting it.
    #[account(mut, signer)]
    pub arena: Account<'info, state::Arena>,
    /// Oracle signer — must match the configured oracle pubkey (checked in handler via require_keys_eq!)
    #[account(signer)]
    pub oracle_signer: Signer<'info>,
    #[account(seeds = [b"config"], bump)]
    pub config_account: Account<'info, state::Config>,
    #[account(mut)]
    pub winner_account: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

// ---------------------------------------------------------------------------
// Program
// ---------------------------------------------------------------------------

#[program]
pub mod agent_memory_protocol {
    use super::*;

    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        oracle: Pubkey,
        fee_treasury: Pubkey,
        enclave_id: Pubkey,
        inference_fee: u64,
    ) -> Result<()> {
        // P0 fix: prevent reinitialization — only initialize if authority is zeroed out
        if ctx.accounts.config.authority != Pubkey::default() {
            return Err(ErrorCode::AlreadyInitialized.into());
        }
        let config = &mut ctx.accounts.config;
        config.authority = ctx.accounts.authority.key();
        config.oracle = oracle;
        config.fee_treasury = fee_treasury;
        config.is_signer = true;
        config.enclave_id = enclave_id;
        config.inference_fee = inference_fee;
        msg!("Protocol config initialized");
        Ok(())
    }

    /// Admin-only config reset — updates oracle, fee_treasury, enclave_id, and inference_fee.
    /// Only callable by the current config authority.
    pub fn reset_config(
        ctx: Context<ResetConfig>,
        oracle: Pubkey,
        fee_treasury: Pubkey,
        enclave_id: Pubkey,
        inference_fee: u64,
    ) -> Result<()> {
        // P0-1 fix: verify the caller is the current config authority.
        // Without this check, any signer can call reset_config and replace the oracle key,
        // permanently compromising all oracle-protected instructions.
        require_keys_eq!(
            ctx.accounts.authority.key(),
            ctx.accounts.config.authority,
            ErrorCode::UnauthorizedOracle
        );
        // Guard against zero-address oracle — setting oracle = Pubkey::default()
        // permanently bricks all oracle-protected instructions (no key can sign as zero).
        require!(oracle != Pubkey::default(), ErrorCode::UnauthorizedOracle);
        // P1-2 fix: oracle must not equal the authority itself (semantic separation).
        require!(
            oracle != ctx.accounts.authority.key(),
            ErrorCode::UnauthorizedOracle
        );
        let config = &mut ctx.accounts.config;
        config.oracle = oracle;
        config.fee_treasury = fee_treasury;
        config.enclave_id = enclave_id;
        config.inference_fee = inference_fee;
        msg!("Config oracle and treasury updated");
        Ok(())
    }

    pub fn register_agent(ctx: Context<RegisterAgent>, name: String) -> Result<()> {
        let agent = &mut ctx.accounts.agent;
        // P0 fix: guard against replay / reinit — owner is Pubkey::default() on fresh accounts
        if agent.owner != Pubkey::default() {
            return Err(ErrorCode::AlreadyInitialized.into());
        }
        agent.owner = ctx.accounts.owner.key();
        agent.name = name;
        agent.bump = ctx.bumps.agent;
        agent.memory_count = 0;
        agent.inference_count = 0;
        agent.registered_at = Clock::get()?.unix_timestamp;
        msg!("Agent registered: {}", agent.name);
        Ok(())
    }

    pub fn record_memory_attestation(
        ctx: Context<RecordMemoryAttestation>,
        content_hash: String,
        prior_hash: String,
        event_type: String,
        ipfs_cid: String,
        report_data: String,
        enclave_id: String,
        raw_quote: String,
    ) -> Result<()> {
        // P0 fix: verify the signer matches the configured oracle
        let cfg = &ctx.accounts.config_account;
        require_keys_eq!(
            ctx.accounts.attestation_signer.key(),
            cfg.oracle,
            ErrorCode::UnauthorizedOracle
        );

        // P1 fix (finding #11): enforce enclave identity if configured.
        // If enclave_id == Pubkey::default() on the config, skip enforcement (MVP compat).
        // Otherwise enclave_id in the attestation must match config.enclave_id.
        if cfg.enclave_id != Pubkey::default() {
            let expected_enclave_hash = bs58::encode(&cfg.enclave_id.to_bytes()).into_string();
            require!(
                enclave_id == expected_enclave_hash,
                ErrorCode::UnauthorizedOracle
            );
        }

        // Sequence is the agent's current memory_count — proves no events are skipped
        let sequence = ctx.accounts.agent.memory_count;

        let event = &mut ctx.accounts.memory_event;
        event.agent = ctx.accounts.agent.key();
        event.sequence = sequence;
        event.event_type = event_type;
        event.content_hash = content_hash;
        event.prior_hash = prior_hash;
        event.ipfs_cid = ipfs_cid;
        event.report_data = report_data;
        event.enclave_id = enclave_id;
        event.raw_quote = raw_quote;
        event.slot = Clock::get()?.slot;
        event.timestamp = Clock::get()?.unix_timestamp;
        event.bump = ctx.bumps.memory_event;

        let agent = &mut ctx.accounts.agent;
        agent.memory_count += 1;
        msg!("Memory attestation recorded for agent: {}. Sequence: {}", agent.name, sequence);
        Ok(())
    }

    pub fn request_inference(
        ctx: Context<RequestInference>,
        prompt: String,
        memory_slot: u64,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let agent = &mut ctx.accounts.agent;
        // The signer check is enforced in the account constraints above.
        // Here we only enforce that the request targets the agent's current memory state.
        require!(
            memory_slot == agent.memory_count,
            ErrorCode::InvalidMemorySlot
        );
        let request_id = agent.inference_count + 1;

        let request = &mut ctx.accounts.inference_request;
        request.agent = agent.key();
        request.requester = ctx.accounts.user.key();
        request.request_id = request_id;
        request.prompt_hash = hash::hash(prompt.as_bytes()).to_bytes();
        request.prompt = prompt;
        request.memory_slot = memory_slot;
        request.status = state::InferenceRequest::STATUS_PENDING;
        request.result_pubkey = Pubkey::default();
        request.created_at = now;
        request.processed_at = 0;
        request.bump = ctx.bumps.inference_request;

        agent.inference_count = request_id;

        let cpi_ctx = CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            anchor_lang::system_program::Transfer {
                from: ctx.accounts.user.to_account_info(),
                to: ctx.accounts.treasury.to_account_info(),
            },
        );
        let fee = ctx.accounts.config_account.inference_fee;
        anchor_lang::system_program::transfer(cpi_ctx, fee)?;

        msg!(
            "Inference request {} submitted by {} for agent {}. Memory slot: {}",
            request_id,
            ctx.accounts.user.key(),
            agent.name,
            memory_slot
        );
        Ok(())
    }

    pub fn record_inference_result(
        ctx: Context<RecordInferenceResult>,
        result: String,
        memory_hash: String,
        attestation_hash: String,
    ) -> Result<()> {
        // Verify oracle_signer matches config.oracle (same pattern as recordMemoryAttestation)
        let cfg = &ctx.accounts.config_account;
        require_keys_eq!(
            ctx.accounts.oracle_signer.key(),
            cfg.oracle,
            ErrorCode::UnauthorizedOracle
        );

        let now = Clock::get()?;
        let request_key = ctx.accounts.inference_request.key();
        let request_id = ctx.accounts.inference_request.request_id;

        let inference = &mut ctx.accounts.inference_result;
        inference.agent = ctx.accounts.agent.key();
        inference.request = request_key;
        inference.request_id = request_id;
        inference.result = result;
        inference.attestation_hash = attestation_hash.clone();
        inference.memory_hash = memory_hash;  // P1 fix: store the actual memory hash
        inference.slot = now.slot;
        inference.timestamp = now.unix_timestamp;
        inference.bump = ctx.bumps.inference_result;

        let request = &mut ctx.accounts.inference_request;
        request.status = state::InferenceRequest::STATUS_FULFILLED;
        request.result_pubkey = ctx.accounts.inference_result.key();
        request.processed_at = now.unix_timestamp;

        msg!(
            "Inference result recorded for request {}. Attestation: {}",
            request_id,
            attestation_hash
        );
        Ok(())
    }

    pub fn create_arena(
        ctx: Context<CreateArena>,
        name: String,
        entrance_fee: u64,
    ) -> Result<()> {
        let arena = &mut ctx.accounts.arena;
        arena.creator = ctx.accounts.creator.key();
        arena.name = name;
        arena.entrance_fee = entrance_fee;
        arena.participant_a = Pubkey::default();
        arena.participant_a_owner = Pubkey::default();
        arena.participant_b = Pubkey::default();
        arena.participant_b_owner = Pubkey::default();
        arena.status = "open".to_string();
        arena.winner = Pubkey::default();
        arena.seed = ctx.accounts.seed_account.key();  // P1 fix: store as Pubkey
        arena.created_at = Clock::get()?.unix_timestamp;
        arena.resolved_at = 0;
        arena.bump = ctx.bumps.arena;
        msg!("Arena created: {}", arena.name);
        Ok(())
    }

    pub fn register_arena_participant(
        ctx: Context<RegisterArenaParticipant>,
        _arena_seed: String,
    ) -> Result<()> {
        // NOTE: arena_seed param is intentionally unused.
        // The arena PDA is deterministic (["arena", creator, seed_account]) so no additional
        // seed validation is needed beyond the account resolution itself.
        let arena = &mut ctx.accounts.arena;
        let agent_key = ctx.accounts.agent.key();

        // P1 fix: only accept registrations for open arenas
        require!(
            arena.status == "open",
            ErrorCode::ArenaNotActive
        );

        let arena_info = arena.to_account_info();
        let fee = arena.entrance_fee;

        let cpi_ctx = CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            anchor_lang::system_program::Transfer {
                from: ctx.accounts.participant.to_account_info(),
                to: arena_info,
            },
        );
        anchor_lang::system_program::transfer(cpi_ctx, fee)?;

        if arena.participant_a == Pubkey::default() {
            arena.participant_a = agent_key;
            arena.participant_a_owner = ctx.accounts.participant.key();
        } else if arena.participant_b == Pubkey::default() {
            arena.participant_b = agent_key;
            arena.participant_b_owner = ctx.accounts.participant.key();
        } else {
            return Err(ErrorCode::ArenaFull.into());
        }
        msg!("Agent {} registered for arena", agent_key);
        Ok(())
    }

    pub fn record_battle_outcome(
        ctx: Context<RecordBattleOutcome>,
        _arena_seed: String,
        winner: Pubkey,
    ) -> Result<()> {
        // P0 fix: verify the signer matches the configured oracle
        let cfg = &ctx.accounts.config_account;
        require_keys_eq!(
            ctx.accounts.oracle_signer.key(),
            cfg.oracle,
            ErrorCode::UnauthorizedOracle
        );

        let arena = &mut ctx.accounts.arena;
        require!(
            arena.status == "open" || arena.status == "fighting",
            ErrorCode::ArenaNotActive
        );

        // P1 fix: prevent self-transfer (winner_account == arena)
        require!(
            ctx.accounts.winner_account.key() != arena.key(),
            ErrorCode::SelfTransfer
        );

        // P0 fix: winner must be a registered arena participant
        require!(
            winner == arena.participant_a || winner == arena.participant_b,
            ErrorCode::InvalidWinner
        );

        let expected_winner_owner = if winner == arena.participant_a {
            arena.participant_a_owner
        } else {
            arena.participant_b_owner
        };
        require_keys_eq!(
            ctx.accounts.winner_account.key(),
            expected_winner_owner,
            ErrorCode::InvalidWinnerAccount
        );

        arena.status = "resolved".to_string();
        arena.winner = winner;
        arena.resolved_at = Clock::get()?.unix_timestamp;

        let prize = arena.entrance_fee.saturating_mul(2);
        let arena_bump = arena.bump;
        let arena_creator = arena.creator;
        let arena_seed_bytes = arena.seed.as_ref();  // P1 fix: Pubkey bytes for signer seeds

        // Capture accounts before building signer seeds
        let arena_info = arena.to_account_info();
        let winner_info = ctx.accounts.winner_account.to_account_info();

        let seeds = &[
            b"arena",
            arena_creator.as_ref(),
            arena_seed_bytes,
            &[arena_bump],
        ];
        let signer_seeds = &[&seeds[..]];

        let cpi_ctx = CpiContext::new_with_signer(
            ctx.accounts.system_program.to_account_info(),
            anchor_lang::system_program::Transfer {
                from: arena_info,
                to: winner_info,
            },
            signer_seeds,
        );
        anchor_lang::system_program::transfer(cpi_ctx, prize)?;
        msg!("Battle resolved. Winner: {}. Prize: {}", winner, prize);
        Ok(())
    }
}
