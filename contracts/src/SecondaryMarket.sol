// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

import {AssetRegistry} from "./AssetRegistry.sol";
import {IAssetToken} from "./interfaces/IAssetToken.sol";

/// @title SecondaryMarket
/// @notice Bulletin-board market where verified investors trade asset shares with each other:
///         - Sell orders: the seller approves this contract for the shares; shares stay in the
///           seller's wallet (and keep earning income) until a buyer fills.
///         - Buy orders: the buyer's stablecoin is escrowed here until a seller fills or it is cancelled.
///         - Fills settle delivery-versus-payment in one transaction: shares move only through the
///           token's own transfer, so every compliance rule (KYC, freeze, lock-up, tier, country,
///           holder and balance caps, maturity) applies to every trade, and payment moves only if
///           the shares do.
///         - Circuit breaker: a supervisor can halt trading in an asset and set a price band around
///           NAV, checked when an order is placed and again when it is filled.
/// @dev Partial fills are allowed. Trade value is rounded down, so a buyer never pays more than
///      shares x price and the escrow always covers the remaining part of a buy order.
contract SecondaryMarket is AccessControl, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    /// @notice Halts trading, sets price bands and can cancel any order (e.g. of a frozen wallet).
    bytes32 public constant SUPERVISOR_ROLE = keccak256("SUPERVISOR_ROLE");

    uint256 private constant SHARE_UNIT = 1e18;
    uint16 public constant MAX_FEE_BPS = 100;
    uint16 public constant MAX_BAND_BPS = 5000;
    uint64 public constant MAX_ORDER_LIFETIME = 180 days;

    enum Side {
        Sell,
        Buy
    }

    enum Status {
        Open,
        Filled,
        Cancelled
    }

    struct Order {
        Side side;
        Status status;
        uint64 createdAt;
        uint64 expiresAt;
        address token;
        address maker;
        uint256 shares; // order size
        uint256 filled; // shares traded so far
        uint256 price; // settlement-token units per whole share
        uint256 escrow; // stablecoin still held for a buy order
    }

    struct MarketConfig {
        bool halted;
        uint16 priceBandBps; // max distance from NAV, 0 = no band
    }

    IERC20 public immutable settlementToken;
    AssetRegistry public immutable assetRegistry;
    address public feeCollector;
    uint16 public feeBps;
    uint256 public orderCount;
    mapping(uint256 id => Order) private _orders;
    mapping(address token => MarketConfig) private _config;
    mapping(address token => uint256) public lastPrice;
    mapping(address token => uint64) public lastTradeAt;

    event OrderPlaced(
        uint256 indexed id,
        Side indexed side,
        address indexed token,
        address maker,
        uint256 shares,
        uint256 price,
        uint64 expiresAt
    );
    event OrderCancelled(uint256 indexed id, address indexed by, uint256 refund);
    /// @param value Paid by the buyer; the seller received `value - fee`.
    event Trade(
        uint256 indexed orderId,
        address indexed token,
        address indexed seller,
        address buyer,
        uint256 shares,
        uint256 price,
        uint256 value,
        uint256 fee
    );
    event MarketConfigUpdated(address indexed token, bool halted, uint16 priceBandBps);
    event FeeUpdated(uint16 feeBps, address indexed feeCollector);

    error ZeroAddress();
    error ZeroAmount();
    error ZeroValue();
    error AssetNotActive(address token);
    error TradingHalted(address token);
    error NotVerified(address account);
    error PriceOutsideBand(uint256 price, uint256 nav, uint16 bandBps);
    error InvalidExpiry(uint64 expiresAt);
    error UnknownOrder(uint256 id);
    error OrderNotOpen(uint256 id);
    error OrderExpired(uint256 id);
    error NotMaker(uint256 id);
    error SelfTrade(uint256 id);
    error ExceedsOrder(uint256 id, uint256 remaining, uint256 requested);
    error InsufficientShares(uint256 available, uint256 requested);
    error InvalidConfig();

    constructor(address admin, address settlementToken_, address assetRegistry_, address feeCollector_) {
        if (
            admin == address(0) || settlementToken_ == address(0) || assetRegistry_ == address(0)
                || feeCollector_ == address(0)
        ) revert ZeroAddress();
        settlementToken = IERC20(settlementToken_);
        assetRegistry = AssetRegistry(assetRegistry_);
        feeCollector = feeCollector_;
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    // ---------------------------------------------------------------------------------------
    // Orders
    // ---------------------------------------------------------------------------------------

    /// @notice Offers `shares` at `price` per share. Approve this contract on the token for the shares.
    function placeSellOrder(address token, uint256 shares, uint256 price, uint64 expiresAt)
        external
        nonReentrant
        returns (uint256 id)
    {
        _checkNewOrder(token, shares, price, expiresAt);
        uint256 free = IAssetToken(token).freeBalanceOf(msg.sender);
        if (shares > free) revert InsufficientShares(free, shares);
        id = _create(Side.Sell, token, shares, price, expiresAt, 0);
    }

    /// @notice Bids for `shares` at `price` per share; escrows shares x price. Approve the stablecoin first.
    function placeBuyOrder(address token, uint256 shares, uint256 price, uint64 expiresAt)
        external
        nonReentrant
        returns (uint256 id)
    {
        _checkNewOrder(token, shares, price, expiresAt);
        uint256 value = _value(shares, price);
        id = _create(Side.Buy, token, shares, price, expiresAt, value);
        settlementToken.safeTransferFrom(msg.sender, address(this), value);
    }

    /// @notice Takes `shares` of an open order. Buying from a sell order needs a stablecoin
    ///         allowance; selling into a buy order needs a share allowance on the token.
    /// @return value Stablecoin paid by the buyer.
    // One function so the checks, the fill and both settlement legs read in order.
    // slither-disable-next-line cyclomatic-complexity
    function fill(uint256 id, uint256 shares) external nonReentrant returns (uint256 value) {
        Order storage o = _order(id);
        if (o.status != Status.Open) revert OrderNotOpen(id);
        if (block.timestamp >= o.expiresAt) revert OrderExpired(id);
        if (o.maker == msg.sender) revert SelfTrade(id);
        if (shares == 0) revert ZeroAmount();
        uint256 remaining = o.shares - o.filled;
        if (shares > remaining) revert ExceedsOrder(id, remaining, shares);
        address token = o.token;
        _checkMarket(token, o.price);

        value = _value(shares, o.price);
        uint256 fee = (value * feeBps) / 10_000;
        bool sell = o.side == Side.Sell;
        (address seller, address buyer) = sell ? (o.maker, msg.sender) : (msg.sender, o.maker);

        o.filled += shares;
        uint256 refund = 0;
        if (!sell) {
            o.escrow -= value;
            if (o.filled == o.shares) {
                refund = o.escrow;
                o.escrow = 0;
            }
        }
        if (o.filled == o.shares) o.status = Status.Filled;
        lastPrice[token] = o.price;
        lastTradeAt[token] = uint64(block.timestamp);

        // Delivery: the token applies every transfer rule and reverts the whole trade if one fails.
        IERC20(token).safeTransferFrom(seller, buyer, shares);
        // Payment.
        if (sell) {
            settlementToken.safeTransferFrom(buyer, seller, value - fee);
            if (fee != 0) settlementToken.safeTransferFrom(buyer, feeCollector, fee);
        } else {
            settlementToken.safeTransfer(seller, value - fee);
            if (fee != 0) settlementToken.safeTransfer(feeCollector, fee);
            if (refund != 0) settlementToken.safeTransfer(buyer, refund);
        }
        emit Trade(id, token, seller, buyer, shares, o.price, value, fee);
    }

    /// @notice Withdraws an order, expired or not. Only the maker or a supervisor may cancel.
    function cancelOrder(uint256 id) external nonReentrant {
        Order storage o = _order(id);
        if (o.status != Status.Open) revert OrderNotOpen(id);
        if (o.maker != msg.sender && !hasRole(SUPERVISOR_ROLE, msg.sender)) revert NotMaker(id);
        o.status = Status.Cancelled;
        uint256 refund = o.escrow;
        o.escrow = 0;
        if (refund != 0) settlementToken.safeTransfer(o.maker, refund);
        emit OrderCancelled(id, msg.sender, refund);
    }

    // ---------------------------------------------------------------------------------------
    // Supervision and admin
    // ---------------------------------------------------------------------------------------

    function setMarketConfig(address token, bool halted, uint16 priceBandBps)
        external
        onlyRole(SUPERVISOR_ROLE)
    {
        if (token == address(0)) revert ZeroAddress();
        if (priceBandBps > MAX_BAND_BPS) revert InvalidConfig();
        _config[token] = MarketConfig({halted: halted, priceBandBps: priceBandBps});
        emit MarketConfigUpdated(token, halted, priceBandBps);
    }

    function setFee(uint16 newFeeBps, address newCollector) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (newCollector == address(0)) revert ZeroAddress();
        if (newFeeBps > MAX_FEE_BPS) revert InvalidConfig();
        feeBps = newFeeBps;
        feeCollector = newCollector;
        emit FeeUpdated(newFeeBps, newCollector);
    }

    // ---------------------------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------------------------

    function getOrder(uint256 id) external view returns (Order memory) {
        return _order(id);
    }

    function marketConfig(address token) external view returns (MarketConfig memory) {
        return _config[token];
    }

    /// @notice Stablecoin value of `shares` at `price`, rounded down.
    function valueOf(uint256 shares, uint256 price) external pure returns (uint256) {
        return _value(shares, price);
    }

    // ---------------------------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------------------------

    function _checkNewOrder(address token, uint256 shares, uint256 price, uint64 expiresAt) private view {
        if (shares == 0 || price == 0) revert ZeroAmount();
        if (expiresAt <= block.timestamp || expiresAt > block.timestamp + MAX_ORDER_LIFETIME) {
            revert InvalidExpiry(expiresAt);
        }
        if (!IAssetToken(token).identityRegistry().isVerified(msg.sender)) revert NotVerified(msg.sender);
        if (_value(shares, price) == 0) revert ZeroValue();
        _checkMarket(token, price);
    }

    function _checkMarket(address token, uint256 price) private view {
        if (!assetRegistry.isActiveToken(token)) revert AssetNotActive(token);
        MarketConfig memory c = _config[token];
        if (c.halted) revert TradingHalted(token);
        if (c.priceBandBps != 0) {
            uint256 nav = IAssetToken(token).navPerShare();
            uint256 diff = price > nav ? price - nav : nav - price;
            if (diff * 10_000 > nav * c.priceBandBps) revert PriceOutsideBand(price, nav, c.priceBandBps);
        }
    }

    function _create(
        Side side,
        address token,
        uint256 shares,
        uint256 price,
        uint64 expiresAt,
        uint256 escrow
    ) private returns (uint256 id) {
        id = ++orderCount;
        _orders[id] = Order({
            side: side,
            status: Status.Open,
            createdAt: uint64(block.timestamp),
            expiresAt: expiresAt,
            token: token,
            maker: msg.sender,
            shares: shares,
            filled: 0,
            price: price,
            escrow: escrow
        });
        emit OrderPlaced(id, side, token, msg.sender, shares, price, expiresAt);
    }

    function _order(uint256 id) private view returns (Order storage o) {
        if (id == 0 || id > orderCount) revert UnknownOrder(id);
        o = _orders[id];
    }

    function _value(uint256 shares, uint256 price) private pure returns (uint256) {
        return (shares * price) / SHARE_UNIT;
    }
}
