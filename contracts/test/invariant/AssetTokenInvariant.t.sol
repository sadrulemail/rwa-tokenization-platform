// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {CommonBase} from "forge-std/Base.sol";
import {StdCheats} from "forge-std/StdCheats.sol";
import {StdUtils} from "forge-std/StdUtils.sol";

import {AssetToken} from "../../src/AssetToken.sol";
import {IdentityRegistry} from "../../src/IdentityRegistry.sol";
import {IssuanceDesk} from "../../src/IssuanceDesk.sol";
import {MockStablecoin} from "../../src/MockStablecoin.sol";
import {BaseTest} from "../Base.t.sol";

/// @dev Drives random sequences of subscriptions, transfers, redemptions, income deposits,
///      claims, automatic payouts, NAV updates, partial freezes and forced transfers across four
///      verified investors.
contract Handler is CommonBase, StdCheats, StdUtils {
    AssetToken internal token;
    IssuanceDesk internal desk;
    MockStablecoin internal cash;
    address internal officer;
    address internal valuator;
    address internal treasury;

    address[] public actors;
    uint256[] internal pendingRedemptions;

    constructor(
        AssetToken token_,
        IssuanceDesk desk_,
        MockStablecoin cash_,
        address officer_,
        address valuator_,
        address treasury_,
        address[] memory actors_
    ) {
        token = token_;
        desk = desk_;
        cash = cash_;
        officer = officer_;
        valuator = valuator_;
        treasury = treasury_;
        actors = actors_;
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function _actor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    function subscribe(uint256 actorSeed, uint256 payment) external {
        address investor = _actor(actorSeed);
        payment = bound(payment, 1e6, 50_000e6);
        vm.startPrank(investor);
        cash.approve(address(desk), payment);
        uint256 id = desk.requestSubscription(address(token), payment, 0);
        vm.stopPrank();
        vm.prank(officer);
        desk.approve(id);
    }

    function transfer(uint256 fromSeed, uint256 toSeed, uint256 amount) external {
        address from = _actor(fromSeed);
        address to = _actor(toSeed);
        uint256 free = token.freeBalanceOf(from);
        if (free == 0) return;
        amount = bound(amount, 1, free);
        vm.prank(from);
        token.transfer(to, amount);
    }

    function requestRedemption(uint256 actorSeed, uint256 shares) external {
        address investor = _actor(actorSeed);
        uint256 free = token.freeBalanceOf(investor);
        if (free == 0) return;
        shares = bound(shares, 1, free);
        vm.prank(investor);
        pendingRedemptions.push(desk.requestRedemption(address(token), shares, 0));
    }

    function settleRedemption(uint256 seed, bool approve) external {
        if (pendingRedemptions.length == 0) return;
        uint256 index = seed % pendingRedemptions.length;
        uint256 id = pendingRedemptions[index];
        pendingRedemptions[index] = pendingRedemptions[pendingRedemptions.length - 1];
        pendingRedemptions.pop();
        IssuanceDesk.Request memory r = desk.getRequest(id);
        // After a large NAV jump the treasury may not hold the payout; the officer rejects instead.
        // Read everything first: vm.prank applies to the very next call, view calls included.
        uint256 payout = (r.amount * token.navPerShare()) / 1e18;
        bool payable_ =
            approve && token.lockedBalance(r.account) >= r.amount && cash.balanceOf(treasury) >= payout;
        vm.prank(officer);
        if (payable_) {
            desk.approve(id);
        } else {
            desk.reject(id, "handler");
        }
    }

    function depositIncome(uint256 amount) external {
        if (token.totalSupply() == 0) return;
        amount = bound(amount, 1, 100_000e6);
        vm.prank(treasury);
        token.depositIncome(amount, bytes32(amount));
    }

    function claim(uint256 actorSeed) external {
        address investor = _actor(actorSeed);
        if (token.claimableIncome(investor) == 0) return;
        vm.prank(investor);
        token.claimIncome();
    }

    function payIncome(uint256 seed) external {
        address[] memory batch = new address[](2);
        batch[0] = _actor(seed);
        batch[1] = _actor(seed >> 8);
        vm.prank(treasury);
        token.payIncome(batch);
    }

    function freezePartial(uint256 actorSeed, uint256 amount) external {
        address investor = _actor(actorSeed);
        uint256 free = token.freeBalanceOf(investor);
        if (free == 0) return;
        amount = bound(amount, 1, free);
        vm.prank(officer);
        token.freezePartialTokens(investor, amount);
    }

    function unfreezePartial(uint256 actorSeed, uint256 amount) external {
        address investor = _actor(actorSeed);
        uint256 frozen = token.getFrozenTokens(investor);
        if (frozen == 0) return;
        amount = bound(amount, 1, frozen);
        vm.prank(officer);
        token.unfreezePartialTokens(investor, amount);
    }

    function revalue(uint256 nav) external {
        nav = bound(nav, 1e6, 100e6);
        vm.prank(valuator);
        token.updateValuation(nav, nav * 1_000_000, bytes32(nav));
    }

    function forceTransfer(uint256 fromSeed, uint256 toSeed, uint256 amount) external {
        address from = _actor(fromSeed);
        address to = _actor(toSeed);
        uint256 balance = token.balanceOf(from);
        if (balance == 0 || from == to) return;
        amount = bound(amount, 1, balance);
        vm.prank(officer);
        token.forcedTransfer(from, to, amount);
    }
}

contract AssetTokenInvariantTest is BaseTest {
    Handler internal handler;
    address[] internal actors;
    address internal taxOffice = makeAddr("taxOffice");

    function setUp() public override {
        super.setUp();
        actors.push(alice);
        actors.push(bob);
        actors.push(carol);
        actors.push(dave);
        handler = new Handler(token, desk, cash, officer, valuator, treasury, actors);
        targetContract(address(handler));

        // The treasury doubles as paying agent here so the handler can push payouts.
        bytes32 payingAgent = token.PAYING_AGENT_ROLE();
        vm.prank(admin);
        token.grantRole(payingAgent, treasury);

        // Withhold tax at different rates so claims exercise the tax path.
        uint16[8] memory rates = [uint16(2250), 1500, 2250, 2000, 3000, 2500, 2000, 0];
        vm.startPrank(admin);
        token.setTaxCollector(taxOffice);
        token.setWithholdingRates(rates);
        vm.stopPrank();
        vm.startPrank(registrar);
        identity.setTaxCategory(alice, 1);
        identity.setTaxCategory(bob, 2);
        identity.setTaxCategory(carol, 6);
        vm.stopPrank(); // dave stays unassessed (category 0)
    }

    function invariant_BalancesAddUpToSupply() public view {
        uint256 sum;
        for (uint256 i = 0; i < actors.length; ++i) {
            sum += token.balanceOf(actors[i]);
        }
        assertEq(sum, token.totalSupply());
    }

    function invariant_HolderCountMatchesNonZeroBalances() public view {
        uint256 holders;
        for (uint256 i = 0; i < actors.length; ++i) {
            if (token.balanceOf(actors[i]) != 0) holders += 1;
        }
        assertEq(holders, token.holderCount());
    }

    function invariant_LockedAndFrozenNeverExceedBalance() public view {
        for (uint256 i = 0; i < actors.length; ++i) {
            address a = actors[i];
            assertLe(token.lockedBalance(a) + token.getFrozenTokens(a), token.balanceOf(a));
        }
    }

    function invariant_IncomeIsFullyBacked() public view {
        uint256 held = cash.balanceOf(address(token));
        assertEq(held, token.totalIncomeDeposited() - token.totalIncomeClaimed());
        uint256 owed;
        for (uint256 i = 0; i < actors.length; ++i) {
            owed += token.claimableIncome(actors[i]);
        }
        assertLe(owed, held);
    }

    function invariant_TaxWithheldReachesCollector() public view {
        assertEq(cash.balanceOf(taxOffice), token.totalTaxWithheld());
        // At most the highest rate (30% here) of what was paid out.
        assertLe(token.totalTaxWithheld() * 10_000, token.totalIncomeClaimed() * 3000);
    }

    function invariant_OnlyVerifiedWalletsHoldShares() public view {
        IdentityRegistry registry = identity;
        for (uint256 i = 0; i < actors.length; ++i) {
            if (token.balanceOf(actors[i]) != 0) assertTrue(registry.isVerified(actors[i]));
        }
        assertEq(token.balanceOf(eve), 0);
    }

    function invariant_SupplyWithinCap() public view {
        assertLe(token.totalSupply(), token.maxSupply());
    }
}
