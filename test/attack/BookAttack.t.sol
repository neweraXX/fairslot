// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {FairSlotBook} from "../../contracts/FairSlotBook.sol";

contract AttackUSD is ERC20 {
    constructor() ERC20("Attack USD", "AUSD") {}
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}

contract BookAttackTest is Test {
    uint256 private constant A_PK = 0xA100;
    uint256 private constant B_PK = 0xB200;
    uint256 private constant SHOP_A_PK = 0xA500;
    uint256 private constant SHOP_B_PK = 0xB500;
    address private ownerA;
    address private ownerB;
    address private shopA;
    address private shopB;
    address private treasury = address(0xFEE);
    address private relayer = address(0xE0);
    AttackUSD private token;
    FairSlotBook private book;

    function setUp() public {
        ownerA = vm.addr(A_PK); ownerB = vm.addr(B_PK);
        shopA = vm.addr(SHOP_A_PK); shopB = vm.addr(SHOP_B_PK);
        token = new AttackUSD(); book = new FairSlotBook(token, treasury);
        token.mint(ownerA, 1000); token.mint(ownerB, 1000);
        vm.prank(ownerA); token.approve(address(book), type(uint256).max);
        vm.prank(ownerB); token.approve(address(book), type(uint256).max);
    }

    function _sign(uint256 pk, bytes32 digest) private pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }
    function _typed(bytes32 h) private view returns (bytes32) { return keccak256(abi.encodePacked("\x19\x01", book.domainSeparator(), h)); }
    function _offer(address shop, bytes32 resource, uint256 offerId) private view returns (FairSlotBook.Offer memory o) {
        uint64 start = uint64((block.timestamp / 1800 + 5) * 1800);
        o = FairSlotBook.Offer(shop, resource, start, start + 1800, 100, start - 900, 100, offerId, start - 1);
    }
    function _shopSig(FairSlotBook.Offer memory o, uint256 pk) private view returns (bytes memory) { return _sign(pk, _typed(book.hashOffer(o))); }
    function _book(address owner, uint256 ownerPk, FairSlotBook.Offer memory o, uint256 nonce) private returns (bytes32 id) {
        FairSlotBook.BookIntent memory i = FairSlotBook.BookIntent(book.hashOffer(o), owner, relayer, nonce, type(uint64).max);
        bytes memory sigOwner = _sign(ownerPk, book.hashBookIntent(i));
        uint256 shopPk = o.shop == shopA ? SHOP_A_PK : SHOP_B_PK;
        bytes memory sigShop = _shopSig(o, shopPk);
        vm.prank(relayer);
        id = book.book(o, sigShop, i, sigOwner, FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
    }

    function testWrongExecutorAndCrossOwnerAndCrossShopSignatures() public {
        FairSlotBook.Offer memory o = _offer(shopB, bytes32(uint256(1)), 1);
        FairSlotBook.BookIntent memory intent = FairSlotBook.BookIntent(book.hashOffer(o), ownerB, relayer, 1, uint64(block.timestamp + 100));
        bytes memory sigShop = _shopSig(o, SHOP_B_PK);
        bytes memory sigOwnerA = _sign(A_PK, book.hashBookIntent(intent));
        vm.expectRevert(FairSlotBook.NotExecutor.selector);
        book.book(o, sigShop, intent, sigOwnerA, FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
        vm.expectRevert(FairSlotBook.BadSignature.selector);
        vm.prank(relayer); book.book(o, sigShop, intent, sigOwnerA, FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));

        bytes memory wrongShop = _shopSig(o, SHOP_A_PK);
        bytes memory sigOwnerB = _sign(B_PK, book.hashBookIntent(intent));
        vm.expectRevert(FairSlotBook.BadSignature.selector);
        vm.prank(relayer); book.book(o, wrongShop, intent, sigOwnerB, FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
    }

    function testUnauthorizedWithdrawalAndFakeTreasury() public {
        FairSlotBook.Offer memory o = _offer(shopB, bytes32(uint256(2)), 2);
        bytes32 id = _book(ownerB, B_PK, o, 2);
        vm.warp(o.end); book.settle(id);
        FairSlotBook.Withdraw memory w = FairSlotBook.Withdraw(1, relayer, 3, o.end + 100);
        bytes memory wrong = _sign(A_PK, book.hashWithdraw(w));
        bytes memory shopSig = _sign(SHOP_B_PK, book.hashWithdraw(w));
        vm.expectRevert(FairSlotBook.InsufficientBalance.selector);
        vm.prank(relayer); book.withdraw(w, wrong);
        vm.expectRevert(FairSlotBook.NotExecutor.selector);
        book.withdraw(w, shopSig);
        vm.expectRevert(FairSlotBook.NotTreasury.selector);
        vm.prank(address(0xBAD)); book.withdrawFees(0);
        assertEq(book.shopBalance(shopB), 99);
    }

    function testShopSignatureCannotAuthorizeCustomerCancelOrRate() public {
        FairSlotBook.Offer memory o = _offer(shopB, bytes32(uint256(3)), 3);
        bytes32 id = _book(ownerB, B_PK, o, 3);
        FairSlotBook.CustomerAction memory cancelAction = FairSlotBook.CustomerAction(id, 1, 0, bytes32(0), relayer, 4, type(uint64).max);
        bytes memory shopSig = _sign(SHOP_B_PK, book.hashCustomerAction(cancelAction));
        vm.expectRevert(FairSlotBook.BadSignature.selector);
        vm.prank(relayer); book.cancel(cancelAction, shopSig);
        vm.warp(o.end);
        FairSlotBook.CustomerAction memory rateAction = FairSlotBook.CustomerAction(id, 2, 5, bytes32(0), relayer, 5, type(uint64).max);
        shopSig = _sign(SHOP_B_PK, book.hashCustomerAction(rateAction));
        vm.expectRevert(FairSlotBook.BadSignature.selector);
        vm.prank(relayer); book.rate(rateAction, shopSig);
    }

    function testSameSlotCompetitionAndJunkCalldataRevert() public {
        FairSlotBook.Offer memory a = _offer(shopA, bytes32(uint256(44)), 10);
        FairSlotBook.Offer memory b = a; b.offerId = 11;
        _book(ownerA, A_PK, a, 10);
        FairSlotBook.BookIntent memory i = FairSlotBook.BookIntent(book.hashOffer(b), ownerB, relayer, 11, type(uint64).max);
        bytes memory shopSig = _shopSig(b, SHOP_A_PK);
        bytes memory ownerSig = _sign(B_PK, book.hashBookIntent(i));
        vm.expectRevert(FairSlotBook.SlotTaken.selector);
        vm.prank(relayer); book.book(b, shopSig, i, ownerSig, FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
        (bool ok,) = address(book).call(hex"deadbeef");
        assertFalse(ok);
    }
}
