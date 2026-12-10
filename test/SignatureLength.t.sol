// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {FairSlotBook} from "../contracts/FairSlotBook.sol";
import {FairSlotToken} from "../contracts/FairSlotToken.sol";

contract LengthUSD is ERC20 {
    constructor() ERC20("Length USD", "LUSD") {}
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}

contract SignatureLengthTest is Test {
    uint256 private constant OWNER_PK = 0x7131;
    uint256 private constant SHOP_PK = 0x8242;
    address private owner;
    address private shop;
    FairSlotBook private book;
    LengthUSD private stable;
    FairSlotToken private faucet;

    function setUp() public {
        owner = vm.addr(OWNER_PK); shop = vm.addr(SHOP_PK);
        stable = new LengthUSD(); book = new FairSlotBook(stable, address(0xFEE));
        stable.mint(owner, 1e6);
        vm.prank(owner); stable.approve(address(book), type(uint256).max);
        faucet = new FairSlotToken();
    }

    function _offer() private view returns (FairSlotBook.Offer memory o) {
        uint64 start = uint64((block.timestamp / 1800 + 5) * 1800);
        o = FairSlotBook.Offer(shop, keccak256("empty slot"), start, start + 1800, 10, start - 900, 100, 1, start - 1);
    }
    function _sign(uint256 pk, bytes32 digest) private pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }
    function _callBook(bytes memory shopSig) private returns (bool ok, bytes memory result) {
        FairSlotBook.Offer memory o = _offer();
        FairSlotBook.BookIntent memory i = FairSlotBook.BookIntent(book.hashOffer(o), owner, address(this), 7, type(uint64).max);
        bytes memory ownerSig = _sign(OWNER_PK, book.hashBookIntent(i));
        bytes memory data = abi.encodeCall(book.book, (o, shopSig, i, ownerSig, FairSlotBook.PermitData(false, 0, 0, 0, 0, 0)));
        return address(book).call(data);
    }
    function _bookCalldata(bytes memory shopSig) private view returns (bytes memory data) {
        FairSlotBook.Offer memory o = _offer();
        FairSlotBook.BookIntent memory i = FairSlotBook.BookIntent(book.hashOffer(o), owner, address(this), 8, type(uint64).max);
        bytes memory ownerSig = _sign(OWNER_PK, book.hashBookIntent(i));
        data = abi.encodeCall(book.book, (o, shopSig, i, ownerSig, FairSlotBook.PermitData(false, 0, 0, 0, 0, 0)));
    }
    function _assertBadSignature(bytes memory sig) private {
        (bool ok, bytes memory result) = _callBook(sig);
        assertFalse(ok);
        assertEq(_selector(result), FairSlotBook.BadSignature.selector);
    }
    function _selector(bytes memory result) private pure returns (bytes4 sel) {
        if (result.length >= 4) assembly { sel := mload(add(result, 32)) }
    }
    function _tokenCall(bytes memory sig) private returns (bool ok, bytes memory result) {
        return address(faucet).call(abi.encodeCall(faucet.claimFor, (owner, type(uint64).max, 1, sig)));
    }

    function testBookShortSignatureLengthsReturnBadSignature() public {
        _assertBadSignature(new bytes(0));
        _assertBadSignature(new bytes(64));
        _assertBadSignature(new bytes(66));
    }
    function testBookTenKilobyteSignatureRejectedBeforeRecovery() public {
        _assertBadSignature(new bytes(10_240));
    }
    function testTokenShortSignatureLengthsReturnBadSignature() public {
        (bool ok, bytes memory result) = _tokenCall(new bytes(0));
        assertFalse(ok); assertEq(_selector(result), FairSlotToken.BadSignature.selector);
        (ok, result) = _tokenCall(new bytes(64));
        assertFalse(ok); assertEq(_selector(result), FairSlotToken.BadSignature.selector);
        (ok, result) = _tokenCall(new bytes(66));
        assertFalse(ok); assertEq(_selector(result), FairSlotToken.BadSignature.selector);
    }
    function testTokenTenKilobyteSignatureRejectedBeforeRecovery() public {
        (bool ok, bytes memory result) = _tokenCall(new bytes(10_240));
        assertFalse(ok); assertEq(_selector(result), FairSlotToken.BadSignature.selector);
    }

    function testHighSInvalidVZeroRAndZeroSOnUnusedSlot() public {
        FairSlotBook.Offer memory o = _offer();
        bytes memory valid = _sign(SHOP_PK, keccak256(abi.encodePacked("\x19\x01", book.domainSeparator(), book.hashOffer(o))));
        bytes memory highS = bytes.concat(valid);
        uint8 v;
        bytes32 s;
        assembly {
            s := mload(add(highS, 64))
            v := byte(0, mload(add(highS, 96)))
        }
        uint256 secp256k1N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes32 malleableS = bytes32(secp256k1N - uint256(s));
        uint8 flippedV = v == 27 ? 28 : 27;
        assembly { mstore(add(highS, 64), malleableS) mstore8(add(highS, 96), flippedV) }
        // Chữ ký malleable vẫn hợp lệ về toán học: ecrecover thô trả đúng shop...
        bytes32 r;
        assembly { r := mload(add(highS, 32)) }
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", book.domainSeparator(), book.hashOffer(o)));
        assertEq(ecrecover(digest, flippedV, r, malleableS), vm.addr(SHOP_PK));
        // ...nhưng hợp đồng vẫn từ chối vì s ở nửa trên (chống malleability), không phải vì v sai.
        _assertBadSignature(highS);

        bytes memory invalidV = bytes.concat(valid);
        assembly { mstore8(add(invalidV, 96), 29) }
        _assertBadSignature(invalidV);
        _assertBadSignature(abi.encodePacked(bytes32(0), bytes32(uint256(1)), uint8(27)));
        _assertBadSignature(abi.encodePacked(bytes32(uint256(1)), bytes32(0), uint8(27)));
    }

    function testGasShortAndTenKilobyteBookSignature() public {
        bytes memory shortData = _bookCalldata(new bytes(65));
        bytes memory largeData = _bookCalldata(new bytes(10_240));
        uint256 beforeGas = gasleft();
        (bool shortOk, bytes memory shortResult) = address(book).call(shortData);
        uint256 shortUsed = beforeGas - gasleft();
        beforeGas = gasleft();
        (bool largeOk, bytes memory largeResult) = address(book).call(largeData);
        uint256 largeUsed = beforeGas - gasleft();
        assertFalse(shortOk); assertEq(_selector(shortResult), FairSlotBook.BadSignature.selector);
        assertFalse(largeOk); assertEq(_selector(largeResult), FairSlotBook.BadSignature.selector);
        emit log_named_uint("book invalid sig 65-byte calldata gas", shortUsed);
        emit log_named_uint("book invalid sig 10KB calldata gas", largeUsed);
    }

    function testGasShortAndTenKilobyteTokenSignature() public {
        bytes memory shortData = abi.encodeCall(faucet.claimFor, (owner, type(uint64).max, 9, new bytes(65)));
        bytes memory largeData = abi.encodeCall(faucet.claimFor, (owner, type(uint64).max, 9, new bytes(10_240)));
        uint256 beforeGas = gasleft();
        (bool shortOk, bytes memory shortResult) = address(faucet).call(shortData);
        uint256 shortUsed = beforeGas - gasleft();
        beforeGas = gasleft();
        (bool largeOk, bytes memory largeResult) = address(faucet).call(largeData);
        uint256 largeUsed = beforeGas - gasleft();
        assertFalse(shortOk); assertEq(_selector(shortResult), FairSlotToken.BadSignature.selector);
        assertFalse(largeOk); assertEq(_selector(largeResult), FairSlotToken.BadSignature.selector);
        emit log_named_uint("token invalid sig 65-byte calldata gas", shortUsed);
        emit log_named_uint("token invalid sig 10KB calldata gas", largeUsed);
    }
}
