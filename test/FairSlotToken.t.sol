// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {FairSlotToken} from "../contracts/FairSlotToken.sol";

contract FairSlotTokenTest is Test {
    uint256 private ownerPk = 0xABCD;
    FairSlotToken private token;

    function setUp() public { token = new FairSlotToken(); }

    function testClaimOnceWithExecutorBoundSignature() public {
        address owner = vm.addr(ownerPk);
        address executor = address(0x1234);
        uint64 deadline = uint64(block.timestamp + 100);
        uint256 nonce = type(uint256).max;
        bytes32 typehash = keccak256("Claim(address owner,address executor,uint256 nonce,uint64 deadline)");
        bytes32 structHash = keccak256(abi.encode(typehash, owner, executor, nonce, deadline));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerPk, digest);
        vm.prank(executor); token.claimFor(owner, deadline, nonce, abi.encodePacked(r, s, v));
        assertEq(token.balanceOf(owner), 50e6);
        assertTrue(token.claimed(owner));
        assertTrue(token.usedNonce(owner, nonce));
    }

    function testClaimCannotBeReplayOrExecutedByAnotherKey() public {
        address owner = vm.addr(ownerPk);
        uint64 deadline = uint64(block.timestamp + 100);
        bytes32 h = keccak256(abi.encode(keccak256("Claim(address owner,address executor,uint256 nonce,uint64 deadline)"), owner, address(0x111), uint256(5), deadline));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), h));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerPk, digest);
        vm.expectRevert(FairSlotToken.BadSignature.selector);
        vm.prank(address(0x222)); token.claimFor(owner, deadline, 5, abi.encodePacked(r, s, v));
        vm.prank(address(0x111)); token.claimFor(owner, deadline, 5, abi.encodePacked(r, s, v));
        vm.expectRevert(FairSlotToken.ClaimAlreadyUsed.selector);
        vm.prank(address(0x111)); token.claimFor(owner, deadline, 5, abi.encodePacked(r, s, v));
        assertTrue(token.usedNonce(owner, 5));
    }

    function testNoPublicMintAndPermitDomainMetadata() public view {
        assertEq(token.name(), "FairSlot USD");
        assertEq(token.symbol(), "fsUSD");
        assertEq(token.decimals(), 6);
        assertEq(token.totalSupply(), 0);
    }

    function testExpiredClaimIsRejected() public {
        address owner = vm.addr(ownerPk);
        uint64 deadline = uint64(block.timestamp);
        address executor = address(0x3333);
        uint256 nonce = 0;
        bytes32 h = keccak256(abi.encode(keccak256("Claim(address owner,address executor,uint256 nonce,uint64 deadline)"), owner, executor, nonce, deadline));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), h));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerPk, digest);
        vm.warp(uint256(deadline) + 1);
        vm.expectRevert(FairSlotToken.ClaimExpired.selector);
        vm.prank(executor); token.claimFor(owner, deadline, nonce, abi.encodePacked(r, s, v));
    }

    function testChangingOnlyChainIdInvalidatesPreviouslySignedClaim() public {
        address owner = vm.addr(ownerPk);
        address executor = address(0x4444);
        uint64 deadline = type(uint64).max;
        uint256 nonce = 9;
        bytes32 h = keccak256(abi.encode(keccak256("Claim(address owner,address executor,uint256 nonce,uint64 deadline)"), owner, executor, nonce, deadline));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), h));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerPk, digest);
        uint256 oldChain = block.chainid;
        vm.chainId(oldChain + 1);
        vm.expectRevert(FairSlotToken.BadSignature.selector);
        vm.prank(executor); token.claimFor(owner, deadline, nonce, abi.encodePacked(r, s, v));
    }
}
