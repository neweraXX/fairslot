// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {FairSlotSponsor} from "../contracts/FairSlotSponsor.sol";
import {MockSponsorRegistry} from "./mocks/MockSponsorRegistry.sol";

contract FairSlotSponsorFuzzTest is Test {
    function testFuzzGrantExpireNeverBreaksBacking(uint256 seed) public {
        MockSponsorRegistry registry = new MockSponsorRegistry();
        FairSlotSponsor sponsor = new FairSlotSponsor(address(0xB00C), registry);
        address manager = address(0xBEEF);
        vm.deal(address(this), 22 ether);
        sponsor.fundVault{value: 22 ether}();
        sponsor.setVaultMaxGasPrice(1 gwei);
        sponsor.setPoolCap(1 ether);
        sponsor.setManager(manager);
        sponsor.setManagerSubCap(1 ether);

        for (uint256 i; i < 8; ++i) {
            seed = uint256(keccak256(abi.encode(seed, i)));
            uint256 budget = (seed % 400_000_000_000_000_000) + 1;
            address key = address(uint160(i + 1));
            if (budget <= sponsor.poolCap() - sponsor.totalGranted()) {
                vm.prank(manager);
                sponsor.grant(key, 2, budget);
                if ((seed & 1) == 1) {
                    vm.prank(manager);
                    sponsor.expire(key);
                }
            } else {
                vm.expectRevert(FairSlotSponsor.PoolCapExceeded.selector);
                vm.prank(manager);
                sponsor.grant(key, 2, budget);
            }
            assertLe(sponsor.totalGranted(), sponsor.poolCap());
            assertLe(sponsor.managerGranted(), sponsor.managerSubCap());
            uint256 locked = registry.lockedBalanceOf(address(sponsor));
            assertLe(sponsor.poolCap(), locked - registry.waterLevel(address(sponsor)));
        }
    }
}
