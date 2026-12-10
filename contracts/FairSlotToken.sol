// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {NonceBitmap} from "./lib/NonceBitmap.sol";

contract FairSlotToken is ERC20, ERC20Permit {
    using NonceBitmap for mapping(address => mapping(uint256 => uint256));

    uint256 public constant CLAIM_AMOUNT = 50e6;
    bytes32 public constant CLAIM_TYPEHASH = keccak256(
        "Claim(address owner,address executor,uint256 nonce,uint64 deadline)"
    );
    mapping(address => bool) public claimed;
    mapping(address => mapping(uint256 => uint256)) private _nonces;

    error ClaimAlreadyUsed();
    error ClaimExpired();
    error BadSignature();

    constructor() ERC20("FairSlot USD", "fsUSD") ERC20Permit("FairSlot USD") {}

    function decimals() public pure override returns (uint8) { return 6; }

    function usedNonce(address signer, uint256 nonce) external view returns (bool) {
        return _nonces.used(signer, nonce);
    }

    function claimFor(address owner, uint64 deadline, uint256 nonce, bytes calldata sig) external {
        if (sig.length != 65) revert BadSignature();
        if (block.timestamp > deadline) revert ClaimExpired();
        if (claimed[owner]) revert ClaimAlreadyUsed();
        bytes32 structHash = keccak256(abi.encode(CLAIM_TYPEHASH, owner, msg.sender, nonce, deadline));
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(_hashTypedDataV4(structHash), sig);
        if (err != ECDSA.RecoverError.NoError) revert BadSignature();
        if (recovered != owner) revert BadSignature();
        _nonces.consume(owner, nonce);
        claimed[owner] = true;
        _mint(owner, CLAIM_AMOUNT);
    }
}
