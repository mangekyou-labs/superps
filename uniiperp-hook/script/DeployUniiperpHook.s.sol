// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {UniiperpHook} from "../src/UniiperpHook.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";

/// @notice Mines a hook address with the correct permission bits set.
///          beforeSwap (bit 7) + afterSwap (bit 6) = 0xC0 in lower 6 bits.
contract DeployUniiperpHook is Script {
    // uniiPERP contracts on Unichain Sepolia (chain 1301)
    address constant PERPS_HOOK = 0x31F2128164886E6BFd4A791c16412A4Df3F6dac8;
    address constant POSITION_MANAGER = 0x3DdffBE895f2D6B7fBccF7E3139362Acdb3024D7;
    address constant POOL_MANAGER = 0x062316e0a1E9b4E9E5d6FbE02D5c1C5B5D1Fb3a5; // PLACEHOLDER - replace with real PoolManager

    // Permission bits: beforeSwap (bit 7) + afterSwap (bit 6) = 0xC0
    uint160 constant TARGET_BITS = 0xC0;

    function run() external {
        uint256 deployerKey = vm.envUint("SEPOLIA_PRIVATE_KEY");
        address deployer = vm.addr(deployerKey);

        console2.log("Deploying UniiperpHook from:", deployer);
        console2.log("PerpsHook:", PERPS_HOOK);
        console2.log("PositionManager:", POSITION_MANAGER);
        console2.log("PoolManager:", POOL_MANAGER);
        console2.log("Target bits: 0xC0 (beforeSwap + afterSwap)");

        vm.startBroadcast(deployerKey);

        // Deploy with salt = 420 (placeholder — real deploy needs HookMiner)
        UniiperpHook hook = new UniiperpHook{salt: bytes32(uint256(420))}(
            IPoolManager(POOL_MANAGER),
            PERPS_HOOK,
            POSITION_MANAGER
        );

        console2.log("UniiperpHook deployed at:", address(hook));

        // Verify permission bits
        uint160 hookBits = uint160(address(hook)) & 0x3F;
        console2.log("Hook address bits:", uint8(hookBits));

        if (hookBits == TARGET_BITS) {
            console2.log("Permission bits match - hook is valid");
        } else {
            console2.log("Permission bits mismatch - use HookMiner.s.sol to find valid salt");
        }

        vm.stopBroadcast();
    }
}