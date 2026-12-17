// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {FairSlotSponsor} from "../contracts/FairSlotSponsor.sol";
import {FairSlotBook} from "../contracts/FairSlotBook.sol";
import {Call, PaymentContext, IERC165, ISponsor} from "../contracts/interfaces/ISponsor.sol";
import {MockSponsorRegistry} from "./mocks/MockSponsorRegistry.sol";

contract AlwaysTruePayer {
    function supportsInterface(bytes4) external pure returns (bool) { return true; }
}

contract FlipPayer {
    bool public bad;
    function setBad() external { bad = true; }
    function supportsInterface(bytes4 id) external view returns (bool) {
        return bad || id == type(IERC165).interfaceId || id == type(ISponsor).interfaceId;
    }
}

contract MalformedPayer {
    function supportsInterface(bytes4) external pure returns (bool) {
        assembly { mstore(0, 1) return(0, 31) }
    }
}

contract SponsorHarness is FairSlotSponsor {
    constructor(address book_, MockSponsorRegistry registry_) FairSlotSponsor(book_, registry_) {}
    function markUsed(address key) external { used[key] = 1; }
}

contract FairSlotSponsorTest is Test {
    MockSponsorRegistry internal registry;
    FairSlotSponsor internal sponsor;
    address internal constant MANAGER = address(0xBEEF);
    address internal constant KEY = address(0xCAFE);
    address internal constant STRANGER = address(0xDEAD);
    uint256 internal constant PRICE = 1 gwei;

    function setUp() public {
        registry = new MockSponsorRegistry();
        sponsor = new SponsorHarness(address(0xB00C), registry);
        vm.deal(address(this), 30 ether);
        sponsor.fundVault{value: 22 ether}();
        sponsor.setVaultMaxGasPrice(PRICE);
        sponsor.setPoolCap(1 ether);
        sponsor.setManager(MANAGER);
        sponsor.setManagerSubCap(1 ether);
        sponsor.setAllowed(FairSlotBook.book.selector, 1_000_000, true);
        vm.prank(MANAGER);
        sponsor.grant(KEY, 2, 0.5 ether);
    }

    function _ctx() internal view returns (PaymentContext memory ctx) {
        Call[] memory calls = new Call[](1);
        calls[0] = Call(address(0xB00C), 0, abi.encodePacked(FairSlotBook.book.selector));
        ctx = PaymentContext(block.chainid, KEY, 0, 100_000, PRICE, 0, calls, "");
    }

    function _denied(PaymentContext memory ctx, FairSlotSponsor.Reason reason) internal {
        vm.expectRevert(abi.encodeWithSelector(FairSlotSponsor.Denied.selector, reason));
        vm.prank(ctx.sender);
        sponsor.willPay(ctx);
    }

    function testRegistryProbesFirstDepositAndTopUp() public {
        assertTrue(sponsor.supportsInterface(type(IERC165).interfaceId));
        assertTrue(sponsor.supportsInterface(type(ISponsor).interfaceId));
        assertFalse(sponsor.supportsInterface(0xffffffff));
        assertFalse(sponsor.supportsInterface(0xdeadbeef));
        sponsor.fundVault{value: 1 ether}();
        assertEq(registry.lockedBalanceOf(address(sponsor)), 23 ether);
        assertEq(registry.waterLevel(address(sponsor)), 20 ether);
        assertEq(sponsor.maxFeeCap(), PRICE);
    }

    function testRegistryRejectsBadProbeOnFirstDepositAndTopUp() public {
        AlwaysTruePayer bad = new AlwaysTruePayer();
        vm.expectRevert(MockSponsorRegistry.InvalidSponsor.selector);
        registry.lockFor(address(bad));
        MalformedPayer malformed = new MalformedPayer();
        vm.expectRevert(MockSponsorRegistry.InvalidSponsor.selector);
        registry.lockFor(address(malformed));
        assertEq(registry.lockedBalanceOf(address(bad)), 0);
        FlipPayer flipped = new FlipPayer();
        registry.lockFor{value: 1}(address(flipped));
        flipped.setBad();
        vm.expectRevert(MockSponsorRegistry.InvalidSponsor.selector);
        registry.lockFor{value: 1}(address(flipped));
        assertEq(registry.lockedBalanceOf(address(flipped)), 1);
    }

    function testRegistryLockAndGasPriceBelongToCaller() public {
        vm.deal(STRANGER, 2 ether);
        vm.prank(STRANGER);
        registry.lock{value: 1 ether}();
        vm.prank(STRANGER);
        registry.setMaxGasPrice(2 gwei);
        assertEq(registry.lockedBalanceOf(STRANGER), 1 ether);
        assertEq(registry.maxGasPriceOf(STRANGER), 2 gwei);
        assertEq(registry.maxGasPriceOf(address(sponsor)), PRICE);
    }

    function testQuotaAndExpiredKeyCannotBeRegranted() public {
        vm.prank(MANAGER);
        sponsor.expire(KEY);
        assertEq(sponsor.totalGranted(), 0);
        assertEq(sponsor.managerGranted(), 0);
        assertFalse(sponsor.granted(KEY));
        assertTrue(sponsor.everGranted(KEY));
        vm.expectRevert(FairSlotSponsor.AlreadyGranted.selector);
        vm.prank(MANAGER);
        sponsor.grant(KEY, 2, 1);
        vm.expectRevert(FairSlotSponsor.NotGranted.selector);
        vm.prank(MANAGER);
        sponsor.expire(KEY);
    }

    function testUsedGrantCannotExpire() public {
        SponsorHarness(payable(address(sponsor))).markUsed(KEY);
        vm.expectRevert(FairSlotSponsor.GrantUsed.selector);
        vm.prank(MANAGER);
        sponsor.expire(KEY);
        assertEq(sponsor.totalGranted(), 0.5 ether);
    }

    function testPoolAndManagerCaps() public {
        vm.expectRevert(FairSlotSponsor.PoolCapExceeded.selector);
        sponsor.setPoolCap(0.4 ether);
        vm.expectRevert(FairSlotSponsor.PoolCapUnbacked.selector);
        sponsor.setPoolCap(3 ether);
        vm.expectRevert(FairSlotSponsor.ManagerSubCapExceeded.selector);
        sponsor.setManagerSubCap(0.4 ether);
        sponsor.setManagerSubCap(0.6 ether);
        vm.expectRevert(FairSlotSponsor.ManagerSubCapExceeded.selector);
        vm.prank(MANAGER);
        sponsor.grant(address(0x101), 1, 0.2 ether);
        vm.expectRevert(FairSlotSponsor.PoolCapExceeded.selector);
        vm.prank(MANAGER);
        sponsor.grant(address(0x101), 1, 0.6 ether);
        assertEq(sponsor.totalGranted(), 0.5 ether);
    }

    function testGasPriceRaiseAndWithdrawalCannotBreakBacking() public {
        vm.expectRevert(FairSlotSponsor.PoolCapUnbacked.selector);
        sponsor.setVaultMaxGasPrice(2 gwei);
        assertEq(sponsor.maxFeeCap(), PRICE);
        vm.expectRevert(FairSlotSponsor.PoolCapUnbacked.selector);
        sponsor.requestVaultWithdrawal(1.5 ether);
        assertEq(registry.lockedBalanceOf(address(sponsor)), 22 ether);
        sponsor.requestVaultWithdrawal(1 ether);
        assertEq(registry.lockedBalanceOf(address(sponsor)), 21 ether);
        (uint256 pending, uint256 ready) = registry.withdrawalOf(address(sponsor));
        assertEq(pending, 1 ether);
        assertEq(ready, block.number + 256);
    }

    function testClaimAndReceive() public {
        (bool accepted,) = payable(address(sponsor)).call{value: 1 ether}("");
        assertTrue(accepted);
        assertEq(address(sponsor).balance, 1 ether);
        sponsor.requestVaultWithdrawal(1 ether);
        vm.expectRevert(MockSponsorRegistry.NotReady.selector);
        sponsor.claimVaultWithdrawal(payable(STRANGER));
        vm.roll(block.number + 256);
        uint256 beforeBalance = STRANGER.balance;
        sponsor.claimVaultWithdrawal(payable(STRANGER));
        assertEq(STRANGER.balance - beforeBalance, 1 ether);
        assertEq(address(sponsor).balance, 1 ether);
    }

    function testAdminRightsAndRenounceDisabled() public {
        vm.startPrank(STRANGER);
        vm.expectRevert(); sponsor.setManager(STRANGER);
        vm.expectRevert(); sponsor.setManagerSubCap(0);
        vm.expectRevert(); sponsor.setPoolCap(0);
        vm.expectRevert(); sponsor.setAllowed(FairSlotBook.book.selector, 1, true);
        vm.expectRevert(); sponsor.pause();
        vm.expectRevert(); sponsor.fundVault();
        vm.expectRevert(); sponsor.setVaultMaxGasPrice(0);
        vm.expectRevert(); sponsor.requestVaultWithdrawal(1);
        vm.expectRevert(); sponsor.claimVaultWithdrawal(payable(STRANGER));
        vm.expectRevert(FairSlotSponsor.NotManager.selector); sponsor.grant(STRANGER, 1, 1);
        vm.expectRevert(FairSlotSponsor.NotManager.selector); sponsor.expire(KEY);
        vm.stopPrank();
        vm.expectRevert(FairSlotSponsor.RenounceDisabled.selector);
        sponsor.renounceOwnership();
        vm.expectRevert(FairSlotSponsor.InvalidSelector.selector);
        sponsor.setAllowed(bytes4(0x12345678), 1, true);
    }

    function testWillPayStepsOneThroughSix() public {
        PaymentContext memory ctx = _ctx();
        vm.prank(KEY);
        assertEq(uint256(sponsor.preflight(ctx)), uint256(FairSlotSponsor.Reason.MalformedCalldata));
        _denied(ctx, FairSlotSponsor.Reason.MalformedCalldata);
        assertEq(sponsor.used(KEY), 0);
        assertEq(sponsor.spentWei(KEY), 0);

        sponsor.pause();
        _denied(ctx, FairSlotSponsor.Reason.Paused);
        sponsor.unpause();
        vm.prank(STRANGER);
        assertEq(uint256(sponsor.preflight(ctx)), uint256(FairSlotSponsor.Reason.SenderMismatch));
        vm.expectRevert(abi.encodeWithSelector(FairSlotSponsor.Denied.selector, FairSlotSponsor.Reason.SenderMismatch));
        sponsor.willPay(ctx);

        ctx.chainId++;
        _denied(ctx, FairSlotSponsor.Reason.WrongChain);
        ctx = _ctx(); ctx.calls = new Call[](0);
        _denied(ctx, FairSlotSponsor.Reason.BadCall);
        ctx = _ctx(); ctx.calls = new Call[](2);
        _denied(ctx, FairSlotSponsor.Reason.BadCall);
        ctx = _ctx(); ctx.calls[0].value = 1;
        _denied(ctx, FairSlotSponsor.Reason.BadCall);
        ctx = _ctx(); ctx.calls[0].data = hex"1234";
        _denied(ctx, FairSlotSponsor.Reason.BadCall);
        ctx = _ctx(); ctx.calls[0].to = STRANGER;
        _denied(ctx, FairSlotSponsor.Reason.CallNotAllowed);
        ctx = _ctx(); ctx.calls[0].data = hex"12345678";
        _denied(ctx, FairSlotSponsor.Reason.CallNotAllowed);

        ctx = _ctx(); ctx.sender = STRANGER;
        _denied(ctx, FairSlotSponsor.Reason.KeyLimit);
        ctx = _ctx(); ctx.maxFeePerGas = PRICE + 1;
        // Budget is checked before fee cap; this reservation still fits the grant.
        _denied(ctx, FairSlotSponsor.Reason.FeeTooHigh);
        ctx = _ctx(); ctx.gasLimit = 1_000_001;
        _denied(ctx, FairSlotSponsor.Reason.GasTooHigh);
        ctx = _ctx(); ctx.gasLimit = 600_000_000;
        _denied(ctx, FairSlotSponsor.Reason.KeyBudget);
        ctx = _ctx(); ctx.maxFeePerGas = type(uint256).max;
        _denied(ctx, FairSlotSponsor.Reason.KeyBudget);
    }

    function testZeroTxLimitAndOversizeCall() public {
        vm.prank(MANAGER);
        sponsor.grant(STRANGER, 0, 1);
        PaymentContext memory ctx = _ctx(); ctx.sender = STRANGER;
        _denied(ctx, FairSlotSponsor.Reason.KeyLimit);
        ctx = _ctx(); ctx.calls[0].data = new bytes(sponsor.MAX_CALLDATA() + 1);
        _denied(ctx, FairSlotSponsor.Reason.BadCall);
    }
}
