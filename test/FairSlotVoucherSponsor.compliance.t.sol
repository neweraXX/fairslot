// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Vm} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";
import {FairSlotBook} from "../contracts/FairSlotBook.sol";
import {Call, PaymentContext} from "../contracts/interfaces/ISponsor.sol";
import {VoucherTestBase} from "./FairSlotVoucherSponsor.t.sol";

contract FairSlotVoucherComplianceTest is VoucherTestBase {
    function testStateDiffTouchesOnlySponsorAndEcrecover() public {
        PaymentContext memory ctx = _valid(FairSlotBook.book.selector);
        vm.startPrank(SENDER);
        vm.startStateDiffRecording();
        bool accepted = sponsor.willPay(ctx);
        Vm.AccountAccess[] memory accesses = vm.stopAndReturnStateDiff();
        vm.stopPrank();
        assertTrue(accepted);
        bool sawSponsor;
        bool sawPrecompile;
        for (uint256 i; i < accesses.length; ++i) {
            address account = accesses[i].account;
            assertTrue(account == address(sponsor) || account == address(1));
            if (account == address(sponsor)) sawSponsor = true;
            if (account == address(1)) sawPrecompile = true;
            for (uint256 j; j < accesses[i].storageAccesses.length; ++j) {
                assertEq(accesses[i].storageAccesses[j].account, address(sponsor));
            }
        }
        assertTrue(sawSponsor);
        assertTrue(sawPrecompile);
    }

    function testWarpAndRollCannotChangeDecision() public {
        PaymentContext memory ctx = _valid(FairSlotBook.book.selector);
        vm.warp(1);
        vm.roll(1);
        uint256 state = vm.snapshotState();
        vm.prank(SENDER);
        bool first = sponsor.willPay(ctx);
        uint256 usedFirst = sponsor.used(SENDER);
        uint256 spentFirst = sponsor.spent(SENDER);
        vm.revertToState(state);
        vm.warp(4_000_000_000);
        vm.roll(999_999_999);
        vm.prank(SENDER);
        bool second = sponsor.willPay(ctx);
        assertTrue(first);
        assertEq(second, first);
        assertEq(sponsor.used(SENDER), usedFirst);
        assertEq(sponsor.spent(SENDER), spentFirst);
    }

    function testDeployedRuntimeHasNoForbiddenTimeOrBlockOpcodes() public view {
        bytes memory code = address(sponsor).code;
        uint256 length = code.length;
        uint256 metadataLength = (uint256(uint8(code[length - 2])) << 8) | uint8(code[length - 1]);
        assertLt(metadataLength + 2, length);
        uint256 executableEnd = length - metadataLength - 2;
        for (uint256 i; i < executableEnd; ++i) {
            uint8 opcode = uint8(code[i]);
            assertTrue(opcode != 0x40 && opcode != 0x42 && opcode != 0x43);
            // PUSH immediate bytes are data, not opcodes.
            if (opcode >= 0x60 && opcode <= 0x7f) i += opcode - 0x5f;
        }
    }

    function testFuzzContextNeverRevertsAndOnlyTrueMutates(
        address sender, uint64 nonce, uint64 rawGas, uint256 rawFee,
        bytes memory suffix, uint8 mode
    ) public {
        vm.assume(sender != address(0) && suffix.length <= 1024);
        PaymentContext memory ctx = _ctx(FairSlotBook.book.selector);
        ctx.sender = sender;
        ctx.nonce = nonce;
        ctx.gasLimit = uint64(bound(rawGas, 1, 500_000));
        ctx.maxFeePerGas = bound(rawFee, 1, PRICE);
        ctx.calls[0].data = abi.encodePacked(FairSlotBook.book.selector, suffix);
        ctx.payerData = _sign(ctx, SIGNER_KEY);
        if (mode % 8 == 1) ctx.chainId++;
        if (mode % 8 == 2) ctx.calls[0].value = 1;
        if (mode % 8 == 3) ctx.calls[0].to = address(0x1234);
        if (mode % 8 == 4) ctx.payerData = suffix;
        if (mode % 8 == 5) ctx.maxFeePerGas = type(uint256).max;
        if (mode % 8 == 6) ctx.calls = new Call[](0);
        if (mode % 8 == 7) ctx.calls = new Call[](2);
        uint8 bucket = uint8(uint160(sender) % 64);
        uint256 beforeUsed = sponsor.used(sender);
        uint256 beforeSpent = sponsor.spent(sender);
        uint256 beforeBucket = sponsor.bucketSpent(bucket);
        vm.prank(sender);
        bool accepted = sponsor.willPay(ctx);
        if (accepted) {
            uint256 reserved = uint256(ctx.gasLimit) * ctx.maxFeePerGas;
            assertEq(sponsor.used(sender), beforeUsed + 1);
            assertEq(sponsor.spent(sender), beforeSpent + reserved);
            assertEq(sponsor.bucketSpent(bucket), beforeBucket + reserved);
        } else {
            assertEq(sponsor.used(sender), beforeUsed);
            assertEq(sponsor.spent(sender), beforeSpent);
            assertEq(sponsor.bucketSpent(bucket), beforeBucket);
        }
    }

    function _gas(bytes4 selector) internal {
        PaymentContext memory ctx = _valid(selector);
        vm.prank(SENDER);
        uint256 beforeGas = gasleft();
        bool accepted = sponsor.willPay(ctx);
        uint256 gasUsed = beforeGas - gasleft();
        assertTrue(accepted);
        console2.log("willPay selector/gas", uint256(uint32(selector)), gasUsed);
    }

    function testGasBook() public { _gas(FairSlotBook.book.selector); }
    function testGasCancel() public { _gas(FairSlotBook.cancel.selector); }
    function testGasRate() public { _gas(FairSlotBook.rate.selector); }
}
