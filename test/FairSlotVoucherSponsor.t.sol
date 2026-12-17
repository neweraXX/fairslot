// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {FairSlotVoucherSponsor} from "../contracts/FairSlotVoucherSponsor.sol";
import {FairSlotBook} from "../contracts/FairSlotBook.sol";
import {Call, PaymentContext} from "../contracts/interfaces/ISponsor.sol";
import {MockSponsorRegistry} from "./mocks/MockSponsorRegistry.sol";

abstract contract VoucherTestBase is Test {
    MockSponsorRegistry internal registry;
    FairSlotVoucherSponsor internal sponsor;
    uint256 internal constant SIGNER_KEY = 0xA11CE;
    uint256 internal constant WRONG_KEY = 0xBAD;
    address internal constant SENDER = address(0xCAFE);
    address internal constant BOOK = address(0xB00C);
    uint256 internal constant PRICE = 1 gwei;
    uint256 internal constant RESERVED = 100_000 * PRICE;

    function setUp() public virtual {
        registry = new MockSponsorRegistry();
        sponsor = new FairSlotVoucherSponsor(BOOK, registry);
        sponsor.setVoucherSigner(vm.addr(SIGNER_KEY));
        sponsor.setLimits(3, 1 ether, 2 ether);
        sponsor.setVaultMaxGasPrice(PRICE);
        sponsor.setAllowed(FairSlotBook.book.selector, 500_000, true);
        sponsor.setAllowed(FairSlotBook.cancel.selector, 500_000, true);
        sponsor.setAllowed(FairSlotBook.rate.selector, 500_000, true);
    }

    function _ctx(bytes4 selector) internal view returns (PaymentContext memory ctx) {
        Call[] memory calls = new Call[](1);
        calls[0] = Call(BOOK, 0, abi.encodePacked(selector, bytes4(0x12345678)));
        ctx = PaymentContext(block.chainid, SENDER, 7, 100_000, PRICE, 0, calls, "");
    }

    function _sign(PaymentContext memory ctx, uint256 key) internal view returns (bytes memory) {
        bytes32 digest = sponsor.voucherDigest(
            ctx.sender, ctx.nonce, ctx.gasLimit, ctx.maxFeePerGas,
            ctx.calls[0].to, keccak256(ctx.calls[0].data), sponsor.currentEpoch()
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _valid(bytes4 selector) internal view returns (PaymentContext memory ctx) {
        ctx = _ctx(selector);
        ctx.payerData = _sign(ctx, SIGNER_KEY);
    }

    function _deny(PaymentContext memory ctx) internal {
        address sender = ctx.sender;
        uint8 bucket = uint8(uint160(sender) % 64);
        uint256 beforeUsed = sponsor.used(sender);
        uint256 beforeSpent = sponsor.spent(sender);
        uint256 beforeBucket = sponsor.bucketSpent(bucket);
        vm.prank(sender);
        assertFalse(sponsor.willPay(ctx));
        assertEq(sponsor.used(sender), beforeUsed);
        assertEq(sponsor.spent(sender), beforeSpent);
        assertEq(sponsor.bucketSpent(bucket), beforeBucket);
    }
}

contract RevertingBook {
    fallback() external { revert("body failed"); }
}

contract FairSlotVoucherSponsorTest is VoucherTestBase {
    event Sponsored(address indexed sender, uint64 nonce, uint256 reservedWei);

    function testThreeSelectorsAndAccounting() public {
        bytes4[3] memory selectors = [
            FairSlotBook.book.selector, FairSlotBook.cancel.selector, FairSlotBook.rate.selector
        ];
        for (uint256 i; i < selectors.length; ++i) {
            PaymentContext memory ctx = _valid(selectors[i]);
            ctx.nonce = uint64(7 + i);
            ctx.payerData = _sign(ctx, SIGNER_KEY);
            vm.expectEmit(true, false, false, true, address(sponsor));
            emit Sponsored(SENDER, ctx.nonce, RESERVED);
            vm.prank(SENDER);
            assertTrue(sponsor.willPay(ctx));
            assertEq(sponsor.used(SENDER), i + 1);
            assertEq(sponsor.spent(SENDER), (i + 1) * RESERVED);
            assertEq(sponsor.bucketSpent(uint8(uint160(SENDER) % 64)), (i + 1) * RESERVED);
        }
    }

    function testSignatureAndSignerDenials() public {
        PaymentContext memory ctx = _valid(FairSlotBook.book.selector);
        ctx.payerData = _sign(ctx, WRONG_KEY);
        _deny(ctx);
        ctx.payerData = hex"1234";
        _deny(ctx);
        ctx.payerData = new bytes(65);
        _deny(ctx);
        ctx = _valid(FairSlotBook.book.selector);
        sponsor.setVoucherSigner(address(0));
        _deny(ctx);
    }

    function testVoucherBoundToEveryField() public {
        PaymentContext memory ctx = _valid(FairSlotBook.book.selector);
        ctx.sender = address(0x1234);
        _deny(ctx);
        ctx = _valid(FairSlotBook.book.selector); ctx.nonce++;
        _deny(ctx);
        ctx = _valid(FairSlotBook.book.selector); ctx.calls[0].to = address(0x1234);
        _deny(ctx);
        ctx = _valid(FairSlotBook.book.selector); ctx.calls[0].data[4] = 0xFF;
        _deny(ctx);
        ctx = _valid(FairSlotBook.book.selector); ctx.gasLimit++;
        _deny(ctx);
        ctx = _valid(FairSlotBook.book.selector); ctx.maxFeePerGas++;
        _deny(ctx);
        ctx = _valid(FairSlotBook.book.selector);
        sponsor.bumpEpoch();
        _deny(ctx);
    }

    function testContextAndPolicyDenials() public {
        PaymentContext memory ctx = _valid(FairSlotBook.book.selector);
        vm.prank(address(0x1234));
        assertFalse(sponsor.willPay(ctx));
        assertEq(sponsor.used(SENDER), 0);
        ctx.chainId++;
        _deny(ctx);
        ctx = _valid(FairSlotBook.book.selector); ctx.calls = new Call[](0);
        _deny(ctx);
        ctx = _valid(FairSlotBook.book.selector); ctx.calls = new Call[](2);
        _deny(ctx);
        ctx = _valid(FairSlotBook.book.selector); ctx.calls[0].value = 1;
        _deny(ctx);
        ctx = _valid(FairSlotBook.book.selector); ctx.calls[0].data = hex"010203";
        _deny(ctx);
        ctx = _valid(FairSlotBook.book.selector); ctx.calls[0].data = hex"12345678";
        _deny(ctx);
        ctx = _valid(FairSlotBook.book.selector); ctx.gasLimit = 500_001;
        _deny(ctx);
        ctx = _valid(FairSlotBook.book.selector); ctx.maxFeePerGas = PRICE + 1;
        _deny(ctx);
        ctx = _valid(FairSlotBook.book.selector); ctx.calls[0].data = new bytes(16_385);
        _deny(ctx);
        sponsor.pause();
        _deny(_valid(FairSlotBook.book.selector));
    }

    function testQuotaDenialsAndApprovedBodyRevert() public {
        PaymentContext memory ctx = _valid(FairSlotBook.book.selector);
        sponsor.setLimits(0, 1 ether, 2 ether);
        _deny(ctx);
        sponsor.setLimits(3, RESERVED - 1, 2 ether);
        _deny(ctx);
        sponsor.setLimits(3, 1 ether, RESERVED - 1);
        _deny(ctx);
        sponsor.setLimits(1, 1 ether, 2 ether);
        vm.prank(SENDER);
        assertTrue(sponsor.willPay(ctx));
        _deny(ctx);
        assertEq(sponsor.used(SENDER), 1);
        assertEq(sponsor.spent(SENDER), RESERVED);
    }

    function testApprovedAuthorizationSurvivesRevertingBody() public {
        RevertingBook revertingBook = new RevertingBook();
        FairSlotVoucherSponsor payer = new FairSlotVoucherSponsor(address(revertingBook), registry);
        payer.setVoucherSigner(vm.addr(SIGNER_KEY));
        payer.setLimits(1, 1 ether, 1 ether);
        payer.setVaultMaxGasPrice(PRICE);
        payer.setAllowed(FairSlotBook.book.selector, 500_000, true);
        PaymentContext memory ctx = _ctx(FairSlotBook.book.selector);
        ctx.calls[0].to = address(revertingBook);
        bytes32 digest = payer.voucherDigest(
            ctx.sender, ctx.nonce, ctx.gasLimit, ctx.maxFeePerGas,
            ctx.calls[0].to, keccak256(ctx.calls[0].data), payer.currentEpoch()
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_KEY, digest);
        ctx.payerData = abi.encodePacked(r, s, v);
        vm.prank(SENDER);
        assertTrue(payer.willPay(ctx));
        vm.prank(SENDER);
        (bool ok,) = address(revertingBook).call(ctx.calls[0].data);
        assertFalse(ok);
        assertEq(payer.used(SENDER), 1);
        assertEq(payer.spent(SENDER), RESERVED);
    }

    function testOverflowDenied() public {
        PaymentContext memory ctx = _valid(FairSlotBook.book.selector);
        sponsor.setVaultMaxGasPrice(type(uint256).max);
        ctx.gasLimit = 2;
        ctx.maxFeePerGas = type(uint256).max;
        ctx.payerData = _sign(ctx, SIGNER_KEY);
        _deny(ctx);
    }

    function testSpentAndCollidingBucketCannotExceedReducedCaps() public {
        PaymentContext memory ctx = _valid(FairSlotBook.book.selector);
        vm.prank(SENDER);
        assertTrue(sponsor.willPay(ctx));
        sponsor.setLimits(3, RESERVED - 1, 2 ether);
        ctx.nonce++;
        ctx.payerData = _sign(ctx, SIGNER_KEY);
        _deny(ctx);

        address collision = address(uint160(SENDER) + 64);
        ctx.sender = collision;
        ctx.payerData = _sign(ctx, SIGNER_KEY);
        sponsor.setLimits(3, 1 ether, RESERVED);
        _deny(ctx);
        assertEq(sponsor.bucketSpent(uint8(uint160(collision) % 64)), RESERVED);
    }
}
