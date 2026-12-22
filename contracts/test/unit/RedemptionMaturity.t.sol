// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AssetFactory} from "../../src/AssetFactory.sol";
import {AssetRegistry} from "../../src/AssetRegistry.sol";
import {AssetToken} from "../../src/AssetToken.sol";
import {IssuanceDesk} from "../../src/IssuanceDesk.sol";
import {IAssetToken} from "../../src/interfaces/IAssetToken.sol";
import {TransferCode} from "../../src/libraries/TransferCode.sol";
import {BaseTest} from "../Base.t.sol";

/// @dev Per-asset redemption terms (closed, notice, exit fee) and bond terms with repayment at par.
contract RedemptionMaturityTest is BaseTest {
    uint256 internal constant PAR = 1000e6;
    uint64 internal maturity;
    AssetToken internal bond;

    function setUp() public override {
        super.setUp();
        maturity = uint64(START + 3 * 365 days);
        AssetFactory.AssetParams memory p = _assetParams(_openRules(), new uint16[](0));
        p.name = "Teesta Solar Irrigation Green Bond";
        p.symbol = "TSIS";
        p.assetClass = AssetRegistry.AssetClass.Bond;
        p.navPerShare = PAR;
        p.assetValue = 1_000_000_000e6;
        p.terms = IAssetToken.Terms({maturityDate: maturity, couponBps: 950, couponMonths: 3, parValue: PAR});
        vm.prank(operator);
        (address tokenAddr,,) = factory.createAsset(p);
        bond = AssetToken(tokenAddr);

        _allocate(bond, alice, 100e18);
        _allocate(bond, bob, 50e18);
        _allocate(alice, 1000e18);
    }

    function _policy(address t, bool closed, uint16 feeBps, uint32 notice) internal {
        vm.prank(admin);
        desk.setRedemptionPolicy(t, closed, feeBps, notice);
    }

    function _redeem(address t, address holder, uint256 shares) internal returns (uint256 id) {
        vm.prank(holder);
        id = desk.requestRedemption(t, shares, 0);
    }

    // --- redemption policy -----------------------------------------------------------------

    function test_ExitFeeStaysWithTheTreasury() public {
        _policy(address(token), false, 200, 0); // 2%
        uint256 id = _redeem(address(token), alice, 100e18); // 1,000 taka at NAV
        uint256 aliceCash = cash.balanceOf(alice);
        uint256 treasuryCash = cash.balanceOf(treasury);

        vm.expectEmit(address(desk));
        emit IssuanceDesk.RedemptionFeeCharged(id, address(token), 20e6);
        vm.prank(officer);
        desk.approve(id);
        assertEq(cash.balanceOf(alice), aliceCash + 980e6);
        assertEq(cash.balanceOf(treasury), treasuryCash - 980e6);
        assertEq(desk.getRequest(id).settled, 980e6);
    }

    function test_MinimumPayoutCountsTheFee() public {
        _policy(address(token), false, 200, 0);
        vm.prank(alice);
        uint256 id = desk.requestRedemption(address(token), 100e18, 990e6);
        vm.prank(officer);
        vm.expectRevert(abi.encodeWithSelector(IssuanceDesk.SlippageExceeded.selector, id, 980e6, 990e6));
        desk.approve(id);
    }

    function test_NoticePeriodDelaysApproval() public {
        _policy(address(token), false, 0, 30 days);
        uint256 id = _redeem(address(token), alice, 100e18);
        vm.warp(START + 29 days);
        vm.prank(officer);
        vm.expectRevert(
            abi.encodeWithSelector(IssuanceDesk.NoticePeriodRunning.selector, id, START + 30 days)
        );
        desk.approve(id);

        vm.warp(START + 30 days);
        vm.prank(officer);
        desk.approve(id);
        assertEq(token.balanceOf(alice), 900e18);
    }

    function test_ClosedAssetsRefuseRedemptions() public {
        _policy(address(bond), true, 0, 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IssuanceDesk.RedemptionsClosed.selector, address(bond)));
        desk.requestRedemption(address(bond), 1e18, 0);

        IssuanceDesk.RedemptionPolicy memory p = desk.redemptionPolicy(address(bond));
        assertTrue(p.closed);
    }

    function test_PolicyLimits() public {
        vm.startPrank(admin);
        vm.expectRevert(IssuanceDesk.InvalidPolicy.selector);
        desk.setRedemptionPolicy(address(token), false, 1001, 0);
        vm.expectRevert(IssuanceDesk.InvalidPolicy.selector);
        desk.setRedemptionPolicy(address(token), false, 0, 366 days);
        vm.stopPrank();
    }

    // --- bond terms and maturity -----------------------------------------------------------

    function test_BondTermsAreRecorded() public view {
        IAssetToken.Terms memory t = bond.terms();
        assertEq(t.maturityDate, maturity);
        assertEq(t.couponBps, 950);
        assertEq(t.couponMonths, 3);
        assertEq(t.parValue, PAR);
        assertFalse(bond.isMatured());
        AssetRegistry.AssetRecord memory record = registry.assetOf(registry.assetIdOf(address(bond)));
        assertEq(uint8(record.assetClass), uint8(AssetRegistry.AssetClass.Bond));
    }

    function test_InvalidTermsAreRefused() public {
        AssetFactory.AssetParams memory p = _assetParams(_openRules(), new uint16[](0));
        p.symbol = "BAD";
        p.terms = IAssetToken.Terms({maturityDate: START + 1, couponBps: 950, couponMonths: 2, parValue: PAR});
        vm.prank(operator);
        vm.expectRevert(AssetToken.InvalidTerms.selector);
        factory.createAsset(p);

        p.terms = IAssetToken.Terms({maturityDate: START + 1, couponBps: 950, couponMonths: 3, parValue: 0});
        vm.prank(operator);
        vm.expectRevert(AssetToken.InvalidTerms.selector);
        factory.createAsset(p);
    }

    function test_MaturityStopsTransfersAndNewMoney() public {
        vm.warp(maturity);
        assertTrue(bond.isMatured());
        assertEq(bond.transferStatus(alice, bob, 1e18), TransferCode.MATURED);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(AssetToken.TransferRejected.selector, TransferCode.MATURED));
        bond.transfer(bob, 1e18);

        vm.startPrank(carol);
        cash.approve(address(desk), PAR);
        vm.expectRevert(abi.encodeWithSelector(IssuanceDesk.AssetMatured.selector, address(bond)));
        desk.requestSubscription(address(bond), PAR, 0);
        vm.stopPrank();
    }

    function test_PendingRequestsCannotBeApprovedAfterMaturity() public {
        vm.prank(operator);
        uint256 id = desk.proposeAllocation(address(bond), carol, 1e18);
        vm.warp(maturity);
        vm.prank(officer);
        vm.expectRevert(abi.encodeWithSelector(IssuanceDesk.AssetMatured.selector, address(bond)));
        desk.approve(id);
    }

    function test_OperatorRepaysHoldersAtPar() public {
        address[] memory holders = new address[](3);
        holders[0] = alice;
        holders[1] = bob;
        holders[2] = carol; // holds nothing
        vm.prank(operator);
        vm.expectRevert(abi.encodeWithSelector(IssuanceDesk.NotMatured.selector, address(bond)));
        desk.redeemAtMaturity(address(bond), holders);

        vm.warp(maturity);
        uint256 aliceCash = cash.balanceOf(alice);
        vm.expectEmit(address(desk));
        emit IssuanceDesk.MaturityRedeemed(address(bond), alice, 100e18, 100_000e6);
        vm.prank(operator);
        uint256 total = desk.redeemAtMaturity(address(bond), holders);

        assertEq(total, 150_000e6);
        assertEq(bond.totalSupply(), 0);
        assertEq(bond.holderCount(), 0);
        assertEq(cash.balanceOf(alice), aliceCash + 100_000e6);
    }

    function test_HolderClaimsTheirOwnPrincipal() public {
        uint256 pending = _redeem(address(bond), bob, 20e18); // locked by a request that was never decided
        vm.warp(maturity);
        uint256 bobCash = cash.balanceOf(bob);
        vm.prank(bob);
        uint256 payout = desk.claimAtMaturity(address(bond));
        assertEq(payout, 50_000e6);
        assertEq(cash.balanceOf(bob), bobCash + 50_000e6);
        assertEq(bond.balanceOf(bob), 0);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(IssuanceDesk.NothingToRedeem.selector, bob));
        desk.claimAtMaturity(address(bond));

        // The stale request can still be closed; nothing is left to unlock.
        vm.prank(officer);
        desk.reject(pending, "repaid at maturity");
    }

    function test_FrozenHoldersWaitForRelease() public {
        vm.prank(officer);
        bond.freezePartialTokens(alice, 40e18);
        address[] memory holders = new address[](1);
        holders[0] = alice;
        vm.warp(maturity);

        vm.prank(operator);
        desk.redeemAtMaturity(address(bond), holders); // repays the 60 free shares only
        assertEq(bond.balanceOf(alice), 40e18);
        assertEq(bond.getFrozenTokens(alice), 40e18);

        vm.prank(officer);
        bond.unfreezePartialTokens(alice, 40e18);
        vm.prank(alice);
        assertEq(desk.claimAtMaturity(address(bond)), 40_000e6);

        vm.prank(officer);
        bond.setAddressFrozen(bob, true);
        holders[0] = bob;
        vm.prank(operator);
        assertEq(desk.redeemAtMaturity(address(bond), holders), 0);
        assertEq(bond.balanceOf(bob), 50e18);
    }

    function test_PerpetualAssetsNeverMature() public {
        vm.warp(START + 50 * 365 days);
        assertFalse(token.isMatured());
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IssuanceDesk.NotMatured.selector, address(token)));
        desk.claimAtMaturity(address(token));
    }
}
