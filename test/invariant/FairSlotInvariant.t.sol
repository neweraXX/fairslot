// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {FairSlotBook} from "../../contracts/FairSlotBook.sol";

contract InvariantUSD is ERC20 {
    constructor() ERC20("Invariant USD", "IUSD") {}
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}

contract FairSlotHandler is Test {
    uint256 private constant OWNER_PK = 0x991122;
    uint256 private constant SHOP_PK = 0x881133;
    address public immutable owner = vm.addr(OWNER_PK);
    address public immutable shop = vm.addr(SHOP_PK);
    InvariantUSD public immutable token;
    FairSlotBook public immutable book;

    uint256 public ghostLiabilities;
    uint256 public totalSupplyAtStart;
    uint256 public nextNonce = 1;
    uint256 public created;
    bytes32[] public knownBookings;
    bytes32[] public knownSlots;
    mapping(bytes32 => bool) public selfBooking;
    mapping(bytes32 => uint256) public rateCount;
    uint256[11] public successfulCalls;

    function knownBookingsLength() external view returns (uint256) { return knownBookings.length; }
    function knownSlotsLength() external view returns (uint256) { return knownSlots.length; }

    constructor() {
        token = new InvariantUSD();
        book = new FairSlotBook(token, address(this));
        token.mint(owner, 1e15);
        token.mint(address(this), 1e15);
        totalSupplyAtStart = token.totalSupply();
        token.approve(address(book), type(uint256).max);
        vm.prank(owner); token.approve(address(book), type(uint256).max);
    }

    function _offer(uint128 deposit, bool self_) private returns (FairSlotBook.Offer memory o) {
        created++;
        uint64 start = uint64((block.timestamp / 1800 + 5) * 1800);
        o = FairSlotBook.Offer(shop, bytes32(created), start, start + 1800, deposit, start - 900, 500, created, start - 1);
        if (self_) o.resourceId = bytes32(created + 1e6);
    }

    function _typed(bytes32 structHash) private view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", book.domainSeparator(), structHash));
    }

    function _sign(uint256 pk, bytes32 digest) private pure returns (bytes memory sig) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        sig = abi.encodePacked(r, s, v);
    }

    function _record(bytes32 id, FairSlotBook.Offer memory o, bool self_) private {
        ghostLiabilities += o.deposit;
        knownBookings.push(id);
        knownSlots.push(keccak256(abi.encode(shop, o.resourceId, o.start)));
        selfBooking[id] = self_;
    }

    function _makeBook(bool self_) private returns (bytes32 id) {
        FairSlotBook.Offer memory o = _offer(100_000, self_);
        bytes memory shopSig = _sign(SHOP_PK, _typed(book.hashOffer(o)));
        if (self_) {
            id = book.bookSelf(o, shopSig, nextNonce++);
        } else {
            uint256 nonce = nextNonce++;
            FairSlotBook.BookIntent memory i = FairSlotBook.BookIntent(book.hashOffer(o), owner, address(this), nonce, uint64(block.timestamp + 1 days));
            id = book.book(o, shopSig, i, _sign(OWNER_PK, book.hashBookIntent(i)), FairSlotBook.PermitData(false, 0, 0, 0, 0, 0));
        }
        _record(id, o, self_);
    }

    function _pick(uint256 seed, bool selfOnly, bool fundedOnly) private view returns (bytes32 id) {
        uint256 n = knownBookings.length;
        if (n == 0) return bytes32(0);
        for (uint256 j; j < n; ++j) {
            id = knownBookings[(seed + j) % n];
            (FairSlotBook.BookingState state,,,,,,,,,) = book.bookings(id);
            if (selfBooking[id] == selfOnly && (!fundedOnly || state == FairSlotBook.BookingState.FUNDED)) return id;
        }
        return bytes32(0);
    }

    function _ensureFunded(uint256 seed, bool self_) private returns (bytes32 id) {
        id = _pick(seed, self_, true);
        if (id == bytes32(0)) id = _makeBook(self_);
    }

    function opBook(uint256) external {
        _makeBook(false);
        successfulCalls[0]++;
    }
    function opBookSelf(uint256) external {
        _makeBook(true);
        successfulCalls[1]++;
    }
    function opCancel(uint256 seed) external {
        bytes32 id = _ensureFunded(seed, false);
        (,,,,,, uint64 cancelBy,,,) = book.bookings(id);
        if (block.timestamp >= cancelBy) vm.warp(cancelBy - 1);
        FairSlotBook.CustomerAction memory a = FairSlotBook.CustomerAction(id, 1, 0, bytes32(0), address(this), nextNonce++, uint64(block.timestamp + 1 days));
        book.cancel(a, _sign(OWNER_PK, book.hashCustomerAction(a)));
        ghostLiabilities -= 100_000;
        successfulCalls[2]++;
    }
    function opCancelSelf(uint256 seed) external {
        bytes32 id = _ensureFunded(seed, true);
        (,,,,,, uint64 cancelBy,,,) = book.bookings(id);
        if (block.timestamp >= cancelBy) vm.warp(cancelBy - 1);
        book.cancelSelf(id);
        ghostLiabilities -= 100_000;
        successfulCalls[3]++;
    }
    function opShopCancel(uint256 seed) external {
        bytes32 id = _ensureFunded(seed, false);
        (,,,, uint64 start,,,,,) = book.bookings(id);
        if (block.timestamp >= start) vm.warp(start - 1);
        FairSlotBook.ShopCancel memory c = FairSlotBook.ShopCancel(id, address(this), nextNonce++, uint64(block.timestamp + 1 days));
        book.shopCancel(c, _sign(SHOP_PK, book.hashShopCancel(c)));
        ghostLiabilities -= 100_000;
        successfulCalls[4]++;
    }
    function opSettle(uint256 seed) external {
        bytes32 id = _ensureFunded(seed, false);
        (,,,,, uint64 end,,,,) = book.bookings(id);
        if (block.timestamp < end) vm.warp(end);
        book.settle(id);
        successfulCalls[5]++;
    }
    function opRate(uint256 seed) external {
        bytes32 id;
        uint256 n = knownBookings.length;
        for (uint256 j; j < n; ++j) {
            bytes32 candidate = knownBookings[(seed + j) % n];
            (FairSlotBook.BookingState candidateState,,,,,,,,, bool candidateRated) = book.bookings(candidate);
            if (!selfBooking[candidate] && !candidateRated && (candidateState == FairSlotBook.BookingState.FUNDED || candidateState == FairSlotBook.BookingState.SETTLED || candidateState == FairSlotBook.BookingState.SHOP_CANCELLED)) {
                id = candidate;
                break;
            }
        }
        if (id == bytes32(0)) id = _makeBook(false);
        (FairSlotBook.BookingState state, address bookingOwner,,,, uint64 end,,,, bool rated) = book.bookings(id);
        if (rated) revert("selected rated booking");
        if (state == FairSlotBook.BookingState.FUNDED && block.timestamp < end) vm.warp(end);
        FairSlotBook.CustomerAction memory a = FairSlotBook.CustomerAction(id, 2, 4, keccak256("invariant"), address(this), nextNonce++, uint64(block.timestamp + 1 days));
        uint256 pk = bookingOwner == owner ? OWNER_PK : 0;
        require(pk != 0, "unexpected invariant owner");
        book.rate(a, _sign(pk, book.hashCustomerAction(a)));
        rateCount[id]++;
        successfulCalls[6]++;
    }
    function opWithdraw(uint256 seed) external {
        if (book.shopBalance(shop) == 0) {
            bytes32 id = _makeBook(false);
            (,,,,, uint64 end,,,,) = book.bookings(id);
            vm.warp(end);
            book.settle(id);
        }
        uint256 amount = book.shopBalance(shop);
        FairSlotBook.Withdraw memory w = FairSlotBook.Withdraw(amount, address(this), nextNonce++, uint64(block.timestamp + 1 days));
        book.withdraw(w, _sign(SHOP_PK, book.hashWithdraw(w)));
        ghostLiabilities -= amount;
        successfulCalls[7]++;
        seed;
    }
    function opWithdrawFees(uint256 seed) external {
        if (book.feeBalance() == 0) {
            bytes32 id = _makeBook(false);
            (,,,,, uint64 end,,,,) = book.bookings(id);
            vm.warp(end);
            book.settle(id);
        }
        uint256 amount = book.feeBalance();
        book.withdrawFees(amount);
        ghostLiabilities -= amount;
        successfulCalls[8]++;
        seed;
    }
    function opDonate(uint256 raw) external {
        uint256 amount = raw % 1000 + 1;
        require(token.transfer(address(book), amount), "donation transfer failed");
        successfulCalls[9]++;
    }
    function opWarp(uint256 raw) external {
        vm.warp(block.timestamp + raw % 3 days);
        successfulCalls[10]++;
    }
}

contract FairSlotInvariantTest is Test {
    FairSlotHandler private handler;
    FairSlotBook private book;
    InvariantUSD private token;

    function setUp() public {
        handler = new FairSlotHandler();
        book = handler.book();
        token = handler.token();
        targetContract(address(handler));
    }

    function testHandlerCanReachEverySuccessfulBranch() public {
        handler.opBook(1);
        handler.opBookSelf(2);
        handler.opCancel(3);
        handler.opCancelSelf(4);
        handler.opShopCancel(5);
        handler.opSettle(6);
        handler.opRate(7);
        handler.opWithdraw(8);
        handler.opWithdrawFees(9);
        handler.opDonate(10);
        handler.opWarp(11);
        for (uint256 i; i < 11; ++i) assertGt(handler.successfulCalls(i), 0);
    }

    function invariantAllAccountingAndStateProperties() public view {
        assertGe(token.balanceOf(address(book)), book.totalLiabilities());
        assertEq(handler.ghostLiabilities(), book.totalLiabilities());
        assertEq(token.totalSupply(), handler.totalSupplyAtStart());
        assertEq(
            token.balanceOf(handler.owner()) + token.balanceOf(address(handler)) + token.balanceOf(handler.shop()) + token.balanceOf(address(book)),
            token.totalSupply()
        );
        for (uint256 i; i < handler.knownSlotsLength(); ++i) {
            bytes32 key = handler.knownSlots(i);
            if (book.slotState(key) == FairSlotBook.SlotState.BOOKED) {
                bytes32 id = book.slotBooking(key);
                (FairSlotBook.BookingState state,,,,,,,,,) = book.bookings(id);
                assertTrue(state == FairSlotBook.BookingState.FUNDED || state == FairSlotBook.BookingState.SETTLED);
            }
        }
        for (uint256 i; i < handler.knownBookingsLength(); ++i) assertLe(handler.rateCount(handler.knownBookings(i)), 1);
    }

    function afterInvariant() public view {
        for (uint256 i; i < 11; ++i) {
            uint256 count = handler.successfulCalls(i);
            console2.log("handler successful calls", i, count);
        }
    }
}
