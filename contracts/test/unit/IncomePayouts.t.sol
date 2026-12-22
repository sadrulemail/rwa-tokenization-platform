// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

import {AssetToken} from "../../src/AssetToken.sol";
import {BaseTest} from "../Base.t.sol";

/// @dev Automatic payouts: the paying agent pushes income, less tax, to holders' wallets.
contract IncomePayoutsTest is BaseTest {
    address internal payingAgent = makeAddr("payingAgent");
    address internal taxOffice = makeAddr("taxOffice");

    function setUp() public override {
        super.setUp();
        _allocate(alice, 600e18);
        _allocate(bob, 400e18);

        uint16[8] memory rates = [uint16(1500), 1000, 1500, 2000, 3000, 1000, 1000, 0];
        vm.startPrank(admin);
        token.setTaxCollector(taxOffice);
        token.setWithholdingRates(rates);
        token.grantRole(token.PAYING_AGENT_ROLE(), payingAgent);
        vm.stopPrank();
        vm.startPrank(registrar);
        identity.setTaxCategory(alice, 1); // 10%
        identity.setTaxCategory(bob, 2); // 15%
        vm.stopPrank();
    }

    function _holders() internal view returns (address[] memory list) {
        list = new address[](2);
        list[0] = alice;
        list[1] = bob;
    }

    function test_PayingAgentPaysEveryHolderNetOfTax() public {
        _deposit(1000e6);
        vm.expectEmit(address(token));
        emit AssetToken.IncomeClaimed(alice, 600e6, 60e6);
        vm.expectEmit(address(token));
        emit AssetToken.IncomeClaimed(bob, 400e6, 60e6);
        vm.expectEmit(address(token));
        emit AssetToken.IncomePaid(payingAgent, 2, 1000e6, 120e6);
        vm.prank(payingAgent);
        (uint256 gross, uint256 tax) = token.payIncome(_holders());

        assertEq(gross, 1000e6);
        assertEq(tax, 120e6);
        assertEq(cash.balanceOf(alice), 1_000_000e6 + 540e6);
        assertEq(cash.balanceOf(bob), 1_000_000e6 + 340e6);
        assertEq(cash.balanceOf(taxOffice), 120e6);
        assertEq(token.claimableIncome(alice), 0);

        vm.prank(alice);
        vm.expectRevert(AssetToken.NothingToClaim.selector);
        token.claimIncome();
    }

    function test_PayoutSkipsFrozenEmptyAndRepeatedWallets() public {
        _deposit(1000e6);
        vm.prank(officer);
        token.setAddressFrozen(bob, true);

        address[] memory list = new address[](4);
        list[0] = alice;
        list[1] = bob;
        list[2] = carol; // holds nothing
        list[3] = alice; // already paid in this batch
        vm.expectEmit(address(token));
        emit AssetToken.IncomePaid(payingAgent, 1, 600e6, 60e6);
        vm.prank(payingAgent);
        token.payIncome(list);

        assertEq(token.claimableIncome(bob), 400e6);
        assertEq(token.totalIncomeClaimed(), 600e6);
    }

    function test_OnlyPayingAgentPays() public {
        _deposit(1000e6);
        address[] memory list = _holders();
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, treasury, token.PAYING_AGENT_ROLE()
            )
        );
        vm.prank(treasury);
        token.payIncome(list);
    }

    function test_NoPayoutsWhilePaused() public {
        _deposit(1000e6);
        vm.prank(officer);
        token.pause();
        address[] memory list = _holders();
        vm.prank(payingAgent);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        token.payIncome(list);
    }
}
