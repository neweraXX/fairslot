// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface ISponsorRegistry {
    event Locked(address indexed payer, uint256 amount, uint256 newBalance);
    event MaxGasPriceSet(address indexed payer, uint256 maxGasPrice);

    function lock() external payable;
    function lockFor(address payer) external payable;
    function setMaxGasPrice(uint256 maxGasPrice) external;
    function withdraw(uint256 amount) external;
    function claim() external;
    function lockedBalanceOf(address payer) external view returns (uint256);
    function maxGasPriceOf(address payer) external view returns (uint256);
    function withdrawalOf(address payer) external view returns (uint256 amount, uint256 readyBlock);
}
