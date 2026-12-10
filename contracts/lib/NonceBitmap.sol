// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

library NonceBitmap {
    error NonceUsed();

    function used(mapping(address => mapping(uint256 => uint256)) storage bitmap, address signer, uint256 nonce)
        internal
        view
        returns (bool)
    {
        return bitmap[signer][nonce >> 8] & (uint256(1) << (nonce & 255)) != 0;
    }

    function consume(mapping(address => mapping(uint256 => uint256)) storage bitmap, address signer, uint256 nonce)
        internal
    {
        uint256 word = nonce >> 8;
        uint256 mask = uint256(1) << (nonce & 255);
        if (bitmap[signer][word] & mask != 0) revert NonceUsed();
        bitmap[signer][word] |= mask;
    }
}
