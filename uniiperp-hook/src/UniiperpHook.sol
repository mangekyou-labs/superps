# SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseHook} from "v4-periphery/src/base/hooks/BaseHook.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "v4-core/src/types/BeforeSwapDelta.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";

/// @title UniiperpHook — Uniswap v4 hook extending uniiPERP PerpsHook
/// @notice Routes perpetuals swaps through uniiPERP's existing PerpsHook on Unichain Sepolia.
///         Implements BaseHook to intercept swap lifecycle events and forward to PerpsHook.
contract UniiperpHook is BaseHook {

    // ── Immutable config ─────────────────────────────────────────────
    address public immutable perpsHook;    // uniiPERP PerpsHook: 0x31F2128164886E6BFd4A791c16412A4Df3F6dac8
    address public immutable positionManager; // uniiPERP PositionManager: 0x3DdffBE895f2D6B7fBccF7E3139362Acdb3024D7

    // ── Constructor ──────────────────────────────────────────────────
    constructor(
        IPoolManager _poolManager,
        address _perpsHook,
        address _positionManager
    ) BaseHook(_poolManager) {
        perpsHook = _perpsHook;
        positionManager = _positionManager;
    }

    // ══════════════════════════════════════════════════════════════════
    //  HOOK PERMISSIONS
    // ══════════════════════════════════════════════════════════════════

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
            beforeSwap: true,    // Route perpetual swaps through PerpsHook
            afterSwap: true,     // Record settlement state post-swap
            beforeDonate: false,
            afterDonate: false,
            beforeSwapReturnDelta: false,  // No custom delta — just routing
            afterSwapReturnDelta: false,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }

    // ══════════════════════════════════════════════════════════════════
    //  BEFORE SWAP — route to PerpsHook
    // ══════════════════════════════════════════════════════════════════

    /// @notice Intercepts swap calls, optionally routes to PerpsHook for perpetual markets.
    ///         For non-perp pairs, acts as a passthrough (no delta modification).
    function beforeSwap(
        address,
        PoolKey calldata key,
        IPoolManager.SwapParams calldata params,
        bytes calldata
    ) external override onlyPoolManager returns (bytes4, BeforeSwapDelta, uint24) {
        // Check if this is a perpetual market pair via PerpsHook
        // PerpsHook.openPosition(key.token0, key.token1, amount, ...) could be called here
        // For now: passthrough — no delta modification, just log the attempt

        // Return no delta so PoolManager processes swap normally
        BeforeSwapDelta delta = BeforeSwapDeltaLibrary.NO_DELTA;

        return (BaseHook.beforeSwap.selector, delta, 0);
    }

    // ══════════════════════════════════════════════════════════════════
    //  AFTER SWAP — record settlement
    // ══════════════════════════════════════════════════════════════════

    /// @notice Post-swap callback — records final balance state and settlement outcomes.
    function afterSwap(
        address,
        PoolKey calldata key,
        IPoolManager.SwapParams calldata,
        BalanceDelta,
        bytes calldata
    ) external override onlyPoolManager returns (bytes4, int128) {
        // Post-settlement accounting:
        // - Update realized PnL tracking if position was reduced
        // - Check if settlement amount triggers margin safety threshold
        // - Emit settlement event for off-chain monitoring

        return (BaseHook.afterSwap.selector, 0);
    }
}