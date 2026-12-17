// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC165, ISponsor} from "../../contracts/interfaces/ISponsor.sol";
import {ISponsorRegistry} from "../../contracts/interfaces/ISponsorRegistry.sol";

contract MockSponsorRegistry is ISponsorRegistry {
    uint256 public constant WITHDRAW_DELAY = 256;
    mapping(address => uint256) private _locked;
    mapping(address => uint256) private _maxGasPrice;
    mapping(address => uint256) private _pending;
    mapping(address => uint256) private _readyBlock;

    error InvalidSponsor();
    error InsufficientLocked();
    error WithdrawalPending();
    error NotReady();
    error TransferFailed();

    function lock() external payable {
        _lock(msg.sender);
    }

    function lockFor(address payer) external payable {
        _lock(payer);
    }

    function _lock(address payer) private {
        if (payer.code.length != 0) {
            _probe(payer, type(IERC165).interfaceId, true);
            _probe(payer, 0xffffffff, false);
            _probe(payer, type(ISponsor).interfaceId, true);
        }
        _locked[payer] += msg.value;
        emit Locked(payer, msg.value, _locked[payer]);
    }

    function _probe(address payer, bytes4 id, bool expected) private view {
        (bool ok, bytes memory result) = payer.staticcall{gas: 30_000}(
            abi.encodeWithSelector(IERC165.supportsInterface.selector, id)
        );
        if (!ok || result.length != 32 || abi.decode(result, (uint256)) != (expected ? 1 : 0)) {
            revert InvalidSponsor();
        }
    }

    function setMaxGasPrice(uint256 price) external {
        _maxGasPrice[msg.sender] = price;
        emit MaxGasPriceSet(msg.sender, price);
    }

    function withdraw(uint256 amount) external {
        if (_pending[msg.sender] != 0) revert WithdrawalPending();
        if (amount == 0 || amount > _locked[msg.sender]) revert InsufficientLocked();
        _locked[msg.sender] -= amount;
        _pending[msg.sender] = amount;
        _readyBlock[msg.sender] = block.number + WITHDRAW_DELAY;
    }

    function claim() external {
        uint256 amount = _pending[msg.sender];
        if (amount == 0 || block.number < _readyBlock[msg.sender]) revert NotReady();
        delete _pending[msg.sender];
        delete _readyBlock[msg.sender];
        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function lockedBalanceOf(address payer) external view returns (uint256) { return _locked[payer]; }
    function maxGasPriceOf(address payer) external view returns (uint256) { return _maxGasPrice[payer]; }
    function withdrawalOf(address payer) external view returns (uint256 amount, uint256 readyBlock) {
        return (_pending[payer], _readyBlock[payer]);
    }

    function waterLevel(address payer) external view returns (uint256) {
        return 1000 * 20_000_000 * _maxGasPrice[payer];
    }
}
