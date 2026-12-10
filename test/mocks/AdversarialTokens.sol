// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {FairSlotBook} from "../../contracts/FairSlotBook.sol";

contract FeeOnTransferToken is ERC20 {
    constructor() ERC20("Fee Token", "FEE") {}
    function mint(address to, uint256 amount) external { _mint(to, amount); }
    function _update(address from, address to, uint256 amount) internal override {
        if (from != address(0) && to != address(0) && amount != 0) {
            uint256 fee = amount / 100;
            super._update(from, to, amount - fee);
            if (fee != 0) super._update(from, address(0), fee);
        } else {
            super._update(from, to, amount);
        }
    }
}

contract ReenteringToken is ERC20 {
    FairSlotBook public target;
    bytes32 public bookingId;
    bytes public callbackData;
    bool public attempted;
    bool public blocked;
    bytes4 public revertSelector;

    constructor() ERC20("Callback Token", "CALL") {}
    function mint(address to, uint256 amount) external { _mint(to, amount); }
    function configure(FairSlotBook target_, bytes32 bookingId_) external {
        target = target_; bookingId = bookingId_;
        callbackData = abi.encodeCall(target_.settle, (bookingId_));
    }
    function configureCall(FairSlotBook target_, bytes calldata callData) external {
        target = target_; callbackData = callData;
    }
    function _update(address from, address to, uint256 amount) internal override {
        super._update(from, to, amount);
        if (from == address(target) && address(target) != address(0) && !attempted) {
            attempted = true;
            (bool ok, bytes memory result) = address(target).call(callbackData);
            blocked = !ok;
            if (result.length >= 4) {
                bytes4 selector;
                assembly { selector := mload(add(result, 32)) }
                revertSelector = selector;
            }
        }
    }
}
