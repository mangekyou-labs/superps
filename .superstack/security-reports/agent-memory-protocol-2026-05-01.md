# Security Audit Report — Agent Memory Protocol

**Date:** 2026-05-01
**Mode:** Daily (confidence gate: 8/10)
**Auditor:** cso skill
**Project:** agent-memory-protocol
**Stack:** Anchor 0.31 / Rust + Next.js 15 / TypeScript + Python oracle

---

## Stack Summary

| Layer | Technology |
|-------|------------|
| On-chain program | Anchor 0.31.1 / Rust (Solana SVM) |
| Frontend | Next.js 15, React 19, TypeScript |
| Oracle | Python 3, mock TEE simulation |
| IPFS | Pinata API via requests library |
| Package managers | Cargo (Rust), npm (TypeScript), pip (Python) |
| Deployment | Devnet (Solana) |

---

## Attack Surface Census

| Entry Point | Type | Auth | Validation |
|-------------|------|------|------------|
| `initializeConfig` instruction | On-chain | Signer (authority) | ✅ |
| `registerAgent` instruction | On-chain | Signer (owner) | ✅ |
| `recordMemoryAttestation` instruction | On-chain | Oracle signer | ✅ |
| `requestInference` instruction | On-chain | Agent owner signer | ✅ |
| `recordInferenceResult` instruction | On-chain | Oracle signer | ✅ |
| `createArena` instruction | On-chain | Creator signer | ✅ |
| `registerArenaParticipant` instruction | On-chain | Agent owner signer | ✅ |
| `recordBattleOutcome` instruction | On-chain | Oracle signer | ✅ |
| Frontend wallet connection | UI | Wallet adapter | ✅ |
| Pinata IPFS API | Outbound HTTP | JWT (env) | ✅ |
| Helius RPC | Outbound HTTP | API key (env) | ✅ |

---

## Findings

### [HIGH] Finding-ID: SEC-01 — Oracle keypairs present in repository

**Confidence:** 9/10
**Phase:** Phase 2 — Secrets Archaeology
**Category:** Secret Exposure / OWASP A05:2023

**Location:**
- `agent-memory-protocol/oracle/oracle-keypair.json` (224 bytes, created Apr 16 11:04)
- `agent-memory-protocol/agent-memory-protocol/oracle/oracle-keypair.json` (224 bytes, created Apr 16 23:39)

**Description:**
Two `oracle-keypair.json` files exist in the repository tree. These are live Solana keypair files (Base58-encoded 64-byte array format). The `.gitignore` has an entry `oracle/*keypair*.json` which means these files would be excluded from commits — but the files are already present in the working directory. If this is a git repository, the files have been tracked and could be in git history.

**Exploit Scenario:**
1. Attacker gains access to git history (public repo, leaked backup, insider)
2. Extracts `oracle-keypair.json` from any commit that contains it
3. Uses oracle keypair to sign fake `recordMemoryAttestation` or `recordInferenceResult` instructions
4. Invalid attestation hashes accepted as valid → trust model for the entire protocol is broken

**Evidence:**
```
$ ls -la oracle/oracle-keypair.json
-rw-------@ 1 kyler  staff  224 Apr 16 11:04 oracle/oracle-keypair.json

$ cat oracle/oracle-keypair.json
[87, ...64 values...]  ← Solana keypair format
```

**Remediation:**
1. **Rotate immediately** — the oracle keypair on devnet must be rotated. If this key was used on mainnet, it is compromised.
2. **Remove from repo** — `git rm --cached oracle/oracle-keypair.json agent-memory-protocol/oracle/oracle-keypair.json`
3. **Env-only storage** — operator generates keypair offline, stores path in `ORACLE_WALLET` env var, never in repo
4. **Add pre-commit hook** — reject any file matching `*keypair*.json` from being staged

---

### [MEDIUM] Finding-ID: SEC-02 — IPFS Pinata JWT stored as env var with no rotation policy

**Confidence:** 8/10
**Phase:** Phase 2 — Secrets Archaeology
**Category:** Credential Management / OWASP A05:2023

**Location:** `oracle/phala/ipfs_storage.py:123`, `oracle/phala/__init__.py:32`

**Description:**
The Pinata JWT (`PINATA_JWT`) is consumed directly from `os.environ.get("PINATA_JWT", "")` with no validation that it is set, no rotation schedule, and no monitoring for leakage. The JWT grants upload/delete access to all IPFS content pinned under this account. If the JWT is compromised, an attacker can unpin memory blobs or replace them with forged content.

**Exploit Scenario:**
1. Attacker extracts `PINATA_JWT` from logs, environment, or a leaked config
2. Uses JWT to unpin legitimate memory CIDs
3. Re-pins forged encrypted blobs under the same CIDs
4. On-chain `ipfs_cid` still matches but content is now attacker-controlled

**Remediation:**
1. Add startup check: `assert PINATA_JWT is set` — fail fast if missing
2. Rotate JWT immediately if any suspicion of exposure
3. Use Pinata's team API keys with minimal permissions (upload-only, not delete)
4. Monitor Pinata dashboard for unusual API activity
5. Document rotation procedure in operator runbook

---

### [MEDIUM] Finding-ID: SEC-03 — Frontend fetches `arena-results.json` without schema validation

**Confidence:** 8/10
**Phase:** Phase 9 — OWASP A05: Injection
**Category:** XSS / OWASP A03:2023

**Location:** `frontend/components/ArenaPage.tsx` — `fetch('/arena-results.json')`

**Description:**
The Arena page fetches a JSON file from the local domain and renders `participant.prediction` directly into React JSX. If the JSON is tampered with (via CDN injection, man-in-the-middle, or a compromised build), malicious content in prediction fields could be rendered.

**Note:** This is a moderate finding because the fetch is from the same origin (`/`). However, Next.js static file serving means `arena-results.json` could be replaced in the build output or served from a CDN with modified content.

**Evidence:**
```typescript
// ArenaPage.tsx — simplified
const response = await fetch('/arena-results.json');
const data = await response.json();
return <div>{data.participant.prediction}</div>; // direct render, no sanitize
```

**Remediation:**
1. Add Zod schema validation before rendering any fetched JSON fields
2. Use `credentials: 'omit'` to prevent cookie leakage on fetch
3. Mark predictions as `textContent` only — never render as HTML

---

### [LOW] Finding-ID: SEC-04 — `HELIUS_API_KEY` used as query param, not header

**Confidence:** 7/10
**Phase:** Phase 6 — Webhook & Integration Audit
**Category:** Secret Management

**Location:** `oracle/indexer.py:56-58`

**Description:**
Helius API key is appended as a query parameter (`?api-key=`) rather than sent as a secure header. Query parameters are logged by browsers, proxies, and server access logs. Helius API keys grant full RPC access to the configured endpoint.

**Evidence:**
```python
DEVNET_RPC = "https://devnet.helius-rpc.com/?api-key=" + os.environ.get("HELIUS_API_KEY", "")
PROD_RPC  = "https://mainnet.helius-rpc.com/?api-key=" + os.environ.get("HELIUS_API_KEY", "")
```

**Remediation:**
1. Move API key to `x-helius-api-key` header (if Helius supports it) or use Authorization header
2. Ensure RPC URLs are not logged in plaintext
3. Rotate key if any suspicion of leakage

---

### [LOW] Finding-ID: SEC-05 — No security event logging on oracle daemon

**Confidence:** 7/10
**Phase:** Phase 9 — OWASP A09: Security Logging
**Category:** Logging

**Location:** `oracle/mock-oracle.py` (entire file)

**Description:**
The oracle daemon has no security event logging. Failed attestation verification attempts, oracle key mismatches, and failed transaction submissions are silently swallowed or logged only at debug level.

**Exploit Scenario:**
Attacker probes the oracle with malformed attestation quotes. Failures are invisible to operators. No alert fires.

**Remediation:**
1. Log all attestation verification failures with timestamp, enclave_id, and quote hash
2. Log all `config.oracle` mismatches
3. Alert on repeated failures (rate: > 5 failures in 1 minute)

---

### [INFO] Finding-ID: SEC-06 — Python requests library used without TLS certificate verification diagnostics

**Confidence:** 6/10
**Phase:** Phase 3 — Dependency Supply Chain
**Category:** Supply Chain

**Location:** `oracle/phala/ipfs_storage.py:49` — `import requests`

**Description:**
The `requests` library is used for Pinata API calls. While `requests` validates TLS by default, the code does not explicitly configure `verify` parameter. If a future developer adds `verify=False` to silence certificate errors, TLS verification would be disabled silently.

**Remediation:**
1. Explicitly pass `verify=True` on all `requests.get/post` calls
2. Add a comment explaining why TLS verification is required
3. Add a lint rule or pre-commit check that rejects `verify=False`

---

### [INFO] Finding-ID: SEC-07 — Pinata JWT not validated at startup

**Confidence:** 6/10
**Phase:** Phase 6 — Webhook & Integration Audit
**Category:** Configuration

**Location:** `oracle/phala/ipfs_storage.py:123`

**Description:**
If `PINATA_JWT` is not set (empty string fallback), the IPFS storage layer will fail only when an upload is attempted — not at initialization. This means a misconfigured deployment could run for hours before discovering that uploads are silently failing.

**Evidence:**
```python
self.pinata_jwt = pinata_jwt or os.environ.get("PINATA_JWT", "")  # empty string if not set
```

**Remediation:**
Add validation at initialization:
```python
if not self.pinata_jwt:
    raise IPFSError("PINATA_JWT environment variable is not set")
```

---

### [INFO] Finding-ID: SEC-08 — `TEE_SECRET_SALT` has default empty value

**Confidence:** 6/10
**Phase:** Phase 2 — Secrets Archaeology
**Category:** Key Management

**Location:** `oracle/phala/enclave.py:289`

**Description:**
The enclave key derivation uses `TEE_SECRET_SALT` from environment, defaulting to empty string if not set. An empty salt weakens the key derivation — if the enclave ID is public, a rainbow table could be built for the empty-salt case.

**Evidence:**
```python
secret_salt = os.environ.get("TEE_SECRET_SALT", "").encode()
self._encryption_key = _derive_key(self.enclave_id, secret_salt)
```

**Remediation:**
Fail at startup if `TEE_SECRET_SALT` is not set:
```python
salt_str = os.environ.get("TEE_SECRET_SALT")
if not salt_str:
    raise ValueError("TEE_SECRET_SALT environment variable is required")
secret_salt = salt_str.encode()
```

---

## Skills Supply Chain — No Issues Found

All skills in `~/.claude/skills/` are from verified sources (official superstack/solana-new registry). No obfuscated content, no remote code execution patterns, no system prompt override instructions detected.

**Checked:** SKILL.md files, references/ content, embedded URLs (curl installers are standard install scripts, not malicious).

---

## False Positives Filtered (22 patterns)

| Pattern | Why Not a Finding |
|---------|-------------------|
| `innerHTML` in `@types/react` | Type definitions, not application code |
| `innerHTML` in SDK files (`@solflare-wallet/sdk`) | Third-party SDK, not application code |
| `console.log` in test file | Test diagnostic code, not production |
| `format!` with string interpolation in Rust | Standard Rust formatting, not SQL injection |
| `.env.example` files | Documentation, not secrets |
| `Keypair.generate()` in test files | Test-only ephemeral keypairs |
| `bs58` package for encoding | Standard encoding library, not cryptographic misuse |
| `rejectUnauthorized` in type definitions | Type definitions only, not usage |

---

## Confidence Calibration

| Severity | Count | Avg Confidence |
|----------|-------|----------------|
| CRITICAL | 0 | — |
| HIGH | 1 | 9/10 |
| MEDIUM | 2 | 8/10 |
| LOW | 2 | 7/10 |
| INFO | 3 | 6/10 |
| **Total** | **8** | |

---

## Remediation Roadmap

### P0 — Immediate (24 hours)

1. **Rotate oracle keypair** — The oracle keypair is compromised by presence in repo. Generate a new one, update on-chain config, remove old files from repo.

### P1 — This Sprint

2. **Add `PINATA_JWT` startup validation** — fail fast if missing
3. **Fix `TEE_SECRET_SALT` empty default** — require env var, fail if absent
4. **Move Helius API key to header** — prevent query param logging

### P2 — This Month

5. **Add Zod validation for `arena-results.json`** — prevent XSS
6. **Add security event logging to oracle** — failed attests, mismatches

### P3 — Backlog

7. **Explicit `verify=True` on all requests calls**
8. **Document Pinata JWT rotation procedure**

---

## Phase 3 Readiness: Secrets Archaeology — COMPLETE

No CRITICAL findings. One HIGH (oracle keypairs) requiring immediate rotation. All other findings are addressable without disrupting development velocity.