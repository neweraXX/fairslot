// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {FairSlotBook} from "../contracts/FairSlotBook.sol";

contract TestUSD is ERC20 {
    constructor() ERC20("Test USD", "TUSD") {}
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}

contract FairSlotBookTest is Test {
    uint256 internal constant OWNER_PK = 0xA11CE;
    uint256 internal constant SHOP_PK = 0xB0B;
    address internal owner;
    address internal shop;
    address internal relayer = address(0xCAFE);
    address internal treasury = address(0xFEE);
    TestUSD internal token;
    FairSlotBook internal book;

    function setUp() public {
        owner = vm.addr(OWNER_PK);
        shop = vm.addr(SHOP_PK);
        token = new TestUSD();
        book = new FairSlotBook(token, treasury);
        token.mint(owner, 1_000_000);
        vm.prank(owner); token.approve(address(book), type(uint256).max);
    }

    function _offer(uint256 id, uint128 deposit) internal view returns (FairSlotBook.Offer memory) {
        uint64 start = uint64(((block.timestamp / 1800) + 4) * 1800);
        return FairSlotBook.Offer(shop, keccak256("room"), start, start + 1800, deposit, start - 900, 500, id, start - 1);
    }

    function _typed(bytes32 structHash) internal view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", book.domainSeparator(), structHash));
    }

    function _shopSig(FairSlotBook.Offer memory o) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SHOP_PK, _typed(book.hashOffer(o)));
        return abi.encodePacked(r, s, v);
    }

    function _bookSigned(FairSlotBook.Offer memory o, uint256 nonce) internal returns (bytes32 id) {
        FairSlotBook.BookIntent memory intent = FairSlotBook.BookIntent(book.hashOffer(o), owner, relayer, nonce, type(uint64).max);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, book.hashBookIntent(intent));
        bytes memory sigShop = _shopSig(o);
        vm.prank(relayer);
        id = book.book(o, sigShop, intent, abi.encodePacked(r, s, v), FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
    }

    function testSignedBookCancelReopensSlotAndOldBookingCannotChangeResale() public {
        FairSlotBook.Offer memory o = _offer(1, 100);
        bytes32 oldId = _bookSigned(o, 7);
        bytes32 key = keccak256(abi.encode(shop, o.resourceId, o.start));
        assertEq(uint256(book.slotState(key)), uint256(FairSlotBook.SlotState.BOOKED));
        FairSlotBook.CustomerAction memory a = FairSlotBook.CustomerAction(oldId, 1, 0, bytes32(0), relayer, 22, uint64(block.timestamp + 100));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, book.hashCustomerAction(a));
        vm.prank(relayer); book.cancel(a, abi.encodePacked(r, s, v));
        assertEq(uint256(book.slotState(key)), uint256(FairSlotBook.SlotState.AVAILABLE));
        bytes32 newId = _bookSigned(o, 8);
        assertTrue(newId != oldId);
        assertEq(book.slotBooking(key), newId);
        vm.expectRevert(FairSlotBook.WrongState.selector); vm.prank(address(0x77)); book.settle(oldId);
        vm.expectRevert(FairSlotBook.WrongState.selector); vm.prank(owner); book.cancelSelf(oldId);
        FairSlotBook.ShopCancel memory staleShopCancel = FairSlotBook.ShopCancel(oldId, relayer, 23, type(uint64).max);
        (uint8 staleV, bytes32 staleR, bytes32 staleS) = vm.sign(SHOP_PK, book.hashShopCancel(staleShopCancel));
        vm.expectRevert(FairSlotBook.WrongState.selector);
        vm.prank(relayer); book.shopCancel(staleShopCancel, abi.encodePacked(staleR, staleS, staleV));
        assertEq(book.slotBooking(key), newId);
        assertEq(book.totalLiabilities(), 100);
    }

    function testBookRejectsExactlyAtStart() public {
        FairSlotBook.Offer memory o = _offer(1, 1);
        assertEq(o.start % 1800, 0); // Offer nằm đúng lưới: lỗi chỉ có thể đến từ việc đặt đúng lúc start
        o.expiry = o.start;          // chưa hết hạn tại start
        bytes memory sigShop = _shopSig(o);
        vm.warp(o.start);
        vm.expectRevert(FairSlotBook.BadOffer.selector);
        book.bookSelf(o, sigShop, 0);
    }

    function testValidGridOfferBooksAtStartMinusOne() public {
        FairSlotBook.Offer memory o = _offer(11, 10);
        bytes memory sig = _shopSig(o);
        vm.warp(o.start - 1);
        vm.prank(owner); bytes32 id = book.bookSelf(o, sig, 11);
        (FairSlotBook.BookingState state,,,,,,,,,) = book.bookings(id);
        assertEq(uint256(state), uint256(FairSlotBook.BookingState.FUNDED));
    }

    function testSettleRateSameEndAndRoundingDown() public {
        FairSlotBook.Offer memory o = _offer(1, 1);
        o.feeBps = 500;
        bytes32 id = _bookSigned(o, 9);
        vm.warp(o.end);
        FairSlotBook.CustomerAction memory a = FairSlotBook.CustomerAction(id, 2, 5, keccak256("ok"), relayer, 30, uint64(block.timestamp + 10));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, book.hashCustomerAction(a));
        vm.prank(relayer); book.rate(a, abi.encodePacked(r, s, v));
        vm.prank(address(0x123)); book.settle(id);
        (FairSlotBook.BookingState state,,,,,,,,, bool rated) = book.bookings(id);
        assertEq(uint256(state), uint256(FairSlotBook.BookingState.SETTLED));
        assertTrue(rated);
        assertEq(book.feeBalance(), 0);
        assertEq(book.shopBalance(shop), 1);
    }

    function testNonceBitmapBoundaryAndReplay() public {
        FairSlotBook.Offer memory o0 = _offer(0, 1);
        _bookSigned(o0, 0);
        assertTrue(book.usedNonce(owner, 0));
        FairSlotBook.Offer memory o1 = _offer(1, 1); o1.start += 1800; o1.end += 1800; o1.cancelBy += 1800; o1.expiry += 1800;
        _bookSigned(o1, 255);
        assertTrue(book.usedNonce(owner, 255));
        FairSlotBook.Offer memory o2 = _offer(2, 1); o2.start += 3600; o2.end += 3600; o2.cancelBy += 3600; o2.expiry += 3600;
        _bookSigned(o2, 256);
        assertTrue(book.usedNonce(owner, 256));
        FairSlotBook.Offer memory o3 = _offer(3, 1); o3.start += 5400; o3.end += 5400; o3.cancelBy += 5400; o3.expiry += 5400;
        _bookSigned(o3, type(uint256).max);
        assertTrue(book.usedNonce(owner, type(uint256).max));
    }

    function testTwoExecutorsRaceSameSignerNonceAndReplay() public {
        address executor2 = address(0xD00D);
        FairSlotBook.Offer memory a = _offer(901, 20); a.resourceId = bytes32(uint256(1));
        FairSlotBook.BookIntent memory i1 = FairSlotBook.BookIntent(book.hashOffer(a), owner, relayer, 902, uint64(block.timestamp + 100));
        bytes memory sig1 = _shopSig(a);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, book.hashBookIntent(i1));
        vm.prank(relayer); book.book(a, sig1, i1, abi.encodePacked(r, s, v), FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
        FairSlotBook.Offer memory b = _offer(903, 20); b.resourceId = bytes32(uint256(2)); b.start += 1800; b.end += 1800; b.cancelBy += 1800; b.expiry += 1800;
        FairSlotBook.BookIntent memory i2 = FairSlotBook.BookIntent(book.hashOffer(b), owner, executor2, 902, uint64(block.timestamp + 100));
        bytes memory sig2 = _shopSig(b);
        (v, r, s) = vm.sign(OWNER_PK, book.hashBookIntent(i2));
        vm.expectRevert(FairSlotBook.NonceUsed.selector);
        vm.prank(executor2); book.book(b, sig2, i2, abi.encodePacked(r, s, v), FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
        (v, r, s) = vm.sign(OWNER_PK, book.hashBookIntent(i2));
        vm.expectRevert(FairSlotBook.NonceUsed.selector);
        vm.prank(executor2); book.book(b, sig2, i2, abi.encodePacked(r, s, v), FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
    }

    function testSignedWithdrawalPaysShopNotExecutor() public {
        FairSlotBook.Offer memory o = _offer(1, 100);
        bytes32 id = _bookSigned(o, 77);
        vm.warp(o.end); book.settle(id);
        FairSlotBook.Withdraw memory w = FairSlotBook.Withdraw(95, relayer, 4, o.end + 100);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SHOP_PK, book.hashWithdraw(w));
        uint256 before_ = token.balanceOf(shop);
        vm.prank(relayer); book.withdraw(w, abi.encodePacked(r, s, v));
        assertEq(token.balanceOf(shop) - before_, 95);
        assertEq(book.totalLiabilities(), 5);
    }

    function testFuzzFeeAndNonce(uint128 deposit, uint16 feeBps, uint256 nonce) public {
        deposit = uint128(bound(deposit, 1, 1_000_000));
        feeBps = uint16(bound(feeBps, 0, 500));
        FairSlotBook.Offer memory o = _offer(99, deposit); o.feeBps = feeBps;
        bytes32 id = _bookSigned(o, nonce);
        vm.warp(o.end); book.settle(id);
        assertEq(book.feeBalance(), uint256(deposit) * feeBps / 10_000);
        assertEq(book.shopBalance(shop), uint256(deposit) - uint256(deposit) * feeBps / 10_000);
    }

    function testBookSelfAndCancelSelf() public {
        FairSlotBook.Offer memory o = _offer(201, 25);
        bytes memory sigShop = _shopSig(o);
        vm.prank(owner); bytes32 id = book.bookSelf(o, sigShop, 0);
        vm.prank(owner); book.cancelSelf(id);
        assertEq(token.balanceOf(owner), 1_000_000);
        assertEq(book.totalLiabilities(), 0);
    }

    function testShopCancelClosesSlotAndAllowsImmediateRating() public {
        FairSlotBook.Offer memory o = _offer(202, 70);
        bytes32 id = _bookSigned(o, 202);
        FairSlotBook.ShopCancel memory c = FairSlotBook.ShopCancel(id, relayer, 88, uint64(block.timestamp + 20000));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SHOP_PK, book.hashShopCancel(c));
        vm.prank(relayer); book.shopCancel(c, abi.encodePacked(r, s, v));
        bytes32 key = keccak256(abi.encode(shop, o.resourceId, o.start));
        assertEq(uint256(book.slotState(key)), uint256(FairSlotBook.SlotState.CLOSED));
        FairSlotBook.CustomerAction memory a = FairSlotBook.CustomerAction(id, 2, 4, keccak256("comment"), relayer, 99, uint64(block.timestamp + 20000));
        (v, r, s) = vm.sign(OWNER_PK, book.hashCustomerAction(a));
        vm.prank(relayer); book.rate(a, abi.encodePacked(r, s, v));
        (,,,,,,,,, bool rated) = book.bookings(id);
        assertTrue(rated);
        assertEq(book.totalLiabilities(), 0);
        FairSlotBook.Offer memory retry = o; retry.offerId = o.offerId + 1;
        bytes memory retrySig = _shopSig(retry);
        vm.expectRevert(FairSlotBook.SlotTaken.selector);
        vm.prank(owner); book.bookSelf(retry, retrySig, 1000);
    }

    function testRevokeOfferOnlyBlocksNewBooks() public {
        FairSlotBook.Offer memory o = _offer(203, 20);
        bytes32 existing = _bookSigned(o, 203);
        FairSlotBook.RevokeOffer memory rev = FairSlotBook.RevokeOffer(o.offerId, relayer, 2, uint64(block.timestamp + 20000));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SHOP_PK, book.hashRevokeOffer(rev));
        vm.prank(relayer); book.revokeOffer(rev, abi.encodePacked(r, s, v));
        (FairSlotBook.BookingState existingState,,,,,,,,,) = book.bookings(existing);
        assertEq(uint256(existingState), uint256(FairSlotBook.BookingState.FUNDED));
        FairSlotBook.Offer memory next = _offer(203, 20); next.start += 1800; next.end += 1800; next.cancelBy += 1800; next.expiry += 1800;
        bytes memory nextSig = _shopSig(next);
        vm.expectRevert(FairSlotBook.OfferIsRevoked.selector);
        vm.prank(owner); book.bookSelf(next, nextSig, 204);
    }

    function testWithdrawFeesRejectsNonTreasury() public {
        vm.expectRevert(FairSlotBook.NotTreasury.selector);
        vm.prank(address(0x123)); book.withdrawFees(0);
    }

    function testWithdrawRejectsAmountAboveShopBalance() public {
        FairSlotBook.Offer memory o = _offer(204, 100);
        bytes32 id = _bookSigned(o, 204);
        vm.warp(o.end); book.settle(id);
        FairSlotBook.Withdraw memory w = FairSlotBook.Withdraw(96, relayer, 205, o.end + 100);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SHOP_PK, book.hashWithdraw(w));
        vm.expectRevert(FairSlotBook.InsufficientBalance.selector);
        vm.prank(relayer); book.withdraw(w, abi.encodePacked(r, s, v));
    }

    function testDifferentOfferCannotTakeBookedSlot() public {
        FairSlotBook.Offer memory a = _offer(301, 1);
        _bookSigned(a, 301);
        FairSlotBook.Offer memory b = _offer(302, 1);
        b.offerId = 302;
        bytes memory sigShop = _shopSig(b);
        FairSlotBook.BookIntent memory intent = FairSlotBook.BookIntent(book.hashOffer(b), owner, relayer, 302, uint64(block.timestamp + 20));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, book.hashBookIntent(intent));
        vm.expectRevert(FairSlotBook.SlotTaken.selector);
        vm.prank(relayer); book.book(b, sigShop, intent, abi.encodePacked(r, s, v), FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
    }

    function testSignatureForDifferentBookContractRejected() public {
        FairSlotBook.Offer memory o = _offer(401, 1);
        FairSlotBook.BookIntent memory intent = FairSlotBook.BookIntent(book.hashOffer(o), owner, relayer, 401, uint64(block.timestamp + 100));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, book.hashBookIntent(intent));
        FairSlotBook other = new FairSlotBook(token, treasury);
        bytes memory shopSig = _shopSig(o);
        vm.expectRevert(FairSlotBook.BadSignature.selector);
        vm.prank(relayer); other.book(o, shopSig, intent, abi.encodePacked(r, s, v), FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
    }

    function testChangingOnlyChainIdRejectsBookIntent() public {
        FairSlotBook.Offer memory o = _offer(402, 1);
        FairSlotBook.BookIntent memory intent = FairSlotBook.BookIntent(book.hashOffer(o), owner, relayer, 402, type(uint64).max);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, book.hashBookIntent(intent));
        bytes memory shopSig = _shopSig(o);
        uint256 chain = block.chainid;
        vm.chainId(chain + 1);
        vm.expectRevert(FairSlotBook.BadSignature.selector);
        vm.prank(relayer); book.book(o, shopSig, intent, abi.encodePacked(r, s, v), FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
        vm.chainId(chain);
    }

    function testRevertsNotExecutor() public {
        FairSlotBook.Offer memory o = _offer(501, 10);
        FairSlotBook.BookIntent memory i = FairSlotBook.BookIntent(book.hashOffer(o), owner, relayer, 501, type(uint64).max);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, book.hashBookIntent(i));
        bytes memory shopSig = _shopSig(o);
        vm.expectRevert(FairSlotBook.NotExecutor.selector);
        book.book(o, shopSig, i, abi.encodePacked(r, s, v), FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
    }

    function testRevertsIntentExpired() public {
        FairSlotBook.Offer memory o = _offer(502, 10);
        FairSlotBook.BookIntent memory i = FairSlotBook.BookIntent(book.hashOffer(o), owner, relayer, 502, 0);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, book.hashBookIntent(i));
        bytes memory shopSig = _shopSig(o);
        vm.warp(2);
        vm.expectRevert(FairSlotBook.IntentExpired.selector);
        vm.prank(relayer); book.book(o, shopSig, i, abi.encodePacked(r, s, v), FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
    }

    function testRevertsOfferExpired() public {
        FairSlotBook.Offer memory o = _offer(503, 10); o.expiry = 0;
        bytes memory sig = _shopSig(o);
        vm.expectRevert(FairSlotBook.OfferExpired.selector);
        vm.prank(owner); book.bookSelf(o, sig, 503);
    }

    function testRevertsInsufficientAllowance() public {
        FairSlotBook.Offer memory o = _offer(504, 10);
        bytes memory sig = _shopSig(o);
        vm.prank(owner); token.approve(address(book), 0);
        vm.expectRevert(FairSlotBook.InsufficientAllowance.selector);
        vm.prank(owner); book.bookSelf(o, sig, 504);
    }

    function testRevertsCancelSelfByNonOwner() public {
        FairSlotBook.Offer memory o = _offer(505, 10);
        bytes32 id = _bookSigned(o, 505);
        vm.expectRevert(FairSlotBook.NotOwner.selector);
        vm.prank(address(0xBAD)); book.cancelSelf(id);
    }

    function testRevertsUsedOwnerNonceOnDifferentSlot() public {
        FairSlotBook.Offer memory first = _offer(601, 10); first.resourceId = bytes32(uint256(1));
        _bookSigned(first, 601);
        FairSlotBook.Offer memory next = _offer(602, 10); next.resourceId = bytes32(uint256(2));
        FairSlotBook.BookIntent memory i = FairSlotBook.BookIntent(book.hashOffer(next), owner, relayer, 601, type(uint64).max);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, book.hashBookIntent(i));
        bytes memory sig = _shopSig(next);
        vm.expectRevert(FairSlotBook.NonceUsed.selector);
        vm.prank(relayer); book.book(next, sig, i, abi.encodePacked(r, s, v), FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
    }

    function testRevertsBadCustomerAction() public {
        bytes32 id = _bookSigned(_offer(602, 10), 602);
        FairSlotBook.CustomerAction memory a = FairSlotBook.CustomerAction(id, 3, 0, bytes32(0), relayer, 603, type(uint64).max);
        vm.expectRevert(FairSlotBook.BadAction.selector);
        vm.prank(relayer); book.cancel(a, hex"00");
    }

    function testRevertsStarsOutsideOneToFive() public {
        bytes32 id = _bookSigned(_offer(603, 10), 603);
        FairSlotBook.CustomerAction memory a = FairSlotBook.CustomerAction(id, 2, 6, bytes32(0), relayer, 604, type(uint64).max);
        vm.expectRevert(FairSlotBook.BadStars.selector);
        vm.prank(relayer); book.rate(a, hex"00");
    }

    function testRevertsRatingBeforeEnd() public {
        bytes32 id = _bookSigned(_offer(604, 10), 604);
        FairSlotBook.CustomerAction memory a = FairSlotBook.CustomerAction(id, 2, 4, bytes32(0), relayer, 605, type(uint64).max);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, book.hashCustomerAction(a));
        vm.expectRevert(FairSlotBook.TooEarly.selector);
        vm.prank(relayer); book.rate(a, abi.encodePacked(r, s, v));
    }

    function testRevertsSettlementBeforeEnd() public {
        bytes32 id = _bookSigned(_offer(605, 10), 605);
        vm.expectRevert(FairSlotBook.TooEarly.selector);
        book.settle(id);
    }

    function testRevertsSecondRating() public {
        FairSlotBook.Offer memory o = _offer(606, 10);
        bytes32 id = _bookSigned(o, 606);
        FairSlotBook.ShopCancel memory c = FairSlotBook.ShopCancel(id, relayer, 607, type(uint64).max);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SHOP_PK, book.hashShopCancel(c));
        vm.prank(relayer); book.shopCancel(c, abi.encodePacked(r, s, v));
        FairSlotBook.CustomerAction memory a = FairSlotBook.CustomerAction(id, 2, 3, bytes32(0), relayer, 608, type(uint64).max);
        (v, r, s) = vm.sign(OWNER_PK, book.hashCustomerAction(a));
        vm.prank(relayer); book.rate(a, abi.encodePacked(r, s, v));
        a.nonce++;
        (v, r, s) = vm.sign(OWNER_PK, book.hashCustomerAction(a));
        vm.expectRevert(FairSlotBook.AlreadyRated.selector);
        vm.prank(relayer); book.rate(a, abi.encodePacked(r, s, v));
    }

    function testRevertsCustomerCancelAtCancelBy() public {
        FairSlotBook.Offer memory o = _offer(607, 10); o.cancelBy = o.start - 1;
        bytes32 id = _bookSigned(o, 607);
        vm.warp(o.cancelBy);
        FairSlotBook.CustomerAction memory a = FairSlotBook.CustomerAction(id, 1, 0, bytes32(0), relayer, 608, type(uint64).max);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, book.hashCustomerAction(a));
        vm.expectRevert(FairSlotBook.TooLate.selector);
        vm.prank(relayer); book.cancel(a, abi.encodePacked(r, s, v));
    }

    function testConstructorRejectsZeroToken() public {
        vm.expectRevert(FairSlotBook.ZeroAddress.selector);
        new FairSlotBook(TestUSD(address(0)), treasury);
    }

    function testConstructorRejectsZeroTreasury() public {
        vm.expectRevert(FairSlotBook.ZeroAddress.selector);
        new FairSlotBook(token, address(0));
    }

    function testBadOfferRejectsZeroShop() public {
        FairSlotBook.Offer memory o = _offer(701, 10); o.shop = address(0);
        vm.expectRevert(FairSlotBook.BadOffer.selector);
        vm.prank(owner); book.bookSelf(o, new bytes(0), 701);
    }

    function testBadOfferRejectsOffGridStart() public {
        FairSlotBook.Offer memory o = _offer(702, 10); o.start += 1; o.end += 1;
        vm.expectRevert(FairSlotBook.BadOffer.selector);
        vm.prank(owner); book.bookSelf(o, new bytes(0), 702);
    }

    function testBadOfferRejectsWrongEnd() public {
        FairSlotBook.Offer memory o = _offer(703, 10); o.end += 1;
        vm.expectRevert(FairSlotBook.BadOffer.selector);
        vm.prank(owner); book.bookSelf(o, new bytes(0), 703);
    }

    function testCustomerCancelAtCancelByMinusOneSucceeds() public {
        FairSlotBook.Offer memory o = _offer(801, 100);
        o.cancelBy = o.start - 1;
        bytes32 id = _bookSigned(o, 801);
        vm.warp(o.cancelBy - 1);
        FairSlotBook.CustomerAction memory a = FairSlotBook.CustomerAction(id, 1, 0, bytes32(0), relayer, 802, type(uint64).max);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, book.hashCustomerAction(a));
        vm.prank(relayer); book.cancel(a, abi.encodePacked(r, s, v));
        (FairSlotBook.BookingState state,,,,,,,,,) = book.bookings(id);
        assertEq(uint256(state), uint256(FairSlotBook.BookingState.CUSTOMER_CANCELLED));
    }

    function testShopCancelAtStartReverts() public {
        FairSlotBook.Offer memory o2 = _offer(803, 100); o2.resourceId = bytes32(uint256(803));
        bytes32 id2 = _bookSigned(o2, 803);
        FairSlotBook.ShopCancel memory c = FairSlotBook.ShopCancel(id2, relayer, 804, type(uint64).max);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SHOP_PK, book.hashShopCancel(c));
        vm.warp(o2.start);
        vm.expectRevert(FairSlotBook.TooLate.selector);
        vm.prank(relayer); book.shopCancel(c, abi.encodePacked(r, s, v));
    }

    function testSettleThenRateAndTimeFuzz() public {
        FairSlotBook.Offer memory o = _offer(805, 100);
        o.resourceId = bytes32(uint256(805));
        bytes32 id = _bookSigned(o, 805);
        vm.warp(o.end);
        vm.prank(address(0x909)); book.settle(id);
        FairSlotBook.CustomerAction memory a = FairSlotBook.CustomerAction(id, 2, 1, bytes32(0), relayer, 806, type(uint64).max);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, book.hashCustomerAction(a));
        vm.prank(relayer); book.rate(a, abi.encodePacked(r, s, v));
        (FairSlotBook.BookingState state,,,,,,,,, bool rated) = book.bookings(id);
        assertEq(uint256(state), uint256(FairSlotBook.BookingState.SETTLED));
        assertTrue(rated);
    }

    function testFuzzStarsAndOfferTime(uint8 stars, uint64 timeOffset) public {
        stars = uint8(bound(stars, 1, 5));
        FairSlotBook.Offer memory o = _offer(807, 50);
        o.resourceId = bytes32(uint256(807));
        bytes32 id = _bookSigned(o, 807);
        uint64 target = uint64(bound(timeOffset, o.end, o.end + 1 days));
        vm.warp(target);
        FairSlotBook.CustomerAction memory a = FairSlotBook.CustomerAction(id, 2, stars, bytes32(0), relayer, 808, type(uint64).max);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, book.hashCustomerAction(a));
        vm.prank(relayer); book.rate(a, abi.encodePacked(r, s, v));
    }
}
