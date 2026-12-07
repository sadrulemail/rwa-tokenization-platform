// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";

import {AssetFactory} from "../../src/AssetFactory.sol";
import {AssetToken} from "../../src/AssetToken.sol";
import {IIdentityRegistry} from "../../src/interfaces/IIdentityRegistry.sol";
import {BaseTest} from "../Base.t.sol";

/// @dev Tax withheld at source on income paid out, by the holder's tax category.
contract WithholdingTest is BaseTest {
    address internal taxOffice = makeAddr("taxOffice");

    // Category: 0 not assessed, 1 resident individual, 2 resident individual without proof of return,
    // 3 resident company, 4 resident company without proof, 5 non-resident individual,
    // 6 non-resident company, 7 exempt.
    uint16[8] internal rates = [uint16(2250), 1500, 2250, 2000, 3000, 2500, 2000, 0];

    function _enableWithholding() internal {
        vm.startPrank(admin);
        token.setTaxCollector(taxOffice);
        token.setWithholdingRates(rates);
        vm.stopPrank();
    }

    function _category(address wallet, uint8 category) internal {
        vm.prank(registrar);
        identity.setTaxCategory(wallet, category);
    }

    function test_ClaimWithholdsAtTheHoldersCategoryRate() public {
        _enableWithholding();
        _category(alice, 1);
        _category(bob, 2);
        _allocate(alice, 600e18);
        _allocate(bob, 400e18);
        _deposit(10_000e6);

        (uint256 gross, uint256 tax, uint256 net) = token.previewClaim(alice);
        assertEq(gross, 6000e6);
        assertEq(tax, 900e6);
        assertEq(net, 5100e6);

        uint256 aliceBefore = cash.balanceOf(alice);
        vm.expectEmit(address(token));
        emit AssetToken.IncomeClaimed(alice, 6000e6, 900e6);
        vm.prank(alice);
        (uint256 paid, uint256 withheld) = token.claimIncome();
        assertEq(paid, 6000e6);
        assertEq(withheld, 900e6);
        assertEq(cash.balanceOf(alice) - aliceBefore, 5100e6);

        uint256 bobBefore = cash.balanceOf(bob);
        vm.prank(bob);
        token.claimIncome();
        assertEq(cash.balanceOf(bob) - bobBefore, 3100e6); // 4,000 less 22.5%

        assertEq(cash.balanceOf(taxOffice), 1800e6);
        assertEq(token.totalTaxWithheld(), 1800e6);
        assertEq(token.totalIncomeClaimed(), 10_000e6);
        assertEq(cash.balanceOf(address(token)), 0);
    }

    function test_UnassessedInvestorPaysTheCategoryZeroRate() public {
        _enableWithholding();
        _allocate(carol, 100e18);
        _deposit(1000e6);
        assertEq(identity.taxCategoryOf(carol), 0);
        assertEq(token.withholdingRateOf(carol), 2250);
        vm.prank(carol);
        (, uint256 tax) = token.claimIncome();
        assertEq(tax, 225e6);
    }

    function test_ExemptInvestorPaysNoTax() public {
        _enableWithholding();
        _category(dave, 7);
        _allocate(dave, 100e18);
        _deposit(1000e6);
        uint256 before = cash.balanceOf(dave);
        vm.prank(dave);
        (, uint256 tax) = token.claimIncome();
        assertEq(tax, 0);
        assertEq(cash.balanceOf(dave) - before, 1000e6);
        assertEq(cash.balanceOf(taxOffice), 0);
    }

    function test_RateAtClaimTimeApplies() public {
        _enableWithholding();
        _category(alice, 2); // no proof of return yet
        _allocate(alice, 100e18);
        _deposit(1000e6);
        _category(alice, 1); // proof of return shown before claiming
        vm.prank(alice);
        (, uint256 tax) = token.claimIncome();
        assertEq(tax, 150e6);
    }

    function test_RevokedInvestorFallsBackToCategoryZero() public {
        _enableWithholding();
        _category(alice, 7);
        vm.prank(registrar);
        identity.revokeInvestor(alice);
        assertEq(identity.taxCategoryOf(alice), 0);
        assertEq(token.withholdingRateOf(alice), 2250);
    }

    function test_RevertWhen_RateAboveMaximum() public {
        vm.startPrank(admin);
        token.setTaxCollector(taxOffice);
        uint16[8] memory tooHigh = rates;
        tooHigh[5] = 5001;
        vm.expectRevert(abi.encodeWithSelector(AssetToken.WithholdingTooHigh.selector, 5, 5001));
        token.setWithholdingRates(tooHigh);
        vm.stopPrank();
    }

    function test_RevertWhen_RatesWithoutCollector() public {
        vm.expectRevert(AssetToken.TaxCollectorNotSet.selector);
        vm.prank(admin);
        token.setWithholdingRates(rates);

        vm.expectRevert(AssetToken.ZeroAddress.selector);
        vm.prank(admin);
        token.setTaxCollector(address(0));
    }

    function test_RevertWhen_NotAdmin() public {
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, treasury, token.DEFAULT_ADMIN_ROLE()
            )
        );
        vm.prank(treasury);
        token.setWithholdingRates(rates);
    }

    function test_FactoryDefaultsApplyToNewAssets() public {
        vm.prank(admin);
        factory.setTaxDefaults(taxOffice, rates);
        (AssetToken fresh,,) = _createAsset(_openRules(), new uint16[](0));
        assertEq(fresh.taxCollector(), taxOffice);
        uint16[8] memory got = fresh.withholdingRates();
        for (uint256 i = 0; i < 8; ++i) {
            assertEq(got[i], rates[i]);
        }
        // The asset listed before the change keeps its own settings.
        assertEq(token.taxCollector(), address(0));
        assertEq(token.withholdingRates()[1], 0);
    }

    function test_RevertWhen_FactoryDefaultsInvalid() public {
        vm.startPrank(admin);
        vm.expectRevert(AssetFactory.TaxCollectorNotSet.selector);
        factory.setTaxDefaults(address(0), rates);
        uint16[8] memory tooHigh = rates;
        tooHigh[0] = 6000;
        vm.expectRevert(abi.encodeWithSelector(AssetFactory.WithholdingTooHigh.selector, 0, 6000));
        factory.setTaxDefaults(taxOffice, tooHigh);
        vm.stopPrank();
    }

    function test_RegistrarSetsTaxCategory() public {
        vm.expectEmit(address(identity));
        emit IIdentityRegistry.TaxCategorySet(alice, 3);
        _category(alice, 3);
        assertEq(identity.taxCategoryOf(alice), 3);

        vm.startPrank(registrar);
        vm.expectRevert(abi.encodeWithSelector(IIdentityRegistry.InvalidTaxCategory.selector, 8));
        identity.setTaxCategory(alice, 8);
        vm.expectRevert(abi.encodeWithSelector(IIdentityRegistry.NotRegistered.selector, eve));
        identity.setTaxCategory(eve, 1);
        vm.stopPrank();

        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, alice, identity.REGISTRAR_ROLE()
            )
        );
        vm.prank(alice);
        identity.setTaxCategory(alice, 7);
    }

    /// @dev Holder plus tax collector always receive exactly the gross amount.
    function testFuzz_NetPlusTaxEqualsGross(uint64 income, uint8 category, uint16 bps) public {
        uint256 amount = bound(income, 1, 1_000_000e6);
        uint8 cat = uint8(bound(category, 0, 7));
        uint16 rate = uint16(bound(bps, 0, 5000));
        uint16[8] memory custom;
        custom[cat] = rate;
        vm.startPrank(admin);
        token.setTaxCollector(taxOffice);
        token.setWithholdingRates(custom);
        vm.stopPrank();
        if (cat != 0) _category(alice, cat);
        _allocate(alice, 1e18);
        _deposit(amount);

        uint256 before = cash.balanceOf(alice);
        vm.prank(alice);
        (uint256 gross, uint256 tax) = token.claimIncome();
        assertEq(gross, amount);
        assertEq(tax, (amount * rate) / 10_000);
        assertEq(cash.balanceOf(alice) - before + cash.balanceOf(taxOffice), amount);
    }
}
