// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";

import {AssetToken} from "../../src/AssetToken.sol";
import {IssuanceDesk} from "../../src/IssuanceDesk.sol";
import {NavFeed} from "../../src/NavFeed.sol";
import {BaseTest} from "../Base.t.sol";

/// @dev NAV history, the Chainlink-compatible NAV feed and the valuation policy.
contract ValuationFeedTest is BaseTest {
    NavFeed internal feed;

    function setUp() public override {
        super.setUp();
        feed = NavFeed(factory.navFeedOf(address(token)));
    }

    function _revalue(uint256 nav) internal {
        vm.prank(valuator);
        token.updateValuation(nav, nav * 1_000_000, keccak256(abi.encode(nav)));
    }

    function test_IssueValuationIsRoundOne() public view {
        assertEq(token.valuationRound(), 1);
        (uint256 nav, uint64 at) = token.navRound(1);
        assertEq(nav, NAV);
        assertEq(at, START);

        (uint80 round, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredIn) =
            feed.latestRoundData();
        assertEq(round, 1);
        assertEq(answer, int256(NAV));
        assertEq(startedAt, START);
        assertEq(updatedAt, START);
        assertEq(answeredIn, 1);
        assertEq(feed.decimals(), 6);
        assertEq(feed.description(), "GLOT NAV per share");
        assertEq(feed.version(), 1);
        assertEq(address(feed.token()), address(token));
    }

    function test_EachValuationIsANewRound() public {
        vm.warp(START + 30 days);
        _revalue(10.5e6);
        assertEq(token.valuationRound(), 2);

        (, int256 first,, uint256 firstAt,) = feed.getRoundData(1);
        assertEq(first, int256(NAV));
        assertEq(firstAt, START);
        (uint80 round, int256 latest,, uint256 latestAt,) = feed.latestRoundData();
        assertEq(round, 2);
        assertEq(latest, 10.5e6);
        assertEq(latestAt, START + 30 days);
    }

    function test_UnknownRoundReverts() public {
        vm.expectRevert(abi.encodeWithSelector(AssetToken.UnknownRound.selector, 0));
        feed.getRoundData(0);
        vm.expectRevert(abi.encodeWithSelector(AssetToken.UnknownRound.selector, 5));
        feed.getRoundData(5);
    }

    function test_NavChangeBandStopsLargeMoves() public {
        vm.prank(admin);
        token.setValuationPolicy(0, 500); // 5% per update
        vm.prank(valuator);
        vm.expectRevert(abi.encodeWithSelector(AssetToken.NavChangeTooLarge.selector, NAV, 10.6e6));
        token.updateValuation(10.6e6, 0, bytes32(0));

        _revalue(10.5e6); // exactly 5%
        _revalue(9.975e6); // 5% down
        assertEq(token.navPerShare(), 9.975e6);
    }

    function test_StaleNavBlocksDeskPricing() public {
        vm.prank(admin);
        token.setValuationPolicy(30 days, 0);
        vm.startPrank(alice);
        cash.approve(address(desk), 1000e6);
        uint256 id = desk.requestSubscription(address(token), 1000e6, 0);
        vm.stopPrank();

        vm.warp(START + 31 days);
        assertFalse(token.isValuationCurrent());
        vm.prank(officer);
        vm.expectRevert(abi.encodeWithSelector(IssuanceDesk.StaleValuation.selector, address(token)));
        desk.approve(id);

        _revalue(10e6);
        assertTrue(token.isValuationCurrent());
        vm.prank(officer);
        desk.approve(id);
        assertEq(token.balanceOf(alice), 100e18);
    }

    function test_StaleNavBlocksRedemptionPricing() public {
        _allocate(alice, 100e18);
        vm.prank(admin);
        token.setValuationPolicy(30 days, 0);
        vm.prank(alice);
        uint256 id = desk.requestRedemption(address(token), 50e18, 0);
        vm.warp(START + 45 days);
        vm.prank(officer);
        vm.expectRevert(abi.encodeWithSelector(IssuanceDesk.StaleValuation.selector, address(token)));
        desk.approve(id);
    }

    function test_OnlyAdminSetsValuationPolicy() public {
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, valuator, token.DEFAULT_ADMIN_ROLE()
            )
        );
        vm.prank(valuator);
        token.setValuationPolicy(1 days, 100);

        vm.prank(admin);
        vm.expectRevert(AssetToken.InvalidPolicy.selector);
        token.setValuationPolicy(1 days, 10_001);
    }
}
