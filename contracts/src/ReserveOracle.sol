// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {IAssetToken} from "./interfaces/IAssetToken.sol";
import {IReserveOracle} from "./interfaces/IReserveOracle.sol";

/// @title ReserveOracle
/// @notice Proof of reserves for every asset on the platform. An independent attestor (the trustee,
///         auditor or custodian bank) publishes what backs each asset token: the appraised property
///         held by the SPV, the performing loan book and cash in the trust, or the fund's net assets
///         at the custodian. Each attestation carries the hash of the signed report kept off-chain.
///
///         The issuance desk asks `mintStatus` before it mints: with a policy set, new shares are only
///         issued while the latest attestation is fresh and the reserves cover the outstanding shares
///         at NAV by the minimum ratio (a "secure mint").
/// @dev ATTESTOR_ROLE can also be granted to an automation contract that copies a Chainlink
///      Proof of Reserve feed, so manual and automated attestations share one history.
contract ReserveOracle is AccessControl, IReserveOracle {
    bytes32 public constant ATTESTOR_ROLE = keccak256("ATTESTOR_ROLE");

    uint8 public constant RESERVES_OK = 0;
    uint8 public constant NO_ATTESTATION = 1;
    uint8 public constant ATTESTATION_STALE = 2;
    uint8 public constant UNDER_COVERED = 3;

    uint256 private constant SHARE_UNIT = 1e18;
    /// @notice Highest minimum coverage an admin can set: 500%.
    uint16 public constant MAX_COVERAGE_BPS = 50_000;

    struct Attestation {
        uint256 reserves; // settlement-token units
        uint64 asOf; // date of the statement the attestor checked
        uint64 recordedAt; // when it was written on-chain
        address attestor;
        bytes32 reportHash; // hash of the signed attestation report
    }

    /// @dev maxAge 0 leaves minting ungated for the token (attestations are still recorded).
    struct Policy {
        uint32 maxAge; // seconds an attestation stays fresh, measured from `asOf`
        uint16 minCoverageBps; // reserves / (shares x NAV) required after a mint, e.g. 10_000 = 100%
    }

    mapping(address token => Attestation[]) private _history;
    mapping(address token => Policy) private _policy;

    event ReserveAttested(
        address indexed token,
        uint256 indexed round,
        uint256 reserves,
        uint64 asOf,
        bytes32 reportHash,
        address indexed attestor
    );
    event ReservePolicyUpdated(address indexed token, uint32 maxAge, uint16 minCoverageBps);

    error ZeroAddress();
    error InvalidAsOf(uint64 asOf);
    error InvalidPolicy();
    error UnknownRound(address token, uint256 round);

    constructor(address admin) {
        if (admin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    /// @notice Records the reserves backing `token` as of `asOf`. Statements must arrive in date order.
    function attest(address token, uint256 reserves, uint64 asOf, bytes32 reportHash)
        external
        onlyRole(ATTESTOR_ROLE)
        returns (uint256 round)
    {
        if (token == address(0)) revert ZeroAddress();
        if (asOf > block.timestamp || asOf == 0) revert InvalidAsOf(asOf);
        uint256 count = _history[token].length;
        if (count != 0 && asOf <= _history[token][count - 1].asOf) revert InvalidAsOf(asOf);
        _history[token].push(
            Attestation({
                reserves: reserves,
                asOf: asOf,
                recordedAt: uint64(block.timestamp),
                attestor: msg.sender,
                reportHash: reportHash
            })
        );
        round = count + 1;
        emit ReserveAttested(token, round, reserves, asOf, reportHash, msg.sender);
    }

    /// @notice How fresh an attestation must be, and the coverage required, before new shares are minted.
    function setPolicy(address token, uint32 maxAge, uint16 minCoverageBps)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        if (token == address(0)) revert ZeroAddress();
        if (minCoverageBps > MAX_COVERAGE_BPS || (maxAge != 0 && minCoverageBps == 0)) {
            revert InvalidPolicy();
        }
        _policy[token] = Policy({maxAge: maxAge, minCoverageBps: minCoverageBps});
        emit ReservePolicyUpdated(token, maxAge, minCoverageBps);
    }

    // ---------------------------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------------------------

    function policyOf(address token) external view returns (Policy memory) {
        return _policy[token];
    }

    function attestationCount(address token) external view returns (uint256) {
        return _history[token].length;
    }

    /// @param round 1 = the first attestation.
    function attestation(address token, uint256 round) external view returns (Attestation memory) {
        Attestation[] storage history = _history[token];
        if (round == 0 || round > history.length) revert UnknownRound(token, round);
        return history[round - 1];
    }

    /// @notice Latest attestation; all fields zero when the token has none.
    function latestAttestation(address token) public view returns (Attestation memory a) {
        Attestation[] storage history = _history[token];
        if (history.length != 0) a = history[history.length - 1];
    }

    /// @notice What the token's holders are owed at NAV: total supply x NAV per share.
    function liabilities(address token) public view returns (uint256) {
        return (IERC20(token).totalSupply() * IAssetToken(token).navPerShare()) / SHARE_UNIT;
    }

    /// @notice True while the latest attestation is younger than the policy's maximum age.
    function isFresh(address token) public view returns (bool) {
        Policy memory p = _policy[token];
        Attestation memory a = latestAttestation(token);
        if (a.asOf == 0) return false;
        return p.maxAge == 0 || block.timestamp <= uint256(a.asOf) + p.maxAge;
    }

    /// @notice Reserves, liabilities and coverage in basis points (type(uint256).max with no shares out).
    function coverage(address token)
        external
        view
        returns (uint256 reserves, uint256 owed, uint256 coverageBps, bool fresh)
    {
        reserves = latestAttestation(token).reserves;
        owed = liabilities(token);
        coverageBps = owed == 0 ? type(uint256).max : (reserves * 10_000) / owed;
        fresh = isFresh(token);
    }

    /// @inheritdoc IReserveOracle
    function mintStatus(address token, uint256 shares, uint256 cashIn) external view returns (uint8) {
        Policy memory p = _policy[token];
        if (p.maxAge == 0) return RESERVES_OK;
        Attestation memory a = latestAttestation(token);
        if (a.asOf == 0) return NO_ATTESTATION;
        if (block.timestamp > uint256(a.asOf) + p.maxAge) return ATTESTATION_STALE;
        uint256 owedAfter =
            ((IERC20(token).totalSupply() + shares) * IAssetToken(token).navPerShare()) / SHARE_UNIT;
        // Owed is rounded down to settlement units on purpose, exactly as liabilities() and coverage().
        // slither-disable-next-line divide-before-multiply
        if ((a.reserves + cashIn) * 10_000 < owedAfter * p.minCoverageBps) return UNDER_COVERED;
        return RESERVES_OK;
    }
}
