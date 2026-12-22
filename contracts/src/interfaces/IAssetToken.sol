// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IIdentityRegistry} from "./IIdentityRegistry.sol";

/// @title IAssetToken
/// @notice Issuer-facing surface of a share token, used by the issuance desk, compliance module,
///         reserve oracle, NAV feed and secondary market.
interface IAssetToken {
    /// @notice Fixed terms of a debt instrument (bond, sukuk, note). All zero for equity-like assets.
    struct Terms {
        uint64 maturityDate; // 0 = no maturity
        uint16 couponBps; // annual coupon or profit rate
        uint8 couponMonths; // months between payments: 1, 3, 6 or 12; 0 = no coupon
        uint256 parValue; // paid per whole share at maturity, in settlement-token units
    }

    function identityRegistry() external view returns (IIdentityRegistry);

    function navPerShare() external view returns (uint256);

    function holderCount() external view returns (uint256);

    function lockedBalance(address holder) external view returns (uint256);

    function freeBalanceOf(address holder) external view returns (uint256);

    function isFrozen(address account) external view returns (bool);

    function isValuationCurrent() external view returns (bool);

    function isMatured() external view returns (bool);

    function terms() external view returns (Terms memory);

    function valuationRound() external view returns (uint80);

    function navRound(uint80 round) external view returns (uint256 nav, uint64 timestamp);

    function mint(address to, uint256 amount) external;

    function redeem(address holder, uint256 amount) external;

    function lockShares(address holder, uint256 amount) external;

    function unlockShares(address holder, uint256 amount) external;
}
