// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {UniiperpHook} from "../src/UniiperpHook.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";

/// @notice Mines a CREATE2 salt to produce a hook address with correct permission bits.
///          Permissions: beforeSwap (bit 7) + afterSwap (bit 6) = 0xC0
contract HookMiner is Script {
    address constant POOL_MANAGER = 0x062316e0a1E9b4E9E5d6FbE02D5c1C5B5D1Fb3a5; // PLACEHOLDER
    address constant PERPS_HOOK = 0x31F2128164886E6BFd4A791c16412A4Df3F6dac8;
    address constant POSITION_MANAGER = 0x3DdffBE895f2D6B7fBccF7E3139362Acdb3024D7;

    uint160 constant TARGET_BITS = 0xC0; // beforeSwap + afterSwap
    uint256 constant MAX_ITERATIONS = 100_000;

    function run() external {
        uint256 deployerKey = vm.envUint("SEPOLIA_PRIVATE_KEY");
        address deployer = vm.addr(deployerKey);

        console2.log("Mining for hook address with bits: 0xC0");
        console2.log("Deployer:", deployer);
        console2.log("PoolManager:", POOL_MANAGER);
        console2.log("Max iterations:", MAX_ITERATIONS);

        // Check salt=0 address first
        address pred = predictAddress(deployer, bytes32(0));
        console2.log("Predicted address (salt=0):", pred);
        console2.log("Bits:", uint8(uint160(pred) & 0x3F));

        vm.startBroadcast(deployerKey);

        uint256 foundSalt = type(uint256).max;
        address foundAddress;

        // Brute-force search for salt producing correct address bits
        for (uint256 i = 0; i < MAX_ITERATIONS; i++) {
            bytes32 salt = bytes32(i);
            address candidate = predictAddress(deployer, salt);

            if ((uint160(candidate) & 0x3F) == TARGET_BITS) {
                foundSalt = i;
                foundAddress = candidate;

                console2.log("Found valid salt:", i);
                console2.log("Address:", candidate);

                // Deploy with found salt
                UniiperpHook hook = new UniiperpHook{salt: salt}(
                    IPoolManager(POOL_MANAGER),
                    PERPS_HOOK,
                    POSITION_MANAGER
                );

                console2.log("Deployed at:", address(hook));
                console2.log("Match:", address(hook) == candidate);
                break;
            }

            if (i % 10000 == 0 && i > 0) {
                console2.log("Progress:", i, "iterations...");
            }
        }

        if (foundSalt == type(uint256).max) {
            console2.log("No valid salt found in", MAX_ITERATIONS, "iterations");
            console2.log("Try increasing MAX_ITERATIONS or use GPU acceleration");
        }

        vm.stopBroadcast();
    }

    function predictAddress(address deployer, bytes32 salt) internal view returns (address) {
        bytes32 hash = keccak256(abi.encodePacked(
            bytes1(0xff),
            deployer,
            salt,
            keccak256(abi.encodePacked(type(UniiperpHook).creationCode))
        ));
        return address(uint160(uint256(hash)));
    }
}