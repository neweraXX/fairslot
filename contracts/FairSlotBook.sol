// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {NonceBitmap} from "./lib/NonceBitmap.sol";

contract FairSlotBook is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;
    using NonceBitmap for mapping(address => mapping(uint256 => uint256));

    uint16 public constant MAX_FEE_BPS = 500;
    uint64 public constant SLOT_LEN = 1800;
    uint256 private constant BPS = 10_000;

    bytes32 public constant OFFER_TYPEHASH = keccak256("Offer(address shop,bytes32 resourceId,uint64 start,uint64 end,uint128 deposit,uint64 cancelBy,uint16 feeBps,uint256 offerId,uint64 expiry)");
    bytes32 public constant BOOK_INTENT_TYPEHASH = keccak256("BookIntent(bytes32 offerHash,address owner,address executor,uint256 nonce,uint64 deadline)");
    bytes32 public constant CUSTOMER_ACTION_TYPEHASH = keccak256("CustomerAction(bytes32 bookingId,uint8 action,uint8 stars,bytes32 commentHash,address executor,uint256 nonce,uint64 deadline)");
    bytes32 public constant SHOP_CANCEL_TYPEHASH = keccak256("ShopCancel(bytes32 bookingId,address executor,uint256 nonce,uint64 deadline)");
    bytes32 public constant REVOKE_OFFER_TYPEHASH = keccak256("RevokeOffer(uint256 offerId,address executor,uint256 nonce,uint64 deadline)");
    bytes32 public constant WITHDRAW_TYPEHASH = keccak256("Withdraw(uint256 amount,address executor,uint256 nonce,uint64 deadline)");

    IERC20 public immutable token;
    address public immutable treasury;

    enum SlotState { AVAILABLE, BOOKED, CLOSED }
    enum BookingState { NONE, FUNDED, CUSTOMER_CANCELLED, SHOP_CANCELLED, SETTLED }
    struct Offer { address shop; bytes32 resourceId; uint64 start; uint64 end; uint128 deposit; uint64 cancelBy; uint16 feeBps; uint256 offerId; uint64 expiry; }
    struct BookIntent { bytes32 offerHash; address owner; address executor; uint256 nonce; uint64 deadline; }
    struct CustomerAction { bytes32 bookingId; uint8 action; uint8 stars; bytes32 commentHash; address executor; uint256 nonce; uint64 deadline; }
    struct ShopCancel { bytes32 bookingId; address executor; uint256 nonce; uint64 deadline; }
    struct RevokeOffer { uint256 offerId; address executor; uint256 nonce; uint64 deadline; }
    struct Withdraw { uint256 amount; address executor; uint256 nonce; uint64 deadline; }
    struct PermitData { bool use; uint256 value; uint256 deadline; uint8 v; bytes32 r; bytes32 s; }
    struct Booking { BookingState state; address owner; address shop; bytes32 resourceId; uint64 start; uint64 end; uint64 cancelBy; uint128 deposit; uint16 feeBps; bool rated; }

    mapping(bytes32 => SlotState) public slotState;
    mapping(bytes32 => bytes32) public slotBooking;
    mapping(bytes32 => Booking) public bookings;
    mapping(address => mapping(uint256 => uint256)) private _nonces;
    mapping(address => mapping(uint256 => bool)) public revokedOffer;
    mapping(address => uint256) public shopBalance;
    uint256 public feeBalance;
    uint256 public totalLiabilities;

    error ZeroAddress(); error BadOffer(); error OfferExpired(); error OfferIsRevoked(); error SlotTaken();
    error NotExecutor(); error NotOwner(); error IntentExpired(); error BadSignature(); error NonceUsed(); error WrongState();
    error TooLate(); error TooEarly(); error AlreadyRated(); error InsufficientBalance();
    error FeeOnTransferUnsupported(); error NotTreasury(); error BadAction(); error BadStars(); error InsufficientAllowance();

    event Booked(bytes32 indexed bookingId, address indexed owner, address indexed shop, bytes32 resourceId, uint64 start, uint64 end, uint256 deposit, uint16 feeBps, address executor);
    event CustomerCancelled(bytes32 indexed bookingId, address indexed owner);
    event ShopCancelled(bytes32 indexed bookingId, address indexed shop);
    event Settled(bytes32 indexed bookingId, address indexed shop, uint256 shopAmount, uint256 fee);
    event Rated(bytes32 indexed bookingId, address indexed shop, address indexed owner, uint8 stars, bytes32 commentHash, bool shopCancelled);
    event OfferRevoked(address indexed shop, uint256 indexed offerId);
    event Withdrawn(address indexed shop, uint256 amount);
    event FeesWithdrawn(address indexed treasury, uint256 amount);

    constructor(IERC20 token_, address treasury_) EIP712("FairSlot", "1") {
        if (address(token_) == address(0) || treasury_ == address(0)) revert ZeroAddress();
        token = token_; treasury = treasury_;
    }

    function usedNonce(address signer, uint256 nonce) external view returns (bool) { return _nonces.used(signer, nonce); }
    function domainSeparator() external view returns (bytes32) { return _domainSeparatorV4(); }

    function hashOffer(Offer calldata o) public pure returns (bytes32) { return _hashOffer(o); }
    function _hashOffer(Offer memory o) internal pure returns (bytes32) {
        return keccak256(abi.encode(OFFER_TYPEHASH, o.shop, o.resourceId, o.start, o.end, o.deposit, o.cancelBy, o.feeBps, o.offerId, o.expiry));
    }
    function hashBookIntent(BookIntent calldata x) external view returns (bytes32) { return _hashTypedDataV4(keccak256(abi.encode(BOOK_INTENT_TYPEHASH, x.offerHash, x.owner, x.executor, x.nonce, x.deadline))); }
    function hashCustomerAction(CustomerAction calldata x) external view returns (bytes32) { return _hashTypedDataV4(keccak256(abi.encode(CUSTOMER_ACTION_TYPEHASH, x.bookingId, x.action, x.stars, x.commentHash, x.executor, x.nonce, x.deadline))); }
    function hashShopCancel(ShopCancel calldata x) external view returns (bytes32) { return _hashTypedDataV4(keccak256(abi.encode(SHOP_CANCEL_TYPEHASH, x.bookingId, x.executor, x.nonce, x.deadline))); }
    function hashRevokeOffer(RevokeOffer calldata x) external view returns (bytes32) { return _hashTypedDataV4(keccak256(abi.encode(REVOKE_OFFER_TYPEHASH, x.offerId, x.executor, x.nonce, x.deadline))); }
    function hashWithdraw(Withdraw calldata x) external view returns (bytes32) { return _hashTypedDataV4(keccak256(abi.encode(WITHDRAW_TYPEHASH, x.amount, x.executor, x.nonce, x.deadline))); }

    function book(Offer calldata offer, bytes calldata sigShop, BookIntent calldata intent, bytes calldata sigOwner, PermitData calldata permitData) external nonReentrant returns (bytes32) {
        if (intent.executor != msg.sender) revert NotExecutor();
        if (block.timestamp > intent.deadline) revert IntentExpired();
        bytes32 offerHash_ = _hashOffer(offer);
        if (intent.offerHash != offerHash_) revert BadOffer();
        _validateOffer(offer);
        if (block.timestamp > offer.expiry) revert OfferExpired();
        if (revokedOffer[offer.shop][offer.offerId]) revert OfferIsRevoked();
        bytes32 key = _slotKey(offer.shop, offer.resourceId, offer.start);
        if (slotState[key] != SlotState.AVAILABLE) revert SlotTaken();
        if (_nonces.used(intent.owner, intent.nonce)) revert NonceUsed();
        if (_recover(_hashTypedDataV4(keccak256(abi.encode(BOOK_INTENT_TYPEHASH, intent.offerHash, intent.owner, intent.executor, intent.nonce, intent.deadline))), sigOwner) != intent.owner) revert BadSignature();
        if (_recover(_hashTypedDataV4(offerHash_), sigShop) != offer.shop) revert BadSignature();
        PermitData memory pd = permitData;
        return _book(offer, intent.owner, intent.nonce, msg.sender, pd, true);
    }

    function bookSelf(Offer calldata offer, bytes calldata sigShop, uint256 nonce) external nonReentrant returns (bytes32) {
        _validateOffer(offer);
        if (block.timestamp > offer.expiry) revert OfferExpired();
        if (revokedOffer[offer.shop][offer.offerId]) revert OfferIsRevoked();
        bytes32 key = _slotKey(offer.shop, offer.resourceId, offer.start);
        if (slotState[key] != SlotState.AVAILABLE) revert SlotTaken();
        if (_nonces.used(msg.sender, nonce)) revert NonceUsed();
        if (_recover(_hashTypedDataV4(_hashOffer(offer)), sigShop) != offer.shop) revert BadSignature();
        PermitData memory pd;
        return _book(offer, msg.sender, nonce, msg.sender, pd, false);
    }

    function _book(Offer calldata offer, address owner_, uint256 nonce, address executor, PermitData memory pd, bool usePermit) internal returns (bytes32 id) {
        bytes32 key = _slotKey(offer.shop, offer.resourceId, offer.start);
        id = keccak256(abi.encode(block.chainid, address(this), owner_, nonce));
        if (bookings[id].state != BookingState.NONE) revert WrongState();
        _nonces.consume(owner_, nonce);
        slotState[key] = SlotState.BOOKED;
        slotBooking[key] = id;
        bookings[id] = Booking(BookingState.FUNDED, owner_, offer.shop, offer.resourceId, offer.start, offer.end, offer.cancelBy, offer.deposit, offer.feeBps, false);
        totalLiabilities += offer.deposit;
        if (usePermit && pd.use) {
            try IERC20Permit(address(token)).permit(owner_, address(this), pd.value, pd.deadline, pd.v, pd.r, pd.s) {} catch {}
        }
        if (token.allowance(owner_, address(this)) < offer.deposit) revert InsufficientAllowance();
        uint256 beforeBalance = token.balanceOf(address(this));
        token.safeTransferFrom(owner_, address(this), offer.deposit);
        if (token.balanceOf(address(this)) - beforeBalance != offer.deposit) revert FeeOnTransferUnsupported();
        emit Booked(id, owner_, offer.shop, offer.resourceId, offer.start, offer.end, offer.deposit, offer.feeBps, executor);
    }

    function cancel(CustomerAction calldata a, bytes calldata sig) external nonReentrant {
        if (a.action != 1) revert BadAction();
        _checkIntent(a.executor, a.deadline);
        Booking storage b = bookings[a.bookingId];
        if (b.state != BookingState.FUNDED) revert WrongState();
        if (block.timestamp >= b.cancelBy) revert TooLate();
        _checkNonce(b.owner, a.nonce);
        if (_recover(_hashTypedDataV4(keccak256(abi.encode(CUSTOMER_ACTION_TYPEHASH, a.bookingId, a.action, a.stars, a.commentHash, a.executor, a.nonce, a.deadline))), sig) != b.owner) revert BadSignature();
        _nonces.consume(b.owner, a.nonce);
        _cancel(a.bookingId, b, false);
    }

    function cancelSelf(bytes32 bookingId) external nonReentrant {
        Booking storage b = bookings[bookingId];
        if (b.owner != msg.sender) revert NotOwner();
        if (b.state != BookingState.FUNDED) revert WrongState();
        if (block.timestamp >= b.cancelBy) revert TooLate();
        _cancel(bookingId, b, false);
    }

    function _cancel(bytes32 id, Booking storage b, bool byShop) internal {
        b.state = byShop ? BookingState.SHOP_CANCELLED : BookingState.CUSTOMER_CANCELLED;
        bytes32 key = _slotKey(b.shop, b.resourceId, b.start);
        if (slotBooking[key] == id) {
            if (byShop) slotState[key] = SlotState.CLOSED;
            else slotState[key] = SlotState.AVAILABLE;
        }
        totalLiabilities -= b.deposit;
        token.safeTransfer(b.owner, b.deposit);
        if (byShop) emit ShopCancelled(id, b.shop); else emit CustomerCancelled(id, b.owner);
    }

    function shopCancel(ShopCancel calldata c, bytes calldata sig) external nonReentrant {
        _checkIntent(c.executor, c.deadline);
        Booking storage b = bookings[c.bookingId];
        if (b.state != BookingState.FUNDED) revert WrongState();
        if (block.timestamp >= b.start) revert TooLate();
        _checkNonce(b.shop, c.nonce);
        if (_recover(_hashTypedDataV4(keccak256(abi.encode(SHOP_CANCEL_TYPEHASH, c.bookingId, c.executor, c.nonce, c.deadline))), sig) != b.shop) revert BadSignature();
        _nonces.consume(b.shop, c.nonce);
        _cancel(c.bookingId, b, true);
    }

    function settle(bytes32 bookingId) external virtual nonReentrant {
        Booking storage b = bookings[bookingId];
        if (b.state != BookingState.FUNDED) revert WrongState();
        if (block.timestamp < b.end) revert TooEarly();
        b.state = BookingState.SETTLED;
        uint256 fee = uint256(b.deposit) * b.feeBps / BPS;
        uint256 amount = uint256(b.deposit) - fee;
        shopBalance[b.shop] += amount;
        feeBalance += fee;
        emit Settled(bookingId, b.shop, amount, fee);
    }

    function rate(CustomerAction calldata a, bytes calldata sig) external nonReentrant {
        if (a.action != 2) revert BadAction();
        if (a.stars < 1 || a.stars > 5) revert BadStars();
        _checkIntent(a.executor, a.deadline);
        Booking storage b = bookings[a.bookingId];
        if (b.rated) revert AlreadyRated();
        bool shopCancelled = b.state == BookingState.SHOP_CANCELLED;
        if (!shopCancelled && b.state != BookingState.FUNDED && b.state != BookingState.SETTLED) revert WrongState();
        if (!shopCancelled && block.timestamp < b.end) revert TooEarly();
        _checkNonce(b.owner, a.nonce);
        if (_recover(_hashTypedDataV4(keccak256(abi.encode(CUSTOMER_ACTION_TYPEHASH, a.bookingId, a.action, a.stars, a.commentHash, a.executor, a.nonce, a.deadline))), sig) != b.owner) revert BadSignature();
        _nonces.consume(b.owner, a.nonce);
        b.rated = true;
        emit Rated(a.bookingId, b.shop, b.owner, a.stars, a.commentHash, shopCancelled);
    }

    function revokeOffer(RevokeOffer calldata r, bytes calldata sig) external nonReentrant {
        _checkIntent(r.executor, r.deadline);
        address shop = _recover(_hashTypedDataV4(keccak256(abi.encode(REVOKE_OFFER_TYPEHASH, r.offerId, r.executor, r.nonce, r.deadline))), sig);
        _checkNonce(shop, r.nonce);
        _nonces.consume(shop, r.nonce);
        revokedOffer[shop][r.offerId] = true;
        emit OfferRevoked(shop, r.offerId);
    }

    function withdraw(Withdraw calldata w, bytes calldata sig) external nonReentrant {
        _checkIntent(w.executor, w.deadline);
        address shop = _recover(_hashTypedDataV4(keccak256(abi.encode(WITHDRAW_TYPEHASH, w.amount, w.executor, w.nonce, w.deadline))), sig);
        _checkNonce(shop, w.nonce);
        if (w.amount > shopBalance[shop]) revert InsufficientBalance();
        _nonces.consume(shop, w.nonce);
        shopBalance[shop] -= w.amount;
        totalLiabilities -= w.amount;
        token.safeTransfer(shop, w.amount);
        emit Withdrawn(shop, w.amount);
    }

    function withdrawFees(uint256 amount) external nonReentrant {
        if (msg.sender != treasury) revert NotTreasury();
        if (amount > feeBalance) revert InsufficientBalance();
        feeBalance -= amount;
        totalLiabilities -= amount;
        token.safeTransfer(treasury, amount);
        emit FeesWithdrawn(treasury, amount);
    }

    function _validateOffer(Offer calldata o) internal view {
        if (o.shop == address(0) || o.deposit == 0 || o.feeBps > MAX_FEE_BPS || o.start % SLOT_LEN != 0 || uint256(o.start) + SLOT_LEN != o.end || o.cancelBy > o.start || block.timestamp >= o.start) revert BadOffer();
    }
    function _slotKey(address shop, bytes32 resourceId, uint64 start) internal pure returns (bytes32) { return keccak256(abi.encode(shop, resourceId, start)); }
    function _checkIntent(address executor, uint64 deadline) internal view { if (executor != msg.sender) revert NotExecutor(); if (block.timestamp > deadline) revert IntentExpired(); }
    function _checkNonce(address signer, uint256 nonce) internal view { if (_nonces.used(signer, nonce)) revert NonceUsed(); }
    function _recover(bytes32 digest, bytes calldata signature) internal pure returns (address signer) {
        if (signature.length != 65) revert BadSignature();
        ECDSA.RecoverError err;
        (signer, err,) = ECDSA.tryRecover(digest, signature);
        if (err != ECDSA.RecoverError.NoError) revert BadSignature();
    }
}
