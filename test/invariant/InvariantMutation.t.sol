// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {FairSlotBook} from "../../contracts/FairSlotBook.sol";
import {FairSlotBookBuggy} from "../mocks/FairSlotBookBuggy.sol";

contract MutationToken is ERC20 {
    constructor() ERC20("Mutation USD", "MUSD") {}
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}

contract InvariantMutationTest is Test {
    uint256 private constant OWNER_PK = 0x3111;
    uint256 private constant SHOP_PK = 0x4222;
    address private owner = vm.addr(OWNER_PK);
    address private shop = vm.addr(SHOP_PK);

    function assertReconciles(FairSlotBook target, bytes32 id) external view {
        uint256 independent = target.shopBalance(shop) + target.feeBalance();
        (FairSlotBook.BookingState state,,,,,,,,,) = target.bookings(id);
        if (state == FairSlotBook.BookingState.FUNDED) independent += 100;
        assertEq(independent, target.totalLiabilities());
    }

    function testLiabilityReconciliationDetectsMissingShopCreditMutation() public {
        MutationToken token = new MutationToken();
        FairSlotBookBuggy buggy = new FairSlotBookBuggy(token, address(0xFEE));
        token.mint(owner, 1000);
        vm.prank(owner); token.approve(address(buggy), type(uint256).max);

        uint64 start = uint64((block.timestamp / 1800 + 5) * 1800);
        FairSlotBook.Offer memory offer = FairSlotBook.Offer(shop, bytes32(uint256(1)), start, start + 1800, 100, start - 900, 500, 1, start - 1);
        FairSlotBook.BookIntent memory intent = FairSlotBook.BookIntent(buggy.hashOffer(offer), owner, address(this), 1, type(uint64).max);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SHOP_PK, keccak256(abi.encodePacked("\x19\x01", buggy.domainSeparator(), buggy.hashOffer(offer))));
        bytes memory shopSig = abi.encodePacked(r, s, v);
        (v, r, s) = vm.sign(OWNER_PK, buggy.hashBookIntent(intent));
        bytes memory ownerSig = abi.encodePacked(r, s, v);
        bytes32 id = buggy.book(offer, shopSig, intent, ownerSig, FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
        vm.warp(offer.end);
        buggy.settle(id);

        vm.expectRevert();
        this.assertReconciles(buggy, id);
    }
}
