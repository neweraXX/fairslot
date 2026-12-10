// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {FairSlotBook} from "../../contracts/FairSlotBook.sol";
import {FairSlotToken} from "../../contracts/FairSlotToken.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {FeeOnTransferToken, ReenteringToken} from "../mocks/AdversarialTokens.sol";

contract TokenAttackTest is Test {
    uint256 private constant OWNER_PK = 0xA111;
    uint256 private constant SHOP_PK = 0xB222;
    address private owner;
    address private shop;
    address private executor = address(0xE0);
    address private treasury = address(0xF0);

    function _offer() private view returns (FairSlotBook.Offer memory o) {
        uint64 start = uint64(((block.timestamp / 1800) + 5) * 1800);
        o = FairSlotBook.Offer(shop, bytes32(uint256(9)), start, start + 1800, 100, start - 1800, 100, 1, start - 1);
    }
    function _sign(bytes32 digest, uint256 pk) private pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }
    function _book(FairSlotBook b, FairSlotBook.Offer memory o, uint256 nonce) private returns (bytes32 id) {
        FairSlotBook.BookIntent memory i = FairSlotBook.BookIntent(b.hashOffer(o), owner, executor, nonce, uint64(block.timestamp + 1000));
        bytes memory shopSig = _sign(keccak256(abi.encodePacked("\x19\x01", b.domainSeparator(), b.hashOffer(o))), SHOP_PK);
        bytes memory ownerSig = _sign(b.hashBookIntent(i), OWNER_PK);
        vm.prank(executor);
        id = b.book(o, shopSig, i, ownerSig, FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
    }

    function setUp() public { owner = vm.addr(OWNER_PK); shop = vm.addr(SHOP_PK); }

    function testFeeOnTransferTokenRejectedAndStateRolledBack() public {
        FeeOnTransferToken token = new FeeOnTransferToken();
        FairSlotBook b = new FairSlotBook(token, treasury);
        token.mint(owner, 1000);
        vm.prank(owner); token.approve(address(b), type(uint256).max);
        FairSlotBook.Offer memory o = _offer();
        FairSlotBook.BookIntent memory i = FairSlotBook.BookIntent(b.hashOffer(o), owner, executor, 10, uint64(block.timestamp + 100));
        bytes memory shopSig = _sign(keccak256(abi.encodePacked("\x19\x01", b.domainSeparator(), b.hashOffer(o))), SHOP_PK);
        bytes memory ownerSig = _sign(b.hashBookIntent(i), OWNER_PK);
        vm.expectRevert(FairSlotBook.FeeOnTransferUnsupported.selector);
        vm.prank(executor); b.book(o, shopSig, i, ownerSig, FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
        assertEq(b.totalLiabilities(), 0);
        assertEq(token.balanceOf(address(b)), 0);
    }

    function testRefundCallbackReentryIsRejectedByGuard() public {
        ReenteringToken token = new ReenteringToken();
        FairSlotBook b = new FairSlotBook(token, treasury);
        token.mint(owner, 1000);
        vm.prank(owner); token.approve(address(b), type(uint256).max);
        FairSlotBook.Offer memory o = _offer();
        bytes32 id = _book(b, o, 11);
        token.configureCall(b, abi.encodeCall(b.cancelSelf, (id)));
        vm.warp(o.cancelBy - 1);
        vm.prank(owner); b.cancelSelf(id);
        assertTrue(token.attempted());
        assertTrue(token.blocked());
        assertEq(token.revertSelector(), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(b.totalLiabilities(), 0);
    }

    function testWithdrawCallbackReentryIsRejectedByGuard() public {
        ReenteringToken token = new ReenteringToken();
        FairSlotBook b = new FairSlotBook(token, treasury);
        token.mint(owner, 1000);
        vm.prank(owner); token.approve(address(b), type(uint256).max);
        FairSlotBook.Offer memory o = _offer();
        bytes32 id = _book(b, o, 21);
        vm.warp(o.end); b.settle(id);

        FairSlotBook.Withdraw memory nested = FairSlotBook.Withdraw(1, address(token), 23, type(uint64).max);
        bytes memory nestedSig = _sign(b.hashWithdraw(nested), SHOP_PK);
        token.configureCall(b, abi.encodeCall(b.withdraw, (nested, nestedSig)));
        FairSlotBook.Withdraw memory outer = FairSlotBook.Withdraw(1, executor, 22, type(uint64).max);
        bytes memory outerSig = _sign(b.hashWithdraw(outer), SHOP_PK);
        vm.prank(executor); b.withdraw(outer, outerSig);

        assertTrue(token.attempted());
        assertTrue(token.blocked());
        assertEq(token.revertSelector(), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(b.shopBalance(shop), 98);
    }

    function testPermitFrontRunStillAllowsBook() public {
        FairSlotToken token = new FairSlotToken();
        FairSlotBook b = new FairSlotBook(token, treasury);
        uint64 claimDeadline = uint64(block.timestamp + 1000);
        bytes32 claimStruct = keccak256(abi.encode(token.CLAIM_TYPEHASH(), owner, address(this), uint256(1), claimDeadline));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), claimStruct)));
        token.claimFor(owner, claimDeadline, 1, abi.encodePacked(r, s, v));

        FairSlotBook.Offer memory o = _offer();
        FairSlotBook.BookIntent memory intent = FairSlotBook.BookIntent(b.hashOffer(o), owner, address(this), 2, uint64(block.timestamp + 1000));
        bytes memory shopSig = _sign(keccak256(abi.encodePacked("\x19\x01", b.domainSeparator(), b.hashOffer(o))), SHOP_PK);
        bytes memory ownerSig = _sign(b.hashBookIntent(intent), OWNER_PK);
        uint256 permitDeadline = block.timestamp + 500;
        bytes32 permitStruct = keccak256(abi.encode(keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"), owner, address(b), uint256(o.deposit), token.nonces(owner), permitDeadline));
        (v, r, s) = vm.sign(OWNER_PK, keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), permitStruct)));
        vm.prank(address(0xBAD)); token.permit(owner, address(b), o.deposit, permitDeadline, v, r, s);
        b.book(o, shopSig, intent, ownerSig, FairSlotBook.PermitData(true, o.deposit, permitDeadline, v, r, s));
        assertEq(token.balanceOf(address(b)), o.deposit);
        assertEq(b.totalLiabilities(), o.deposit);
    }

    function testBadPermitAndMissingAllowanceUsesAllowanceError() public {
        FairSlotToken token = new FairSlotToken();
        FairSlotBook b = new FairSlotBook(token, treasury);
        uint64 claimDeadline = uint64(block.timestamp + 1000);
        bytes32 claimStruct = keccak256(abi.encode(token.CLAIM_TYPEHASH(), owner, address(this), uint256(2), claimDeadline));
        bytes memory claimSig = _sign(keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), claimStruct)), OWNER_PK);
        token.claimFor(owner, claimDeadline, 2, claimSig);
        FairSlotBook.Offer memory o = _offer();
        FairSlotBook.BookIntent memory intent = FairSlotBook.BookIntent(b.hashOffer(o), owner, address(this), 3, uint64(block.timestamp + 1000));
        bytes memory shopSig = _sign(keccak256(abi.encodePacked("\x19\x01", b.domainSeparator(), b.hashOffer(o))), SHOP_PK);
        bytes memory ownerSig = _sign(b.hashBookIntent(intent), OWNER_PK);
        vm.expectRevert(FairSlotBook.InsufficientAllowance.selector);
        b.book(o, shopSig, intent, ownerSig, FairSlotBook.PermitData(true, o.deposit, block.timestamp + 1000, 27, bytes32(uint256(1)), bytes32(uint256(1))));
    }
}
