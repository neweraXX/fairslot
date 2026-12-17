// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {FairSlotBook} from "../contracts/FairSlotBook.sol";
import {FairSlotSponsor} from "../contracts/FairSlotSponsor.sol";
import {Call, PaymentContext} from "../contracts/interfaces/ISponsor.sol";
import {MockSponsorRegistry} from "./mocks/MockSponsorRegistry.sol";

contract PolicyToken is ERC20 {
    constructor() ERC20("Policy Test USD", "PTUSD") {}
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}

contract FairSlotSponsorPolicyTest is Test {
    uint256 private constant OWNER_PK = 0xA11CE;
    uint256 private constant SHOP_PK = 0xB0B;
    uint256 private constant OTHER_PK = 0xBAD;
    uint256 private constant PRICE = 1 gwei;
    address private owner;
    address private shop;
    address private constant KEY = address(0xCAFE);
    PolicyToken private token;
    FairSlotBook private book;
    FairSlotSponsor private sponsor;

    function setUp() public {
        owner = vm.addr(OWNER_PK);
        shop = vm.addr(SHOP_PK);
        token = new PolicyToken();
        book = new FairSlotBook(token, address(0xFEE));
        MockSponsorRegistry registry = new MockSponsorRegistry();
        sponsor = new FairSlotSponsor(address(book), registry);
        token.mint(owner, 1_000_000);
        vm.prank(owner); token.approve(address(book), type(uint256).max);
        vm.deal(address(this), 23 ether);
        sponsor.fundVault{value: 22 ether}();
        sponsor.setVaultMaxGasPrice(PRICE);
        sponsor.setPoolCap(1 ether);
        sponsor.setManager(KEY);
        sponsor.setManagerSubCap(1 ether);
        sponsor.setAllowed(FairSlotBook.book.selector, 1_000_000, true);
        sponsor.setAllowed(FairSlotBook.cancel.selector, 1_000_000, true);
        sponsor.setAllowed(FairSlotBook.rate.selector, 1_000_000, true);
        vm.prank(KEY); sponsor.grant(KEY, 20, 1 ether);
    }

    function _offer(uint256 id) private view returns (FairSlotBook.Offer memory o) {
        uint64 start = uint64(((block.timestamp / 1800) + 4) * 1800);
        o = FairSlotBook.Offer(shop, keccak256("room"), start, start + 1800, 100,
            start - 900, 500, id, start - 1);
    }

    function _sig(uint256 pk, bytes32 digest) private pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _shopSig(FairSlotBook.Offer memory o) private view returns (bytes memory) {
        return _sig(SHOP_PK, keccak256(abi.encodePacked("\x19\x01", book.domainSeparator(), book.hashOffer(o))));
    }

    function _intent(FairSlotBook.Offer memory o, uint256 nonce)
        private view returns (FairSlotBook.BookIntent memory)
    {
        return FairSlotBook.BookIntent(book.hashOffer(o), owner, KEY, nonce, type(uint64).max);
    }

    function _bookData(FairSlotBook.Offer memory o, FairSlotBook.BookIntent memory i,
        bytes memory shopSig, bytes memory ownerSig) private pure returns (bytes memory)
    {
        return abi.encodeCall(FairSlotBook.book,
            (o, shopSig, i, ownerSig, FairSlotBook.PermitData(false, 0, 0, 0, 0, 0)));
    }

    function _bookData(FairSlotBook.Offer memory o, uint256 nonce) private view returns (bytes memory) {
        FairSlotBook.BookIntent memory i = _intent(o, nonce);
        return _bookData(o, i, _shopSig(o), _sig(OWNER_PK, book.hashBookIntent(i)));
    }

    function _action(bytes32 id, uint8 kind, uint8 stars, uint256 nonce)
        private pure returns (FairSlotBook.CustomerAction memory)
    {
        return FairSlotBook.CustomerAction(id, kind, stars, bytes32(0), KEY, nonce, type(uint64).max);
    }

    function _actionData(FairSlotBook.CustomerAction memory a, uint256 pk)
        private view returns (bytes memory)
    {
        bytes memory sig = _sig(pk, book.hashCustomerAction(a));
        if (a.action == 1) return abi.encodeCall(FairSlotBook.cancel, (a, sig));
        return abi.encodeCall(FairSlotBook.rate, (a, sig));
    }

    function _ctx(bytes memory data) private view returns (PaymentContext memory ctx) {
        Call[] memory calls = new Call[](1);
        calls[0] = Call(address(book), 0, data);
        ctx = PaymentContext(block.chainid, KEY, 0, 500_000, PRICE, 0, calls, "");
    }

    function _reason(PaymentContext memory ctx) private returns (FairSlotSponsor.Reason) {
        vm.prank(KEY);
        return sponsor.preflight(ctx);
    }

    function _denied(bytes memory data, FairSlotSponsor.Reason expected) private {
        PaymentContext memory ctx = _ctx(data);
        uint256 beforeUsed = sponsor.used(KEY);
        uint256 beforeSpent = sponsor.spentWei(KEY);
        assertEq(uint256(_reason(ctx)), uint256(expected));
        vm.expectRevert(abi.encodeWithSelector(FairSlotSponsor.Denied.selector, expected));
        vm.prank(KEY); sponsor.willPay(ctx);
        assertEq(sponsor.used(KEY), beforeUsed);
        assertEq(sponsor.spentWei(KEY), beforeSpent);
    }

    function _accepted(bytes memory data, string memory name) private {
        PaymentContext memory ctx = _ctx(data);
        uint256 beforeUsed = sponsor.used(KEY);
        uint256 beforeSpent = sponsor.spentWei(KEY);
        assertEq(uint256(_reason(ctx)), uint256(FairSlotSponsor.Reason.None));
        uint256 beforeGas = gasleft();
        vm.prank(KEY); bool accepted = sponsor.willPay(ctx);
        uint256 gasUsed = beforeGas - gasleft();
        assertTrue(accepted);
        console2.log(name, gasUsed);
        assertEq(sponsor.used(KEY), beforeUsed + 1);
        assertEq(sponsor.spentWei(KEY), beforeSpent + uint256(ctx.gasLimit) * PRICE);
    }

    function _bookActual(FairSlotBook.Offer memory o, uint256 nonce) private returns (bytes32) {
        FairSlotBook.BookIntent memory i = _intent(o, nonce);
        bytes memory shopSig = _shopSig(o);
        bytes memory ownerSig = _sig(OWNER_PK, book.hashBookIntent(i));
        vm.prank(KEY);
        return book.book(o, shopSig, i, ownerSig,
            FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
    }

    function testBookAcceptedAndGas() public {
        FairSlotBook.Offer memory o = _offer(1);
        _accepted(_bookData(o, 1), "willPay book");
        _bookActual(o, 1);
    }

    function testCancelAcceptedAndGas() public {
        bytes32 id = _bookActual(_offer(1), 1);
        FairSlotBook.CustomerAction memory a = _action(id, 1, 0, 2);
        _accepted(_actionData(a, OWNER_PK), "willPay cancel");
        bytes memory sig = _sig(OWNER_PK, book.hashCustomerAction(a));
        vm.prank(KEY); book.cancel(a, sig);
    }

    function testRateAcceptedAndGas() public {
        FairSlotBook.Offer memory o = _offer(1);
        bytes32 id = _bookActual(o, 1);
        vm.warp(o.end);
        FairSlotBook.CustomerAction memory a = _action(id, 2, 4, 2);
        _accepted(_actionData(a, OWNER_PK), "willPay rate");
        bytes memory sig = _sig(OWNER_PK, book.hashCustomerAction(a));
        vm.prank(KEY); book.rate(a, sig);
    }

    function testSettledRateAccepted() public {
        FairSlotBook.Offer memory o = _offer(1);
        bytes32 id = _bookActual(o, 1);
        vm.warp(o.end);
        book.settle(id);
        FairSlotBook.CustomerAction memory a = _action(id, 2, 3, 2);
        _accepted(_actionData(a, OWNER_PK), "willPay settled rate");
        bytes memory sig = _sig(OWNER_PK, book.hashCustomerAction(a));
        vm.prank(KEY); book.rate(a, sig);
    }

    function testBookRejectsEachCondition() public {
        FairSlotBook.Offer memory o = _offer(1);
        FairSlotBook.BookIntent memory i = _intent(o, 2);
        bytes memory ss = _shopSig(o);
        bytes memory os = _sig(OWNER_PK, book.hashBookIntent(i));
        i.executor = address(0x123);
        _denied(_bookData(o, i, ss, os), FairSlotSponsor.Reason.BadExecutor);
        i.executor = KEY; i.deadline = 0;
        _denied(_bookData(o, i, ss, os), FairSlotSponsor.Reason.IntentExpired);
        i.deadline = type(uint64).max;
        o.expiry = 0;
        _denied(_bookData(o, i, ss, os), FairSlotSponsor.Reason.OfferExpired);
        o = _offer(1); i.offerHash = bytes32(uint256(1));
        _denied(_bookData(o, i, ss, os), FairSlotSponsor.Reason.BadOffer);
        i = _intent(o, 2); os = _sig(OWNER_PK, book.hashBookIntent(i));
        o.deposit = 0; i = _intent(o, 2); ss = _shopSig(o);
        _denied(_bookData(o, i, ss, os), FairSlotSponsor.Reason.InvalidOffer);
        o = _offer(1); i = _intent(o, 2); ss = _shopSig(o);
        _bookActual(o, 1);
        _denied(_bookData(o, i, ss, os), FairSlotSponsor.Reason.SlotTaken);
    }

    function testBookRevokedNonceAndSignatures() public {
        FairSlotBook.Offer memory o = _offer(1);
        FairSlotBook.RevokeOffer memory r = FairSlotBook.RevokeOffer(1, KEY, 7, type(uint64).max);
        bytes memory revokeSig = _sig(SHOP_PK, book.hashRevokeOffer(r));
        vm.prank(KEY); book.revokeOffer(r, revokeSig);
        _denied(_bookData(o, 2), FairSlotSponsor.Reason.OfferRevoked);
        o = _offer(2); o.resourceId = bytes32(uint256(2));
        _bookActual(_offer(3), 1);
        _denied(_bookData(o, 1), FairSlotSponsor.Reason.NonceUsed);
        FairSlotBook.BookIntent memory i = _intent(o, 2);
        bytes memory os = _sig(OWNER_PK, book.hashBookIntent(i));
        _denied(_bookData(o, i, _sig(OTHER_PK, keccak256("wrong")), os),
            FairSlotSponsor.Reason.BadShopSignature);
        _denied(_bookData(o, i, hex"00", os), FairSlotSponsor.Reason.BadShopSignature);
        _denied(_bookData(o, i, _shopSig(o), _sig(OTHER_PK, book.hashBookIntent(i))),
            FairSlotSponsor.Reason.BadOwnerSignature);
        _denied(_bookData(o, i, _shopSig(o), hex"00"), FairSlotSponsor.Reason.BadOwnerSignature);
    }

    function testCancelRejectsEachCondition() public {
        FairSlotBook.Offer memory o = _offer(1);
        bytes32 id = _bookActual(o, 1);
        FairSlotBook.CustomerAction memory a = _action(id, 1, 0, 2);
        a.action = 2;
        _denied(abi.encodeCall(FairSlotBook.cancel, (a, hex"00")), FairSlotSponsor.Reason.BadAction);
        a.action = 1; a.executor = address(0x123);
        _denied(_actionData(a, OWNER_PK), FairSlotSponsor.Reason.BadExecutor);
        a.executor = KEY; a.deadline = 0;
        _denied(_actionData(a, OWNER_PK), FairSlotSponsor.Reason.IntentExpired);
        a.deadline = type(uint64).max;
        _denied(_actionData(a, OTHER_PK), FairSlotSponsor.Reason.BadOwnerSignature);
        _denied(abi.encodeCall(FairSlotBook.cancel, (a, hex"00")), FairSlotSponsor.Reason.BadOwnerSignature);
        a.nonce = 1;
        _denied(_actionData(a, OWNER_PK), FairSlotSponsor.Reason.NonceUsed);
        a.nonce = 2;
        vm.warp(o.cancelBy);
        _denied(_actionData(a, OWNER_PK), FairSlotSponsor.Reason.TooLateToCancel);
        vm.warp(o.cancelBy - 1);
        bytes memory sig = _sig(OWNER_PK, book.hashCustomerAction(a));
        vm.prank(KEY); book.cancel(a, sig);
        a.nonce = 3;
        _denied(_actionData(a, OWNER_PK), FairSlotSponsor.Reason.WrongBookingState);
    }

    function testCancelSettledWrongState() public {
        FairSlotBook.Offer memory o = _offer(1);
        bytes32 id = _bookActual(o, 1);
        vm.warp(o.end); book.settle(id);
        _denied(_actionData(_action(id, 1, 0, 2), OWNER_PK), FairSlotSponsor.Reason.WrongBookingState);
    }

    function testRateRejectsEachCondition() public {
        FairSlotBook.Offer memory o = _offer(1);
        bytes32 id = _bookActual(o, 1);
        FairSlotBook.CustomerAction memory a = _action(id, 2, 4, 2);
        a.action = 1;
        _denied(abi.encodeCall(FairSlotBook.rate, (a, hex"00")), FairSlotSponsor.Reason.BadAction);
        a.action = 2; a.stars = 0;
        _denied(_actionData(a, OWNER_PK), FairSlotSponsor.Reason.BadStars);
        a.stars = 6;
        _denied(_actionData(a, OWNER_PK), FairSlotSponsor.Reason.BadStars);
        a.stars = 4; a.executor = address(0x123);
        _denied(_actionData(a, OWNER_PK), FairSlotSponsor.Reason.BadExecutor);
        a.executor = KEY; a.deadline = 0;
        _denied(_actionData(a, OWNER_PK), FairSlotSponsor.Reason.IntentExpired);
        a.deadline = type(uint64).max;
        _denied(_actionData(a, OWNER_PK), FairSlotSponsor.Reason.TooEarlyToRate);
        vm.warp(o.end);
        _denied(_actionData(a, OTHER_PK), FairSlotSponsor.Reason.BadOwnerSignature);
        _denied(abi.encodeCall(FairSlotBook.rate, (a, hex"00")), FairSlotSponsor.Reason.BadOwnerSignature);
        a.nonce = 1;
        _denied(_actionData(a, OWNER_PK), FairSlotSponsor.Reason.NonceUsed);
        a.nonce = 2;
        bytes memory sig = _sig(OWNER_PK, book.hashCustomerAction(a));
        vm.prank(KEY); book.rate(a, sig);
        a.nonce = 3;
        _denied(_actionData(a, OWNER_PK), FairSlotSponsor.Reason.AlreadyRated);
    }

    function testRateWrongStateAndShopCancelledEarly() public {
        FairSlotBook.Offer memory o = _offer(1);
        bytes32 id = _bookActual(o, 1);
        FairSlotBook.CustomerAction memory cancel = _action(id, 1, 0, 2);
        bytes memory cancelSig = _sig(OWNER_PK, book.hashCustomerAction(cancel));
        vm.prank(KEY); book.cancel(cancel, cancelSig);
        _denied(_actionData(_action(id, 2, 3, 3), OWNER_PK), FairSlotSponsor.Reason.WrongBookingState);
        o = _offer(2); o.resourceId = bytes32(uint256(2));
        id = _bookActual(o, 4);
        FairSlotBook.ShopCancel memory sc = FairSlotBook.ShopCancel(id, KEY, 5, type(uint64).max);
        bytes memory shopSig = _sig(SHOP_PK, book.hashShopCancel(sc));
        vm.prank(KEY); book.shopCancel(sc, shopSig);
        assertLt(block.timestamp, o.end);
        FairSlotBook.CustomerAction memory a = _action(id, 2, 5, 6);
        _accepted(_actionData(a, OWNER_PK), "willPay shop-cancelled rate");
        bytes memory sig = _sig(OWNER_PK, book.hashCustomerAction(a));
        vm.prank(KEY); book.rate(a, sig);
    }

    function testAcceptedAuthorizationRetainsQuotaWhenBookBodyReverts() public {
        FairSlotBook.Offer memory o = _offer(1);
        vm.prank(owner); token.approve(address(book), 0);
        _accepted(_bookData(o, 1), "willPay body-reverts");
        FairSlotBook.BookIntent memory i = _intent(o, 1);
        bytes memory shopSig = _shopSig(o);
        bytes memory ownerSig = _sig(OWNER_PK, book.hashBookIntent(i));
        vm.expectRevert(FairSlotBook.InsufficientAllowance.selector);
        vm.prank(KEY);
        book.book(o, shopSig, i, ownerSig, FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
        assertEq(sponsor.used(KEY), 1);
        assertEq(sponsor.spentWei(KEY), 500_000 * PRICE);
    }

    function testMalformedCalldataAndSelfCallGuard() public {
        bytes memory data = _bookData(_offer(1), 1);
        bytes memory malformed = bytes.concat(data);
        assembly { mstore(add(malformed, 324), not(0)) }
        _denied(malformed, FairSlotSponsor.Reason.MalformedCalldata);
        _denied(abi.encodePacked(FairSlotBook.book.selector, hex"0000"),
            FairSlotSponsor.Reason.MalformedCalldata);
        _denied(abi.encodePacked(FairSlotBook.cancel.selector, hex"0000"),
            FairSlotSponsor.Reason.MalformedCalldata);
        _denied(abi.encodePacked(FairSlotBook.rate.selector, hex"0000"),
            FairSlotSponsor.Reason.MalformedCalldata);
        PaymentContext memory ctx = _ctx(data);
        vm.expectRevert(abi.encodeWithSelector(FairSlotSponsor.Denied.selector, FairSlotSponsor.Reason.BadCall));
        sponsor.check(ctx);
        ctx.calls[0].data = new bytes(sponsor.MAX_CALLDATA() + 1);
        _denied(ctx.calls[0].data, FairSlotSponsor.Reason.BadCall);
    }

    function testFuzzMalformedNeverEscapesDenied(bytes calldata randomData, uint8 choice) public {
        vm.assume(randomData.length <= sponsor.MAX_CALLDATA() - 4);
        bytes4 selector = choice % 3 == 0 ? FairSlotBook.book.selector
            : choice % 3 == 1 ? FairSlotBook.cancel.selector : FairSlotBook.rate.selector;
        bytes memory data = bytes.concat(selector, randomData);
        PaymentContext memory ctx = _ctx(data);
        FairSlotSponsor.Reason reason = _reason(ctx);
        uint256 beforeUsed = sponsor.used(KEY);
        vm.prank(KEY);
        try sponsor.willPay(ctx) returns (bool accepted) {
            assertTrue(accepted);
            assertEq(uint256(reason), uint256(FairSlotSponsor.Reason.None));
        } catch (bytes memory err) {
            assertTrue(reason != FairSlotSponsor.Reason.None);
            assertGe(err.length, 36);
            bytes4 deniedSelector;
            assembly { deniedSelector := mload(add(err, 32)) }
            assertEq(deniedSelector, FairSlotSponsor.Denied.selector);
            assertEq(uint256(abi.decode(_sliceReason(err), (FairSlotSponsor.Reason))), uint256(reason));
            assertEq(sponsor.used(KEY), beforeUsed);
        }
    }

    function _sliceReason(bytes memory err) private pure returns (bytes memory result) {
        result = new bytes(32);
        for (uint256 j; j < 32; ++j) result[j] = err[j + 4];
    }
}
