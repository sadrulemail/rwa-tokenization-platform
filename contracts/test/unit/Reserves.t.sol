// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";

import {IssuanceDesk} from "../../src/IssuanceDesk.sol";
import {ReserveOracle} from "../../src/ReserveOracle.sol";
import {BaseTest} from "../Base.t.sol";

/// @dev Proof of reserves: attestations, coverage and the secure-mint gate on the issuance desk.
contract ReservesTest is BaseTest {
    function _attest(uint256 reserves, uint64 asOf) internal returns (uint256) {
        vm.prank(trustee);
        return oracle.attest(address(token), reserves, asOf, keccak256(abi.encode(reserves, asOf)));
    }

    function _policy(uint32 maxAge, uint16 minCoverageBps) internal {
        vm.prank(admin);
        oracle.setPolicy(address(token), maxAge, minCoverageBps);
    }

    function _propose(uint256 shares) internal returns (uint256 id) {
        vm.prank(operator);
        id = desk.proposeAllocation(address(token), alice, shares);
    }

    function _subscribe(address investor, uint256 payment) internal returns (uint256 id) {
        vm.startPrank(investor);
        cash.approve(address(desk), payment);
        id = desk.requestSubscription(address(token), payment, 0);
        vm.stopPrank();
    }

    function test_AttestationsKeepAnOrderedHistory() public {
        vm.warp(START + 10 days);
        vm.expectEmit(address(oracle));
        emit ReserveOracle.ReserveAttested(
            address(token),
            1,
            12_000e6,
            START + 9 days,
            keccak256(abi.encode(uint256(12_000e6), uint64(START + 9 days))),
            trustee
        );
        assertEq(_attest(12_000e6, START + 9 days), 1);

        vm.prank(trustee);
        vm.expectRevert(abi.encodeWithSelector(ReserveOracle.InvalidAsOf.selector, START + 9 days));
        oracle.attest(address(token), 1, START + 9 days, bytes32(0)); // not newer
        vm.prank(trustee);
        vm.expectRevert(abi.encodeWithSelector(ReserveOracle.InvalidAsOf.selector, START + 11 days));
        oracle.attest(address(token), 1, START + 11 days, bytes32(0)); // in the future

        assertEq(_attest(13_000e6, START + 10 days), 2);
        assertEq(oracle.attestationCount(address(token)), 2);
        ReserveOracle.Attestation memory latest = oracle.latestAttestation(address(token));
        assertEq(latest.reserves, 13_000e6);
        assertEq(latest.asOf, START + 10 days);
        assertEq(latest.recordedAt, START + 10 days);
        assertEq(latest.attestor, trustee);
        assertEq(oracle.attestation(address(token), 1).reserves, 12_000e6);

        vm.expectRevert(abi.encodeWithSelector(ReserveOracle.UnknownRound.selector, address(token), 3));
        oracle.attestation(address(token), 3);
    }

    function test_OnlyAttestorAttests() public {
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, treasury, oracle.ATTESTOR_ROLE()
            )
        );
        vm.prank(treasury);
        oracle.attest(address(token), 1, START, bytes32(0));
    }

    function test_CoverageComparesReservesWithSharesAtNav() public {
        _allocate(alice, 1000e18); // 10,000 taka at NAV 10
        _attest(12_000e6, START);
        (uint256 reserves, uint256 owed, uint256 coverageBps, bool fresh) = oracle.coverage(address(token));
        assertEq(reserves, 12_000e6);
        assertEq(owed, 10_000e6);
        assertEq(coverageBps, 12_000);
        assertTrue(fresh);
    }

    function test_NoPolicyLeavesMintingUngated() public {
        assertEq(oracle.mintStatus(address(token), 1000e18, 0), oracle.RESERVES_OK());
        _allocate(alice, 1000e18);
        assertEq(token.balanceOf(alice), 1000e18);
    }

    function test_GateNeedsAnAttestation() public {
        _policy(90 days, 10_000);
        uint256 id = _propose(100e18);
        vm.prank(officer);
        vm.expectRevert(abi.encodeWithSelector(IssuanceDesk.ReserveCheckFailed.selector, id, 1));
        desk.approve(id);
    }

    function test_GateNeedsAFreshAttestation() public {
        _policy(90 days, 10_000);
        _attest(1_000_000e6, START);
        vm.warp(START + 91 days);
        uint256 id = _propose(100e18);
        vm.prank(officer);
        vm.expectRevert(abi.encodeWithSelector(IssuanceDesk.ReserveCheckFailed.selector, id, 2));
        desk.approve(id);

        _attest(1_000_000e6, START + 91 days);
        vm.prank(officer);
        desk.approve(id);
    }

    function test_GateNeedsCoverageAfterTheMint() public {
        _policy(90 days, 10_000);
        _attest(5000e6, START);
        uint256 tooMuch = _propose(501e18); // 5,010 taka owed against 5,000 of reserves
        vm.prank(officer);
        vm.expectRevert(abi.encodeWithSelector(IssuanceDesk.ReserveCheckFailed.selector, tooMuch, 3));
        desk.approve(tooMuch);

        uint256 fits = _propose(500e18); // exactly covered
        vm.prank(officer);
        desk.approve(fits);
        assertEq(token.balanceOf(alice), 500e18);
    }

    function test_SubscriptionCashCountsTowardReserves() public {
        _policy(90 days, 10_000);
        _attest(0, START); // nothing outstanding yet
        uint256 id = _subscribe(bob, 1000e6);
        vm.prank(officer);
        desk.approve(id); // the 1,000 taka paid in covers the 100 shares minted
        assertEq(token.balanceOf(bob), 100e18);

        uint256 allocation = _propose(1e18); // no cash comes with an allocation
        vm.prank(officer);
        vm.expectRevert(abi.encodeWithSelector(IssuanceDesk.ReserveCheckFailed.selector, allocation, 3));
        desk.approve(allocation);
    }

    function test_DeskWithoutOracleSkipsTheGate() public {
        _policy(90 days, 10_000);
        vm.prank(admin);
        desk.setReserveOracle(address(0));
        _allocate(alice, 100e18);
        assertEq(token.balanceOf(alice), 100e18);
    }

    function test_PolicyValidation() public {
        vm.startPrank(admin);
        vm.expectRevert(ReserveOracle.InvalidPolicy.selector);
        oracle.setPolicy(address(token), 90 days, 0);
        vm.expectRevert(ReserveOracle.InvalidPolicy.selector);
        oracle.setPolicy(address(token), 90 days, 50_001);
        oracle.setPolicy(address(token), 0, 0); // gate off
        vm.stopPrank();

        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, trustee, oracle.DEFAULT_ADMIN_ROLE()
            )
        );
        vm.prank(trustee);
        oracle.setPolicy(address(token), 1 days, 10_000);
    }
}
