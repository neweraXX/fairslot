// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {FairSlotBook} from "../contracts/FairSlotBook.sol";
import {FairSlotToken} from "../contracts/FairSlotToken.sol";

/// @dev Exports Solidity-computed EIP-712 digests for the TypeScript SDK tests.
contract DigestVectorsTest is Test {
    function testWriteDigestVectors() public {
        FairSlotToken token = new FairSlotToken();
        FairSlotBook book = new FairSlotBook(token, address(0xFEE));
        address owner = address(0xA11CE);
        address shop = address(0xBEEF);
        address executor = address(0xCAFE);
        bytes32 resourceId = bytes32(uint256(1));
        bytes32 bookingId = bytes32(uint256(2));
        bytes32 commentHash = bytes32(uint256(3));
        uint64 deadline = 1_900_000_000;

        FairSlotBook.Offer memory offer = FairSlotBook.Offer({
            shop: shop,
            resourceId: resourceId,
            start: 1_800_000_000,
            end: 1_800_001_800,
            deposit: 5_000_000,
            cancelBy: 1_799_999_000,
            feeBps: 125,
            offerId: 17,
            expiry: 1_799_000_000
        });
        bytes32 offerStructHash = book.hashOffer(offer);
        bytes32 offerDigest = keccak256(abi.encodePacked("\x19\x01", book.domainSeparator(), offerStructHash));

        FairSlotBook.BookIntent memory bookIntent = FairSlotBook.BookIntent({
            offerHash: offerStructHash,
            owner: owner,
            executor: executor,
            nonce: 257,
            deadline: deadline
        });
        FairSlotBook.CustomerAction memory action = FairSlotBook.CustomerAction({
            bookingId: bookingId,
            action: 2,
            stars: 5,
            commentHash: commentHash,
            executor: executor,
            nonce: 513,
            deadline: deadline
        });
        FairSlotBook.ShopCancel memory shopCancel = FairSlotBook.ShopCancel({
            bookingId: bookingId,
            executor: executor,
            nonce: 769,
            deadline: deadline
        });
        FairSlotBook.RevokeOffer memory revoke = FairSlotBook.RevokeOffer({
            offerId: 17,
            executor: executor,
            nonce: 1025,
            deadline: deadline
        });
        FairSlotBook.Withdraw memory withdrawIntent = FairSlotBook.Withdraw({
            amount: 42_000,
            executor: executor,
            nonce: 1281,
            deadline: deadline
        });
        bytes32 bookIntentDigest = book.hashBookIntent(bookIntent);
        bytes32 actionDigest = book.hashCustomerAction(action);
        bytes32 shopCancelDigest = book.hashShopCancel(shopCancel);
        bytes32 revokeDigest = book.hashRevokeOffer(revoke);
        bytes32 withdrawDigest = book.hashWithdraw(withdrawIntent);
        bytes32 claimStructHash = keccak256(
            abi.encode(token.CLAIM_TYPEHASH(), owner, executor, uint256(1537), deadline)
        );
        bytes32 claimDigest = keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), claimStructHash));
        bytes32 permitStructHash = keccak256(
            abi.encode(
                keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
                owner,
                address(book),
                5_000_000,
                0,
                uint256(deadline)
            )
        );
        bytes32 permitDigest = keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), permitStructHash));

        string memory json = string.concat(
            '{"chainId":', vm.toString(block.chainid),
            ',"book":"', vm.toString(address(book)),
            '","token":"', vm.toString(address(token)),
            '","offerStructHash":"', vm.toString(offerStructHash),
            '","offerDigest":"', vm.toString(offerDigest),
            '","bookIntentDigest":"', vm.toString(bookIntentDigest),
            '","customerActionDigest":"', vm.toString(actionDigest),
            '","shopCancelDigest":"', vm.toString(shopCancelDigest),
            '","revokeOfferDigest":"', vm.toString(revokeDigest),
            '","withdrawDigest":"', vm.toString(withdrawDigest),
            '","claimDigest":"', vm.toString(claimDigest),
            '","permitDigest":"', vm.toString(permitDigest), '"}'
        );
        vm.writeJson(json, "sdk/test/vectors/contracts.json");
    }
}
