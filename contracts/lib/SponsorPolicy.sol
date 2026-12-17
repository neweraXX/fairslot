// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {FairSlotBook} from "../FairSlotBook.sol";

/// @dev Book state and signature checks. ABI decoding is isolated by the sponsor's try/catch.
abstract contract SponsorPolicy {
    enum PolicyReason {
        None, Paused, SenderMismatch, WrongChain, BadCall, CallNotAllowed,
        KeyLimit, KeyBudget, FeeTooHigh, GasTooHigh, MalformedCalldata,
        BadExecutor, IntentExpired, OfferExpired, BadOffer, InvalidOffer, SlotTaken,
        OfferRevoked, NonceUsed, BadShopSignature, BadOwnerSignature,
        BadAction, BadStars, WrongBookingState, TooLateToCancel,
        TooEarlyToRate, AlreadyRated
    }

    function _validSigner(bytes32 digest, bytes memory sig, address expected) private pure returns (bool) {
        if (sig.length != 65) return false;
        (address signer, ECDSA.RecoverError error,) = ECDSA.tryRecover(digest, sig);
        return error == ECDSA.RecoverError.NoError && signer == expected;
    }

    function _checkBook(FairSlotBook book, bytes calldata data, address sender) internal view returns (PolicyReason) {
        (FairSlotBook.Offer memory offer, bytes memory shopSig, FairSlotBook.BookIntent memory intent,
            bytes memory ownerSig,) = abi.decode(data[4:],
                (FairSlotBook.Offer, bytes, FairSlotBook.BookIntent, bytes, FairSlotBook.PermitData));
        if (intent.executor != sender) return PolicyReason.BadExecutor;
        if (intent.deadline < block.timestamp) return PolicyReason.IntentExpired;
        if (offer.expiry < block.timestamp) return PolicyReason.OfferExpired;
        bytes32 offerHash = book.hashOffer(offer);
        if (intent.offerHash != offerHash) return PolicyReason.BadOffer;
        if (offer.shop == address(0) || offer.deposit == 0 || offer.feeBps > book.MAX_FEE_BPS()
            || offer.start % book.SLOT_LEN() != 0 || uint256(offer.start) + book.SLOT_LEN() != offer.end
            || offer.cancelBy > offer.start || block.timestamp >= offer.start) return PolicyReason.InvalidOffer;
        if (book.slotState(keccak256(abi.encode(offer.shop, offer.resourceId, offer.start)))
            != FairSlotBook.SlotState.AVAILABLE) return PolicyReason.SlotTaken;
        if (book.revokedOffer(offer.shop, offer.offerId)) return PolicyReason.OfferRevoked;
        if (book.usedNonce(intent.owner, intent.nonce)) return PolicyReason.NonceUsed;
        bytes32 shopDigest = keccak256(abi.encodePacked("\x19\x01", book.domainSeparator(), offerHash));
        if (!_validSigner(shopDigest, shopSig, offer.shop)) return PolicyReason.BadShopSignature;
        if (!_validSigner(book.hashBookIntent(intent), ownerSig, intent.owner)) return PolicyReason.BadOwnerSignature;
        return PolicyReason.None;
    }

    function _checkCancel(FairSlotBook book, bytes calldata data, address sender) internal view returns (PolicyReason) {
        (FairSlotBook.CustomerAction memory action, bytes memory sig) =
            abi.decode(data[4:], (FairSlotBook.CustomerAction, bytes));
        if (action.action != 1) return PolicyReason.BadAction;
        if (action.executor != sender) return PolicyReason.BadExecutor;
        if (action.deadline < block.timestamp) return PolicyReason.IntentExpired;
        (FairSlotBook.BookingState state, address owner,,,,, uint64 cancelBy,,,) = book.bookings(action.bookingId);
        if (state != FairSlotBook.BookingState.FUNDED) return PolicyReason.WrongBookingState;
        if (block.timestamp >= cancelBy) return PolicyReason.TooLateToCancel;
        if (book.usedNonce(owner, action.nonce)) return PolicyReason.NonceUsed;
        if (!_validSigner(book.hashCustomerAction(action), sig, owner)) return PolicyReason.BadOwnerSignature;
        return PolicyReason.None;
    }

    function _checkRate(FairSlotBook book, bytes calldata data, address sender) internal view returns (PolicyReason) {
        (FairSlotBook.CustomerAction memory action, bytes memory sig) =
            abi.decode(data[4:], (FairSlotBook.CustomerAction, bytes));
        if (action.action != 2) return PolicyReason.BadAction;
        if (action.stars < 1 || action.stars > 5) return PolicyReason.BadStars;
        if (action.executor != sender) return PolicyReason.BadExecutor;
        if (action.deadline < block.timestamp) return PolicyReason.IntentExpired;
        (FairSlotBook.BookingState state, address owner,,,, uint64 end,,,, bool rated) =
            book.bookings(action.bookingId);
        if (rated) return PolicyReason.AlreadyRated;
        bool shopCancelled = state == FairSlotBook.BookingState.SHOP_CANCELLED;
        if (!shopCancelled && state != FairSlotBook.BookingState.FUNDED
            && state != FairSlotBook.BookingState.SETTLED) return PolicyReason.WrongBookingState;
        if (!shopCancelled && block.timestamp < end) return PolicyReason.TooEarlyToRate;
        if (book.usedNonce(owner, action.nonce)) return PolicyReason.NonceUsed;
        if (!_validSigner(book.hashCustomerAction(action), sig, owner)) return PolicyReason.BadOwnerSignature;
        return PolicyReason.None;
    }
}
