// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {FairSlotBook} from "../../contracts/FairSlotBook.sol";

contract FairSlotBookBuggy is FairSlotBook {
    constructor(IERC20 token_, address treasury_) FairSlotBook(token_, treasury_) {}

    function settle(bytes32 bookingId) external override nonReentrant {
        Booking storage b = bookings[bookingId];
        if (b.state != BookingState.FUNDED) revert WrongState();
        if (block.timestamp < b.end) revert TooEarly();
        b.state = BookingState.SETTLED;
        uint256 fee = uint256(b.deposit) * b.feeBps / 10_000;
        feeBalance += fee;
        // Mutation: intentionally omit shopBalance[b.shop] credit.
        emit Settled(bookingId, b.shop, 0, fee);
    }
}
