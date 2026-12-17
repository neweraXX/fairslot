// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {Call, PaymentContext, IERC165, ISponsor} from "./interfaces/ISponsor.sol";
import {ISponsorRegistry} from "./interfaces/ISponsorRegistry.sol";
import {FairSlotBook} from "./FairSlotBook.sol";
import {SponsorPolicy} from "./lib/SponsorPolicy.sol";

contract FairSlotSponsor is Ownable, Pausable, IERC165, ISponsor, SponsorPolicy {
    uint256 public constant MAX_CALLDATA = 16_384;
    uint256 public constant WATER_GAS = 1000 * 20_000_000;

    // Keep this public enum in lockstep with SponsorPolicy.PolicyReason.
    enum Reason {
        None, Paused, SenderMismatch, WrongChain, BadCall, CallNotAllowed,
        KeyLimit, KeyBudget, FeeTooHigh, GasTooHigh, MalformedCalldata,
        BadExecutor, IntentExpired, OfferExpired, BadOffer, InvalidOffer, SlotTaken,
        OfferRevoked, NonceUsed, BadShopSignature, BadOwnerSignature,
        BadAction, BadStars, WrongBookingState, TooLateToCancel,
        TooEarlyToRate, AlreadyRated
    }

    error Denied(Reason reason);
    error ZeroAddress();
    error NotManager();
    error AlreadyGranted();
    error NotGranted();
    error GrantUsed();
    error InvalidSelector();
    error PoolCapExceeded();
    error PoolCapUnbacked();
    error ManagerSubCapExceeded();
    error TransferFailed();
    error RenounceDisabled();

    ISponsorRegistry public immutable registry;
    address public immutable book;
    address public manager;
    uint256 public poolCap;
    uint256 public totalGranted;
    uint256 public managerSubCap;
    uint256 public managerGranted;

    mapping(address => bool) public granted;
    mapping(address => bool) public everGranted;
    mapping(address => uint256) public txLimit;
    mapping(address => uint256) public budgetWei;
    mapping(address => uint256) public used;
    mapping(address => uint256) public spentWei;
    mapping(bytes4 => bool) public allowedSelector;
    mapping(bytes4 => uint64) public gasCap;

    modifier onlyManager() {
        if (msg.sender != manager) revert NotManager();
        _;
    }

    constructor(address book_, ISponsorRegistry registry_) Ownable(msg.sender) {
        if (book_ == address(0) || address(registry_) == address(0)) revert ZeroAddress();
        book = book_;
        registry = registry_;
    }

    function setManager(address newManager) external onlyOwner {
        if (newManager == address(0)) revert ZeroAddress();
        manager = newManager;
    }

    function setManagerSubCap(uint256 cap) external onlyOwner {
        if (cap < managerGranted) revert ManagerSubCapExceeded();
        managerSubCap = cap;
    }

    function setPoolCap(uint256 cap) external onlyOwner {
        if (cap < totalGranted) revert PoolCapExceeded();
        _requireBacked(cap);
        poolCap = cap;
    }

    function grant(address key, uint256 limit, uint256 budget) external onlyManager {
        if (key == address(0)) revert ZeroAddress();
        if (everGranted[key]) revert AlreadyGranted();
        if (budget > poolCap - totalGranted) revert PoolCapExceeded();
        if (budget > managerSubCap - managerGranted) revert ManagerSubCapExceeded();
        _requireBacked(poolCap);
        granted[key] = true;
        everGranted[key] = true;
        txLimit[key] = limit;
        budgetWei[key] = budget;
        totalGranted += budget;
        managerGranted += budget;
    }

    function expire(address key) external onlyManager {
        if (!granted[key]) revert NotGranted();
        if (used[key] != 0 || spentWei[key] != 0) revert GrantUsed();
        uint256 budget = budgetWei[key];
        totalGranted -= budget;
        managerGranted -= budget;
        delete granted[key];
        delete txLimit[key];
        delete budgetWei[key];
    }

    function pause() external onlyOwner { _pause(); }
    function unpause() external onlyOwner { _unpause(); }
    function renounceOwnership() public override onlyOwner { revert RenounceDisabled(); }

    function setAllowed(bytes4 selector, uint64 cap, bool allowed) external onlyOwner {
        if (selector != FairSlotBook.book.selector && selector != FairSlotBook.cancel.selector
            && selector != FairSlotBook.rate.selector) revert InvalidSelector();
        allowedSelector[selector] = allowed;
        gasCap[selector] = cap;
    }

    function fundVault() external payable onlyOwner {
        registry.lockFor{value: msg.value}(address(this));
        _requireBacked(poolCap);
    }

    function setVaultMaxGasPrice(uint256 price) external onlyOwner {
        registry.setMaxGasPrice(price);
        _requireBacked(poolCap);
    }

    function requestVaultWithdrawal(uint256 amount) external onlyOwner {
        registry.withdraw(amount);
        _requireBacked(poolCap);
    }

    function claimVaultWithdrawal(address payable to) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        uint256 beforeBalance = address(this).balance;
        registry.claim();
        uint256 received = address(this).balance - beforeBalance;
        (bool ok,) = to.call{value: received}("");
        if (!ok) revert TransferFailed();
    }

    receive() external payable {}

    function maxFeeCap() public view returns (uint256) {
        return registry.maxGasPriceOf(address(this));
    }

    function waterLevel() public view returns (uint256) {
        return WATER_GAS * maxFeeCap();
    }

    function _requireBacked(uint256 cap) internal view {
        uint256 locked = registry.lockedBalanceOf(address(this));
        uint256 water = waterLevel();
        if (locked < water || cap > locked - water) revert PoolCapUnbacked();
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == type(IERC165).interfaceId || id == type(ISponsor).interfaceId;
    }

    /// @dev The caller argument lets preflight predict the node's sender check.
    function _preflight(PaymentContext calldata ctx, address caller) internal view returns (Reason) {
        if (paused()) return Reason.Paused;
        if (caller != ctx.sender) return Reason.SenderMismatch;
        if (ctx.chainId != block.chainid) return Reason.WrongChain;
        if (ctx.calls.length != 1) return Reason.BadCall;
        Call calldata target = ctx.calls[0];
        if (target.value != 0 || target.data.length < 4 || target.data.length > MAX_CALLDATA) {
            return Reason.BadCall;
        }
        bytes4 selector = bytes4(target.data[:4]);
        if (target.to != book || !allowedSelector[selector]) return Reason.CallNotAllowed;
        if (!granted[ctx.sender] || used[ctx.sender] >= txLimit[ctx.sender]) return Reason.KeyLimit;
        if (ctx.gasLimit != 0 && ctx.maxFeePerGas > type(uint256).max / ctx.gasLimit) {
            return Reason.KeyBudget;
        }
        uint256 reserved = uint256(ctx.gasLimit) * ctx.maxFeePerGas;
        uint256 spent = spentWei[ctx.sender];
        if (spent > budgetWei[ctx.sender] || reserved > budgetWei[ctx.sender] - spent) {
            return Reason.KeyBudget;
        }
        if (ctx.maxFeePerGas > maxFeeCap()) return Reason.FeeTooHigh;
        if (ctx.gasLimit > gasCap[selector]) return Reason.GasTooHigh;
        try this.check(ctx) returns (Reason reason) { return reason; }
        catch { return Reason.MalformedCalldata; }
    }

    /// @dev External self-call contains ABI decoding and Book reads so malformed data cannot escape.
    function check(PaymentContext calldata ctx) external view returns (Reason) {
        if (msg.sender != address(this)) revert Denied(Reason.BadCall);
        bytes calldata data = ctx.calls[0].data;
        bytes4 selector = bytes4(data[:4]);
        FairSlotBook target = FairSlotBook(book);
        if (selector == FairSlotBook.book.selector) return Reason(uint8(_checkBook(target, data, ctx.sender)));
        if (selector == FairSlotBook.cancel.selector) return Reason(uint8(_checkCancel(target, data, ctx.sender)));
        return Reason(uint8(_checkRate(target, data, ctx.sender)));
    }

    function preflight(PaymentContext calldata ctx) external view returns (Reason) {
        return _preflight(ctx, msg.sender);
    }

    function willPay(PaymentContext calldata ctx) external returns (bool) {
        Reason reason = _preflight(ctx, msg.sender);
        if (reason != Reason.None) revert Denied(reason);
        used[ctx.sender] += 1;
        spentWei[ctx.sender] += uint256(ctx.gasLimit) * ctx.maxFeePerGas;
        return true;
    }
}
