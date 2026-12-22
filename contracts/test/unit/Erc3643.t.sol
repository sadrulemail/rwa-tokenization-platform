// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";

import {AssetToken} from "../../src/AssetToken.sol";
import {IAssetCompliance} from "../../src/interfaces/IAssetCompliance.sol";
import {TransferCode} from "../../src/libraries/TransferCode.sol";
import {BaseTest} from "../Base.t.sol";

/// @dev ERC-3643 agent features: partial freeze, batch actions, ERC-1404 codes and canTransfer.
contract Erc3643Test is BaseTest {
    function setUp() public override {
        super.setUp();
        _allocate(alice, 1000e18);
    }

    function _expectRejected(uint8 code) internal {
        vm.expectRevert(abi.encodeWithSelector(AssetToken.TransferRejected.selector, code));
    }

    function _freeze(address account, uint256 amount) internal {
        vm.prank(officer);
        token.freezePartialTokens(account, amount);
    }

    // --- partial freeze --------------------------------------------------------------------

    function test_PartialFreezeBlocksOnlyFrozenShares() public {
        vm.expectEmit(address(token));
        emit AssetToken.TokensFrozen(alice, 600e18);
        _freeze(alice, 600e18);

        assertEq(token.getFrozenTokens(alice), 600e18);
        assertEq(token.freeBalanceOf(alice), 400e18);
        assertEq(token.transferStatus(alice, bob, 400e18), TransferCode.OK);
        assertEq(token.transferStatus(alice, bob, 401e18), TransferCode.FROZEN_TOKENS);

        vm.prank(alice);
        token.transfer(bob, 400e18);
        _expectRejected(TransferCode.FROZEN_TOKENS);
        vm.prank(alice);
        token.transfer(bob, 1);
    }

    function test_FrozenSharesKeepEarningIncome() public {
        _freeze(alice, 1000e18);
        _deposit(100e6);
        assertEq(token.claimableIncome(alice), 100e6);
        vm.prank(alice);
        token.claimIncome();
        assertEq(cash.balanceOf(alice), 1_000_000e6 + 100e6);
    }

    function test_UnfreezeReleasesShares() public {
        _freeze(alice, 300e18);
        vm.prank(officer);
        vm.expectEmit(address(token));
        emit AssetToken.TokensUnfrozen(alice, 100e18);
        token.unfreezePartialTokens(alice, 100e18);
        assertEq(token.getFrozenTokens(alice), 200e18);

        vm.prank(officer);
        vm.expectRevert(abi.encodeWithSelector(AssetToken.InsufficientFrozen.selector, alice, 200e18, 201e18));
        token.unfreezePartialTokens(alice, 201e18);
    }

    function test_FreezeAndRedemptionLocksNeverOverlap() public {
        vm.prank(alice);
        desk.requestRedemption(address(token), 300e18, 0);
        vm.prank(officer);
        vm.expectRevert(
            abi.encodeWithSelector(AssetToken.InsufficientUnlocked.selector, alice, 700e18, 800e18)
        );
        token.freezePartialTokens(alice, 800e18);

        _freeze(alice, 650e18);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(AssetToken.InsufficientUnlocked.selector, alice, 50e18, 60e18));
        desk.requestRedemption(address(token), 60e18, 0);
    }

    function test_ForcedTransferReleasesFrozenBeforeLocked() public {
        vm.prank(alice);
        desk.requestRedemption(address(token), 300e18, 0);
        _freeze(alice, 500e18); // free 200, frozen 500, locked 300

        vm.prank(officer);
        token.forcedTransfer(alice, bob, 600e18); // 200 free + 400 frozen
        assertEq(token.getFrozenTokens(alice), 100e18);
        assertEq(token.lockedBalance(alice), 300e18);
        assertEq(token.balanceOf(alice), 400e18);

        vm.prank(officer);
        token.forcedTransfer(alice, bob, 400e18); // 100 frozen + 300 locked
        assertEq(token.getFrozenTokens(alice), 0);
        assertEq(token.lockedBalance(alice), 0);
        assertEq(token.balanceOf(bob), 1000e18);
    }

    function test_RecoveryMovesFrozenShares() public {
        address newWallet = makeAddr("alice-new");
        _register(newWallet, GB, 2);
        _freeze(alice, 250e18);

        vm.prank(officer);
        token.recoverWallet(alice, newWallet);
        assertEq(token.getFrozenTokens(alice), 0);
        assertEq(token.getFrozenTokens(newWallet), 250e18);
        assertEq(token.freeBalanceOf(newWallet), 750e18);
    }

    function test_OnlyAgentFreezes() public {
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, alice, token.AGENT_ROLE()
            )
        );
        vm.prank(alice);
        token.freezePartialTokens(alice, 1);
    }

    // --- batch actions ---------------------------------------------------------------------

    function test_BatchFreezeAndUnfreeze() public {
        _allocate(bob, 500e18);
        address[] memory accounts = new address[](2);
        accounts[0] = alice;
        accounts[1] = bob;
        bool[] memory flags = new bool[](2);
        flags[0] = true;
        flags[1] = true;
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 100e18;
        amounts[1] = 50e18;

        vm.startPrank(officer);
        token.batchSetAddressFrozen(accounts, flags);
        assertTrue(token.isFrozen(alice) && token.isFrozen(bob));
        token.batchFreezePartialTokens(accounts, amounts);
        assertEq(token.getFrozenTokens(bob), 50e18);
        token.batchUnfreezePartialTokens(accounts, amounts);
        assertEq(token.getFrozenTokens(alice), 0);

        vm.expectRevert(AssetToken.LengthMismatch.selector);
        token.batchFreezePartialTokens(accounts, new uint256[](1));
        vm.stopPrank();
    }

    function test_BatchForcedTransfer() public {
        _allocate(bob, 500e18);
        address[] memory from = new address[](2);
        from[0] = alice;
        from[1] = bob;
        address[] memory to = new address[](2);
        to[0] = carol;
        to[1] = carol;
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 100e18;
        amounts[1] = 200e18;

        vm.prank(officer);
        token.batchForcedTransfer(from, to, amounts);
        assertEq(token.balanceOf(carol), 300e18);
    }

    function test_BatchTransferChecksEveryLeg() public {
        address[] memory to = new address[](2);
        to[0] = bob;
        to[1] = carol;
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 100e18;
        amounts[1] = 200e18;
        vm.prank(alice);
        token.batchTransfer(to, amounts);
        assertEq(token.balanceOf(bob), 100e18);
        assertEq(token.balanceOf(carol), 200e18);

        to[1] = eve;
        _expectRejected(TransferCode.RECEIVER_NOT_VERIFIED);
        vm.prank(alice);
        token.batchTransfer(to, amounts);
    }

    // --- ERC-1404 and canTransfer ----------------------------------------------------------

    function test_Erc1404RestrictionCodesAndMessages() public view {
        assertEq(token.detectTransferRestriction(alice, eve, 1), TransferCode.RECEIVER_NOT_VERIFIED);
        assertEq(token.detectTransferRestriction(alice, bob, 1), TransferCode.OK);
        assertEq(token.messageForTransferRestriction(0), "Allowed");
        assertEq(token.messageForTransferRestriction(5), "Receiver is not a verified investor");
        assertEq(token.messageForTransferRestriction(14), "Shares are frozen by the transfer agent");
        assertEq(token.messageForTransferRestriction(15), "Instrument has matured");
        assertEq(token.messageForTransferRestriction(99), "Unknown restriction");
    }

    function test_ComplianceCanTransfer() public {
        assertTrue(compliance.canTransfer(alice, bob, 1));
        _setRules(IAssetCompliance.Rules({minTier: 3, maxHolders: 0, lockupUntil: 0, maxBalance: 0}));
        assertFalse(compliance.canTransfer(alice, bob, 1)); // bob is professional (tier 2)
        assertTrue(compliance.canTransfer(alice, carol, 1)); // carol is institutional
    }
}
