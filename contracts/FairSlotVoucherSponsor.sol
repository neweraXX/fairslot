// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Call, PaymentContext, IERC165, ISponsor} from "./interfaces/ISponsor.sol";
import {ISponsorRegistry} from "./interfaces/ISponsorRegistry.sol";
import {FairSlotBook} from "./FairSlotBook.sol";

contract FairSlotVoucherSponsor is Ownable, EIP712, IERC165, ISponsor {
    uint256 public constant MAX_CALLDATA = 16_384;
    uint8 public constant BUCKET_COUNT = 64;
    bytes32 public constant VOUCHER_TYPEHASH = keccak256(
        "Voucher(address sender,uint64 txNonce,uint64 gasLimit,uint256 maxFeePerGas,"
        "address to,bytes32 dataHash,uint64 epoch)"
    );

    error ZeroAddress();
    error InvalidSelector();
    error RegistryPriceMismatch();
    error TransferFailed();
    error RenounceDisabled();

    event Sponsored(address indexed sender, uint64 nonce, uint256 reservedWei);
    event EpochBumped(uint64 epoch);
    event VaultMaxGasPriceSet(uint256 price);

    address public immutable book;
    ISponsorRegistry public immutable registry;
    address public voucherSigner;
    uint256 public maxTxPerSender;
    uint256 public maxBudgetPerSender;
    uint256 public bucketCap;
    uint256 public maxFeeCap;
    uint64 public currentEpoch;
    bool public paused;
    mapping(bytes4 => bool) public allowed;
    mapping(bytes4 => uint64) public gasCap;
    mapping(address => uint256) public used;
    mapping(address => uint256) public spent;
    mapping(uint8 => uint256) public bucketSpent;

    constructor(address book_, ISponsorRegistry registry_) Ownable(msg.sender) EIP712("FairSlotSponsor", "1") {
        if (book_ == address(0) || address(registry_) == address(0)) revert ZeroAddress();
        book = book_;
        registry = registry_;
    }

    function voucherDigest(
        address sender, uint64 txNonce, uint64 gasLimit, uint256 maxFeePerGas,
        address to, bytes32 dataHash, uint64 epoch
    ) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(
            VOUCHER_TYPEHASH, sender, txNonce, gasLimit, maxFeePerGas, to, dataHash, epoch
        )));
    }

    function willPay(PaymentContext calldata ctx) external returns (bool) {
        if (paused) return false;
        if (msg.sender != ctx.sender) return false;
        if (ctx.chainId != block.chainid) return false;
        if (ctx.calls.length != 1) return false;
        Call calldata target = ctx.calls[0];
        if (target.value != 0) return false;
        if (target.to != book || target.data.length < 4) return false;
        bytes4 selector = bytes4(target.data[:4]);
        if (!allowed[selector]) return false;
        if (ctx.gasLimit > gasCap[selector] || ctx.maxFeePerGas > maxFeeCap) return false;
        if (target.data.length > MAX_CALLDATA) return false;
        if (ctx.payerData.length != 65 || voucherSigner == address(0)) return false;

        bytes32 digest = voucherDigest(
            ctx.sender, ctx.nonce, ctx.gasLimit, ctx.maxFeePerGas,
            target.to, keccak256(target.data), currentEpoch
        );
        (address signer, ECDSA.RecoverError error,) = ECDSA.tryRecover(digest, ctx.payerData);
        if (error != ECDSA.RecoverError.NoError || signer != voucherSigner) return false;

        uint256 gasLimit = uint256(ctx.gasLimit);
        if (gasLimit != 0 && ctx.maxFeePerGas > type(uint256).max / gasLimit) return false;
        uint256 reserved = gasLimit * ctx.maxFeePerGas;
        address sender = ctx.sender;
        if (used[sender] >= maxTxPerSender) return false;
        uint256 senderSpent = spent[sender];
        if (senderSpent > maxBudgetPerSender || reserved > maxBudgetPerSender - senderSpent) return false;
        uint8 bucket = uint8(uint160(sender) % BUCKET_COUNT);
        uint256 bucketUsed = bucketSpent[bucket];
        if (bucketUsed > bucketCap || reserved > bucketCap - bucketUsed) return false;

        used[sender] += 1;
        spent[sender] = senderSpent + reserved;
        bucketSpent[bucket] = bucketUsed + reserved;
        emit Sponsored(sender, ctx.nonce, reserved);
        return true;
    }

    function setVoucherSigner(address signer) external onlyOwner { voucherSigner = signer; }

    function setLimits(uint256 txLimit, uint256 budget, uint256 cap) external onlyOwner {
        maxTxPerSender = txLimit;
        maxBudgetPerSender = budget;
        bucketCap = cap;
    }

    function setAllowed(bytes4 selector, uint64 cap, bool enabled) external onlyOwner {
        if (selector != FairSlotBook.book.selector && selector != FairSlotBook.cancel.selector
            && selector != FairSlotBook.rate.selector) revert InvalidSelector();
        allowed[selector] = enabled;
        gasCap[selector] = cap;
    }

    function bumpEpoch() external onlyOwner {
        currentEpoch += 1;
        emit EpochBumped(currentEpoch);
    }

    function pause() external onlyOwner { paused = true; }
    function unpause() external onlyOwner { paused = false; }
    function renounceOwnership() public view override onlyOwner { revert RenounceDisabled(); }

    function fundVault() external payable onlyOwner {
        registry.lockFor{value: msg.value}(address(this));
    }

    function setVaultMaxGasPrice(uint256 price) external onlyOwner {
        registry.setMaxGasPrice(price);
        if (registry.maxGasPriceOf(address(this)) != price) revert RegistryPriceMismatch();
        maxFeeCap = price;
        emit VaultMaxGasPriceSet(price);
    }

    function requestVaultWithdrawal(uint256 amount) external onlyOwner { registry.withdraw(amount); }

    function claimVaultWithdrawal(address payable to) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        uint256 beforeBalance = address(this).balance;
        registry.claim();
        uint256 received = address(this).balance - beforeBalance;
        (bool ok,) = to.call{value: received}("");
        if (!ok) revert TransferFailed();
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == type(IERC165).interfaceId || id == type(ISponsor).interfaceId;
    }

    receive() external payable {}
}
