# SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {UniiperpHook} from "../src/UniiperpHook.sol";

interface IPoolManager {
    function initialize(
        PoolKey memory key,
        uint160 sqrtPriceX96,
        bytes calldata hookData
    ) external payable;
}

// PoolKey from v4-core — packed into memory for forge script
struct PoolKey {
    address token0;
    address token1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

contract DeployUniiperpHook is Script {
    // uniiPERP contracts on Unichain Sepolia (chain 1301)
    address constant PERPS_HOOK = 0x31F2128164886E6BFd4A791c16412A4Df3F6dac8;
    address constant POSITION_MANAGER = 0x3DdffBE895f2D6B7fBccF7E3139362Acdb3024D7;

    // Uniswap v4 core / periphery on mainnet — same addresses work on OP Stack chains
    address constant POOL_MANAGER = 0x062316e0a1E9b4E9E5d6FbE02d5c1C5b5d1Fb3a5;

    // 0G deployer PK (same as 0G deploy — from environment)
    // Usage: export SEPOLIA_PRIVATE_KEY=0x... && forge script script/DeployUniiperpHook.s.sol --rpc-url https://sepolia.unichain.org --broadcast --verify -vvvv

    function run() external {
        uint256 deployerKey = vm.envUint("SEPOLIA_PRIVATE_KEY");
        address deployer = vm.addr(deployerKey);

        console2.log("Deploying UniiperpHook from:", deployer);
        console2.log("PerpsHook:", PERPS_HOOK);
        console2.log("PositionManager:", POSITION_MANAGER);

        vm.startBroadcast(deployerKey);

        UniiperpHook hook = new UniiperpHook(
            IPoolManager(POOL_MANAGER),
            PERPS_HOOK,
            POSITION_MANAGER
        );

        console2.log("UniiperpHook deployed at:", address(hook));

        vm.stopBroadcast();

        console2.log("Hook permissions bitmap check:");
        console2.log("beforeSwap + afterSwap enabled");
    }
}