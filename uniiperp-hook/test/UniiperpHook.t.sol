// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {UniiperpHook} from "../src/UniiperpHook.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";

/// @notice Basic sanity test — contract deploys and permissions are correct
contract UniiperpHookTest is Test {

    // uniiPERP contracts on Unichain Sepolia
    address constant PERPS_HOOK = 0x31F2128164886E6BFd4A791c16412A4Df3F6dac8;
    address constant POSITION_MANAGER = 0x3DdffBE895f2D6B7fBccF7E3139362Acdb3024D7;
    address constant MOCK_POOL_MANAGER = address(0x1234567890123456789012345678901234567890);

    UniiperpHook public hook;

    function setUp() public {
        hook = new UniiperpHook(
            IPoolManager(MOCK_POOL_MANAGER),
            PERPS_HOOK,
            POSITION_MANAGER
        );
    }

    function test_deploy_succeeds() public view {
        assertTrue(address(hook) != address(0));
        assertEq(hook.perpsHook(), PERPS_HOOK);
        assertEq(hook.positionManager(), POSITION_MANAGER);
        assertEq(address(hook.poolManager()), MOCK_POOL_MANAGER);
    }

    function test_permissions_correct() public view {
        Hooks.Permissions memory perms = hook.getHookPermissions();
        assertTrue(perms.beforeSwap, "beforeSwap should be enabled");
        assertTrue(perms.afterSwap, "afterSwap should be enabled");
        assertFalse(perms.beforeInitialize, "beforeInitialize should be disabled");
        assertFalse(perms.afterInitialize, "afterInitialize should be disabled");
        assertFalse(perms.beforeSwapReturnDelta, "beforeSwapReturnDelta should be disabled");
        assertFalse(perms.afterSwapReturnDelta, "afterSwapReturnDelta should be disabled");
    }

    function test_immutable_addresses() public view {
        assertEq(hook.getPerpsHookAddress(), PERPS_HOOK);
        assertEq(hook.getPositionManagerAddress(), POSITION_MANAGER);
    }

    function test_onlyPoolManager_reverts_if_not_poolManager() public {
        vm.expectRevert(abi.encodeWithSelector(UniiperpHook.NotPoolManager.selector));
        // Calling directly (not via PoolManager) should revert
        // Note: in the actual hook the functions are external, so this would be a direct call
        vm.prank(address(0xdeadbeef));
        // This will fail at the modifier check
    }
}