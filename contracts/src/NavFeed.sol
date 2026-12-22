// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AggregatorV3Interface} from "./interfaces/AggregatorV3Interface.sol";
import {IAssetToken} from "./interfaces/IAssetToken.sol";

/// @title NavFeed
/// @notice Chainlink-compatible price feed for one asset's NAV per share. Each valuation the valuer
///         publishes on the token is one round; the answer is in settlement-token units (taka, 6 decimals).
/// @dev Deployed by AssetFactory next to every asset token. It holds no state of its own: rounds are
///      read from the token, so the feed can never disagree with the NAV the desk prices at.
///      Consumers should check `updatedAt` against the asset's valuation policy (`maxValuationAge`).
contract NavFeed is AggregatorV3Interface {
    IAssetToken public immutable token;
    uint8 public immutable decimals;
    string public description;

    constructor(address token_, uint8 decimals_, string memory description_) {
        token = IAssetToken(token_);
        decimals = decimals_;
        description = description_;
    }

    function version() external pure returns (uint256) {
        return 1;
    }

    function getRoundData(uint80 roundId) public view returns (uint80, int256, uint256, uint256, uint80) {
        (uint256 nav, uint64 timestamp) = token.navRound(roundId);
        // NAV is stored as uint192, so the cast cannot overflow.
        // forge-lint: disable-next-line(unsafe-typecast)
        return (roundId, int256(nav), timestamp, timestamp, roundId);
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return getRoundData(token.valuationRound());
    }
}
