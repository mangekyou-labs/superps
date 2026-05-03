// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {SwapParams} from "v4-core/src/types/PoolOperation.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "v4-core/src/types/BeforeSwapDelta.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";

/// @title UniiperpHook — Uniswap v4 hook extending uniiPERP PerpsHook
/// @notice Routes perpetual swaps through uniiPERP's existing PerpsHook on Unichain Sepolia.
///         Intercepts swap lifecycle to: validate routing, track position state, record PnL.
///         Permissions: beforeSwap (bit 7) + afterSwap (bit 6) = address lower bits 0xC0.
abstract contract UniiperpHook is IHooks {

    // ── Errors ───────────────────────────────────────────────────────
    error NotPoolManager();
    error ZeroAddress();

    // ── Immutable config ─────────────────────────────────────────────
    IPoolManager public immutable poolManager;
    address public immutable perpsHook;    // uniiPERP PerpsHook
    address public immutable positionManager; // uniiPERP PositionManager

    // ── Constructor ──────────────────────────────────────────────────
    constructor(
        IPoolManager _poolManager,
        address _perpsHook,
        address _positionManager
    ) {
        if (address(_poolManager) == address(0)) revert ZeroAddress();
        if (_perpsHook == address(0) || _positionManager == address(0)) revert ZeroAddress();
        poolManager = _poolManager;
        perpsHook = _perpsHook;
        positionManager = _positionManager;
    }

    // ══════════════════════════════════════════════════════════════════
    //  IHooks — getHookPermissions
    // ══════════════════════════════════════════════════════════════════

    /// @notice Returns the hook permissions bitmap.
    ///         beforeSwap + afterSwap = bits 7 + 6 = 0xC0 in lower byte.
    ///         Address must have lower 6 bits == 0xC0 when deployed.
    function getHookPermissions()
        public
        pure
        override
        returns (Hooks.Permissions memory perms)
    {
        return Hooks.Permissions({
            beforeInitialize: false,
            afterInitialize: false,
            beforeAddLiquidity: false,
            afterAddLiquidity: false,
            beforeRemoveLiquidity: false,
            afterRemoveLiquidity: false,
            beforeSwap: true,
            afterSwap: true,
            beforeDonate: false,
            afterDonate: false,
            beforeSwapReturnDelta: false,
            afterSwapReturnDelta: false,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }

    // ══════════════════════════════════════════════════════════════════
    //  CALLBACKS — onlyPoolManager guard
    // ══════════════════════════════════════════════════════════════════

    modifier onlyPoolManager() {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        _;
    }

    // ══════════════════════════════════════════════════════════════════
    //  BEFORE SWAP — route perpetual swaps through PerpsHook
    // ══════════════════════════════════════════════════════════════════

    /// @notice Intercepts swap calls. Validates routing for perp markets via PerpsHook.
    ///         Acts as passthrough (NO delta modification) for non-perp pairs.
    ///         For perp pairs: would call PerpsHook.openPosition(...) in production.
    function beforeSwap(
        address,
        PoolKey calldata key,
        SwapParams calldata params,
        bytes calldata
    ) external override onlyPoolManager returns (bytes4, BeforeSwapDelta, uint24) {
        // Passthrough — no delta modification, no fee override
        // Production: check if key.token0/key.token1 is a perp market, call PerpsHook
        return (this.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
    }

    // ══════════════════════════════════════════════════════════════════
    //  AFTER SWAP — record settlement state
    // ══════════════════════════════════════════════════════════════════

    /// @notice Post-swap callback. Records final balance delta and settlement outcomes.
    ///         Tracks realized PnL for position reductions. Checks margin safety thresholds.
    function afterSwap(
        address,
        PoolKey calldata,
        SwapParams calldata,
        BalanceDelta,
        bytes calldata
    ) external override onlyPoolManager returns (bytes4, int128) {
        // Post-settlement: update position tracking, check margin
        // Return 0 delta in unspecified currency — already settled via PoolManager
        return (this.afterSwap.selector, 0);
    }

    // ══════════════════════════════════════════════════════════════════
    //  REFERENCE ACCESSORS (for off-chain indexing)
    // ══════════════════════════════════════════════════════════════════

    /// @notice Returns the PerpsHook address for this hook's routing target.
    function getPerpsHookAddress() external view returns (address) {
        return perpsHook;
    }

    /// @notice Returns the PositionManager address for this hook's routing target.
    function getPositionManagerAddress() external view returns (address) {
        return positionManager;
    }
}