// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";

import {AssetRegistry} from "../../src/AssetRegistry.sol";
import {AssetToken} from "../../src/AssetToken.sol";
import {SecondaryMarket} from "../../src/SecondaryMarket.sol";
import {IAssetCompliance} from "../../src/interfaces/IAssetCompliance.sol";
import {TransferCode} from "../../src/libraries/TransferCode.sol";
import {BaseTest} from "../Base.t.sol";

/// @dev Order book between verified investors: shares move through the token's transfer rules,
///      cash settles in the same transaction, the market takes a small fee.
contract SecondaryMarketTest is BaseTest {
    uint256 internal constant ASK = 10.2e6; // 2% over NAV
    uint64 internal expiry;

    function setUp() public override {
        super.setUp();
        _allocate(alice, 1000e18);
        _allocate(bob, 500e18);
        expiry = uint64(block.timestamp + 30 days);
        address[3] memory traders = [alice, bob, carol];
        for (uint256 i = 0; i < traders.length; ++i) {
            vm.startPrank(traders[i]);
            token.approve(address(market), type(uint256).max);
            cash.approve(address(market), type(uint256).max);
            vm.stopPrank();
        }
    }

    function _sell(address maker, uint256 shares, uint256 price) internal returns (uint256 id) {
        vm.prank(maker);
        id = market.placeSellOrder(address(token), shares, price, expiry);
    }

    function _buy(address maker, uint256 shares, uint256 price) internal returns (uint256 id) {
        vm.prank(maker);
        id = market.placeBuyOrder(address(token), shares, price, expiry);
    }

    function test_BuyerTakesASellOrder() public {
        uint256 id = _sell(alice, 300e18, ASK);
        uint256 aliceCash = cash.balanceOf(alice);
        uint256 carolCash = cash.balanceOf(carol);

        vm.expectEmit(address(market));
        emit SecondaryMarket.Trade(id, address(token), alice, carol, 100e18, ASK, 1020e6, 2.55e6);
        vm.prank(carol);
        uint256 value = market.fill(id, 100e18);

        assertEq(value, 1020e6);
        assertEq(token.balanceOf(carol), 100e18);
        assertEq(token.balanceOf(alice), 900e18);
        assertEq(cash.balanceOf(carol), carolCash - 1020e6);
        assertEq(cash.balanceOf(alice), aliceCash + 1020e6 - 2.55e6);
        assertEq(cash.balanceOf(treasury), 10_000_000e6 + 2.55e6);
        assertEq(market.lastPrice(address(token)), ASK);
        assertEq(market.lastTradeAt(address(token)), block.timestamp);

        SecondaryMarket.Order memory o = market.getOrder(id);
        assertEq(o.filled, 100e18);
        assertEq(uint8(o.status), uint8(SecondaryMarket.Status.Open));

        vm.prank(bob);
        market.fill(id, 200e18);
        assertEq(uint8(market.getOrder(id).status), uint8(SecondaryMarket.Status.Filled));
    }

    function test_SellerHitsABuyOrderAndLeftoverEscrowIsRefunded() public {
        uint256 bid = 9.9e6;
        uint256 carolCash = cash.balanceOf(carol);
        uint256 id = _buy(carol, 200e18, bid);
        assertEq(cash.balanceOf(address(market)), 1980e6);
        assertEq(cash.balanceOf(carol), carolCash - 1980e6);

        vm.prank(alice);
        market.fill(id, 150e18);
        assertEq(token.balanceOf(carol), 150e18);
        assertEq(market.getOrder(id).escrow, 495e6);

        vm.prank(bob);
        market.fill(id, 50e18);
        assertEq(cash.balanceOf(address(market)), 0);
        assertEq(cash.balanceOf(carol), carolCash - 1980e6);
        assertEq(uint8(market.getOrder(id).status), uint8(SecondaryMarket.Status.Filled));
    }

    function test_SellOrderNeedsFreeShares() public {
        vm.prank(officer);
        token.freezePartialTokens(alice, 900e18);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SecondaryMarket.InsufficientShares.selector, 100e18, 101e18));
        market.placeSellOrder(address(token), 101e18, ASK, expiry);
    }

    function test_ComplianceRunsOnEveryTrade() public {
        uint256 id = _sell(alice, 100e18, ASK);
        _setRules(IAssetCompliance.Rules({minTier: 3, maxHolders: 0, lockupUntil: 0, maxBalance: 0}));
        vm.prank(bob); // professional, now below the asset's minimum tier
        vm.expectRevert(
            abi.encodeWithSelector(AssetToken.TransferRejected.selector, TransferCode.TIER_TOO_LOW)
        );
        market.fill(id, 10e18);

        vm.prank(carol); // institutional
        market.fill(id, 10e18);
        assertEq(token.balanceOf(carol), 10e18);
    }

    function test_SellerFrozenAfterListingCannotDeliver() public {
        uint256 id = _sell(alice, 100e18, ASK);
        vm.prank(officer);
        token.setAddressFrozen(alice, true);
        vm.prank(carol);
        vm.expectRevert(
            abi.encodeWithSelector(AssetToken.TransferRejected.selector, TransferCode.SENDER_FROZEN)
        );
        market.fill(id, 10e18);
    }

    function test_UnverifiedWalletsCannotPlaceOrders() public {
        vm.prank(eve);
        vm.expectRevert(abi.encodeWithSelector(SecondaryMarket.NotVerified.selector, eve));
        market.placeBuyOrder(address(token), 1e18, ASK, expiry);
    }

    function test_PriceBandAroundNav() public {
        vm.prank(officer);
        market.setMarketConfig(address(token), false, 500); // 5%
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SecondaryMarket.PriceOutsideBand.selector, 10.6e6, NAV, 500));
        market.placeSellOrder(address(token), 1e18, 10.6e6, expiry);

        uint256 id = _sell(alice, 10e18, 10.5e6);
        vm.prank(valuator);
        token.updateValuation(9.9e6, 0, bytes32(0)); // the ask is now 6% over NAV
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(SecondaryMarket.PriceOutsideBand.selector, 10.5e6, 9.9e6, 500));
        market.fill(id, 1e18);
    }

    function test_SupervisorHaltsTrading() public {
        uint256 id = _sell(alice, 10e18, ASK);
        vm.prank(officer);
        market.setMarketConfig(address(token), true, 0);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(SecondaryMarket.TradingHalted.selector, address(token)));
        market.fill(id, 1e18);

        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, alice, market.SUPERVISOR_ROLE()
            )
        );
        vm.prank(alice);
        market.setMarketConfig(address(token), false, 0);
    }

    function test_ExpiredOrdersCannotBeFilled() public {
        uint256 id = _sell(alice, 10e18, ASK);
        vm.warp(expiry);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(SecondaryMarket.OrderExpired.selector, id));
        market.fill(id, 1e18);

        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(SecondaryMarket.InvalidExpiry.selector, uint64(block.timestamp + 181 days))
        );
        market.placeSellOrder(address(token), 1e18, ASK, uint64(block.timestamp + 181 days));
    }

    function test_CancelRefundsEscrow() public {
        uint256 carolCash = cash.balanceOf(carol);
        uint256 id = _buy(carol, 100e18, NAV);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SecondaryMarket.NotMaker.selector, id));
        market.cancelOrder(id);

        vm.expectEmit(address(market));
        emit SecondaryMarket.OrderCancelled(id, officer, 1000e6);
        vm.prank(officer); // supervisors may cancel any order
        market.cancelOrder(id);
        assertEq(cash.balanceOf(carol), carolCash);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SecondaryMarket.OrderNotOpen.selector, id));
        market.fill(id, 1e18);
    }

    function test_NoSelfTradesOrOverfills() public {
        uint256 id = _sell(alice, 10e18, ASK);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SecondaryMarket.SelfTrade.selector, id));
        market.fill(id, 1e18);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(SecondaryMarket.ExceedsOrder.selector, id, 10e18, 11e18));
        market.fill(id, 11e18);
    }

    function test_FeeIsCappedAndAdminOnly() public {
        vm.startPrank(admin);
        vm.expectRevert(SecondaryMarket.InvalidConfig.selector);
        market.setFee(101, treasury);
        market.setFee(0, treasury);
        vm.stopPrank();

        uint256 id = _sell(alice, 10e18, NAV);
        uint256 aliceCash = cash.balanceOf(alice);
        vm.prank(carol);
        market.fill(id, 10e18);
        assertEq(cash.balanceOf(alice), aliceCash + 100e6);
    }

    function test_DelistedAssetsStopTrading() public {
        uint256 id = _sell(alice, 10e18, ASK);
        vm.prank(operator);
        registry.setStatus(assetId, AssetRegistry.AssetStatus.Suspended);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(SecondaryMarket.AssetNotActive.selector, address(token)));
        market.fill(id, 1e18);
    }
}
