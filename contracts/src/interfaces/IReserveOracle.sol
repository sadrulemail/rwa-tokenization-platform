// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title IReserveOracle
/// @notice Proof-of-reserves gate the issuance desk asks before it mints new shares.
interface IReserveOracle {
    /// @param token Asset token that would mint.
    /// @param shares Shares about to be minted.
    /// @param cashIn Settlement-token cash that arrives with the mint (a subscription payment), 0 otherwise.
    /// @return code 0 when minting is covered by fresh attested reserves, otherwise the reason
    ///         (1 no attestation, 2 attestation stale, 3 reserves would fall below the minimum coverage).
    function mintStatus(address token, uint256 shares, uint256 cashIn) external view returns (uint8 code);
}
