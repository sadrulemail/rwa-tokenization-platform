// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title TransferCode
/// @notice Reason codes returned by `AssetToken.transferStatus` (and its ERC-1404 twin
///         `detectTransferRestriction`) and carried by `TransferRejected`.
/// @dev Front ends map these to messages, so an investor sees why a transfer would fail before signing.
library TransferCode {
    uint8 internal constant OK = 0;
    uint8 internal constant PAUSED = 1;
    uint8 internal constant SENDER_FROZEN = 2;
    uint8 internal constant RECEIVER_FROZEN = 3;
    uint8 internal constant SENDER_NOT_VERIFIED = 4;
    uint8 internal constant RECEIVER_NOT_VERIFIED = 5;
    uint8 internal constant INSUFFICIENT_BALANCE = 6;
    uint8 internal constant LOCKED_BALANCE = 7;
    uint8 internal constant LOCKUP_ACTIVE = 8;
    uint8 internal constant TIER_TOO_LOW = 9;
    uint8 internal constant COUNTRY_BLOCKED = 10;
    uint8 internal constant HOLDER_LIMIT = 11;
    uint8 internal constant BALANCE_LIMIT = 12;
    uint8 internal constant SUPPLY_CAP = 13;
    uint8 internal constant FROZEN_TOKENS = 14;
    uint8 internal constant MATURED = 15;

    /// @notice Plain-English text for a code, as ERC-1404 `messageForTransferRestriction` returns it.
    function message(uint8 code) internal pure returns (string memory) {
        if (code == OK) return "Allowed";
        if (code == PAUSED) return "Asset is paused";
        if (code == SENDER_FROZEN) return "Sender wallet is frozen";
        if (code == RECEIVER_FROZEN) return "Receiver wallet is frozen";
        if (code == SENDER_NOT_VERIFIED) return "Sender is not a verified investor";
        if (code == RECEIVER_NOT_VERIFIED) return "Receiver is not a verified investor";
        if (code == INSUFFICIENT_BALANCE) return "Amount exceeds balance";
        if (code == LOCKED_BALANCE) return "Shares are locked for redemption";
        if (code == LOCKUP_ACTIVE) return "Lock-up period is running";
        if (code == TIER_TOO_LOW) return "Receiver tier is below the minimum";
        if (code == COUNTRY_BLOCKED) return "Receiver country is restricted";
        if (code == HOLDER_LIMIT) return "Holder limit reached";
        if (code == BALANCE_LIMIT) return "Receiver would exceed the holding limit";
        if (code == SUPPLY_CAP) return "Maximum supply exceeded";
        if (code == FROZEN_TOKENS) return "Shares are frozen by the transfer agent";
        if (code == MATURED) return "Instrument has matured";
        return "Unknown restriction";
    }
}
