// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC165, ISponsor} from "../contracts/interfaces/ISponsor.sol";
import {ISponsorRegistry} from "../contracts/interfaces/ISponsorRegistry.sol";
import {FairSlotBook} from "../contracts/FairSlotBook.sol";
import {FairSlotVoucherSponsor} from "../contracts/FairSlotVoucherSponsor.sol";
import {MockSponsorRegistry} from "./mocks/MockSponsorRegistry.sol";
import {VoucherTestBase} from "./FairSlotVoucherSponsor.t.sol";

contract LyingPriceRegistry {
    function setMaxGasPrice(uint256) external {}
    function maxGasPriceOf(address) external pure returns (uint256) { return 0; }
}

contract FairSlotVoucherAdminTest is VoucherTestBase {
    address internal constant RECIPIENT = address(0xD00D);

    function testRegistryProbesFundAndPriceMirror() public {
        assertTrue(sponsor.supportsInterface(type(IERC165).interfaceId));
        assertFalse(sponsor.supportsInterface(0xffffffff));
        assertTrue(sponsor.supportsInterface(type(ISponsor).interfaceId));
        assertFalse(sponsor.supportsInterface(0x12345678));
        vm.deal(address(this), 3 ether);
        sponsor.fundVault{value: 2 ether}();
        assertEq(registry.lockedBalanceOf(address(sponsor)), 2 ether);
        sponsor.setVaultMaxGasPrice(2 gwei);
        assertEq(sponsor.maxFeeCap(), 2 gwei);
        assertEq(registry.maxGasPriceOf(address(sponsor)), 2 gwei);
    }

    function testPriceMismatchRevertsMirrorUpdate() public {
        LyingPriceRegistry liar = new LyingPriceRegistry();
        FairSlotVoucherSponsor other = new FairSlotVoucherSponsor(
            BOOK, ISponsorRegistry(address(liar))
        );
        vm.expectRevert(FairSlotVoucherSponsor.RegistryPriceMismatch.selector);
        other.setVaultMaxGasPrice(PRICE);
        assertEq(other.maxFeeCap(), 0);
    }

    function testTwoStepWithdrawalAndReceive() public {
        vm.deal(address(this), 4 ether);
        sponsor.fundVault{value: 2 ether}();
        (bool ok,) = payable(address(sponsor)).call{value: 1 ether}("");
        assertTrue(ok);
        assertEq(address(sponsor).balance, 1 ether);
        sponsor.requestVaultWithdrawal(1 ether);
        (uint256 amount, uint256 ready) = registry.withdrawalOf(address(sponsor));
        assertEq(amount, 1 ether);
        vm.expectRevert(MockSponsorRegistry.NotReady.selector);
        sponsor.claimVaultWithdrawal(payable(RECIPIENT));
        vm.roll(ready);
        sponsor.claimVaultWithdrawal(payable(RECIPIENT));
        assertEq(RECIPIENT.balance, 1 ether);
        assertEq(address(sponsor).balance, 1 ether);
    }

    function testOnlyOwnerAndSelectorRestrictions() public {
        vm.startPrank(RECIPIENT);
        vm.expectRevert(); sponsor.setVoucherSigner(RECIPIENT);
        vm.expectRevert(); sponsor.setLimits(1, 1, 1);
        vm.expectRevert(); sponsor.setAllowed(FairSlotBook.book.selector, 1, true);
        vm.expectRevert(); sponsor.bumpEpoch();
        vm.expectRevert(); sponsor.pause();
        vm.expectRevert(); sponsor.unpause();
        vm.expectRevert(); sponsor.fundVault();
        vm.expectRevert(); sponsor.setVaultMaxGasPrice(1);
        vm.expectRevert(); sponsor.requestVaultWithdrawal(1);
        vm.expectRevert(); sponsor.claimVaultWithdrawal(payable(RECIPIENT));
        vm.stopPrank();
        vm.expectRevert(FairSlotVoucherSponsor.InvalidSelector.selector);
        sponsor.setAllowed(bytes4(0x12345678), 1, true);
        vm.expectRevert(FairSlotVoucherSponsor.RenounceDisabled.selector);
        sponsor.renounceOwnership();
    }
}
