// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {
    AccessControlUpgradeable
} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {ERC20Upgradeable} from "@openzeppelin/contracts-upgradeable/token/ERC20/ERC20Upgradeable.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

import {IAssetCompliance} from "./interfaces/IAssetCompliance.sol";
import {IAssetToken} from "./interfaces/IAssetToken.sol";
import {IIdentityRegistry} from "./interfaces/IIdentityRegistry.sol";
import {TransferCode} from "./libraries/TransferCode.sol";

/// @title AssetToken
/// @notice Fractional ownership shares of one real-world asset, with ERC-3643 style controls:
///         verified holders only, compliance rules, wallet freeze, partial freeze (pledge or court
///         attachment), partial share locks, forced transfer, batch agent actions and lost-wallet
///         recovery. Also carries the asset's NAV history (read by its NAV feed), the fixed terms of
///         debt instruments, and distributes income (rent, coupons, dividends) to holders in the
///         settlement stablecoin.
/// @dev Deployed as an EIP-1167 clone per asset. Clones are not upgradeable; the compliance module
///      and identity registry are swappable references instead.
///
///      Income uses a pull model: each deposit raises `incomePerShare`, and every balance change
///      first books what the account earned at its old balance. Gas per deposit is constant,
///      whatever the number of holders, and shares bought after a deposit earn nothing from it.
///      Holders claim, or a paying agent pushes the income to their wallets in batches.
///
///      Tax is withheld at source when income is paid out: the withholding goes to `taxCollector`
///      at the rate for the holder's tax category in the identity registry, and the rest to the
///      holder. Rates are per asset because the income type (dividend, profit, rent) decides the rate.
///
///      Balance layout per holder: `balanceOf = free + lockedBalance + frozenTokens`. Locks belong to
///      the issuance desk (pending redemptions); frozen tokens belong to the transfer agent.
contract AssetToken is
    ERC20Upgradeable,
    AccessControlUpgradeable,
    PausableUpgradeable,
    ReentrancyGuardTransient,
    IAssetToken
{
    using SafeERC20 for IERC20;

    /// @notice Transfer agent: pause, freeze, forced transfer and wallet recovery.
    bytes32 public constant AGENT_ROLE = keccak256("AGENT_ROLE");
    /// @notice Mints, redeems and locks shares. Held by the IssuanceDesk.
    bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");
    /// @notice Publishes NAV updates.
    bytes32 public constant VALUATOR_ROLE = keccak256("VALUATOR_ROLE");
    /// @notice Deposits income for distribution.
    bytes32 public constant DISTRIBUTOR_ROLE = keccak256("DISTRIBUTOR_ROLE");
    /// @notice Pays income out to holders' wallets in batches (automatic payouts). Granted per asset.
    bytes32 public constant PAYING_AGENT_ROLE = keccak256("PAYING_AGENT_ROLE");

    uint256 private constant PRECISION = 1e36;
    /// @notice Number of withholding-tax categories (see IIdentityRegistry.setTaxCategory).
    uint8 public constant TAX_CATEGORIES = 8;
    /// @notice Highest withholding rate the contract accepts, in basis points (50%).
    uint16 public constant MAX_WITHHOLDING_BPS = 5000;

    struct InitParams {
        string name;
        string symbol;
        uint256 assetId;
        address assetRegistry;
        address identityRegistry;
        address compliance;
        address settlementToken;
        uint256 maxSupply;
        uint256 navPerShare;
        uint256 assetValue;
        bytes32 valuationReportHash;
        address admin;
        address agent;
        address issuer;
        address valuator;
        address distributor;
        address taxCollector;
        uint16[8] withholdingBps;
        Terms terms;
    }

    struct NavRound {
        uint192 navPerShare;
        uint64 timestamp;
    }

    // Asset links
    uint256 public assetId;
    address public assetRegistry;
    IIdentityRegistry public identityRegistry;
    IAssetCompliance public compliance;
    IERC20 public settlementToken;

    // Supply and holders
    uint256 public maxSupply;
    uint256 public holderCount;
    mapping(address account => bool) public isFrozen;
    mapping(address holder => uint256) public lockedBalance;
    mapping(address holder => uint256) private _frozenTokens;

    // Valuation, in settlement-token units
    uint256 public navPerShare; // price of one whole share (1e18 units)
    uint256 public assetValue;
    uint64 public valuationTimestamp;
    bytes32 public valuationReportHash;
    uint80 public valuationRound;
    mapping(uint80 round => NavRound) private _navRounds;
    /// @notice A NAV older than this (seconds) is stale: the desk will not price at it. 0 = no limit.
    uint32 public maxValuationAge;
    /// @notice Largest NAV move one update may make, in basis points. 0 = no limit.
    uint16 public maxNavChangeBps;

    // Debt instrument terms (zero for equity-like assets)
    Terms private _terms;

    // Income distribution
    uint256 public incomePerShare; // cumulative, scaled by PRECISION per share unit
    uint256 public totalIncomeDeposited;
    uint256 public totalIncomeClaimed;
    uint256 public distributionCount;
    mapping(address account => uint256) private _incomePerSharePaid;
    mapping(address account => uint256) private _incomeOwed;

    // Withholding tax on income paid out
    address public taxCollector;
    uint256 public totalTaxWithheld;
    uint16[8] private _withholdingBps;

    bool private _privileged;

    event ValuationUpdated(
        uint256 navPerShare, uint256 assetValue, bytes32 indexed reportHash, uint64 timestamp
    );
    event ValuationPolicyUpdated(uint32 maxAge, uint16 maxChangeBps);
    event IncomeDeposited(
        uint256 indexed distributionId, uint256 amount, uint256 totalSupply, bytes32 statementHash
    );
    /// @param amount Gross income paid out; the holder received `amount - tax`.
    event IncomeClaimed(address indexed account, uint256 amount, uint256 tax);
    /// @notice One batch of automatic payouts: `accounts` holders were paid `gross`, of which `tax` withheld.
    event IncomePaid(address indexed payingAgent, uint256 accounts, uint256 gross, uint256 tax);
    event WithholdingRatesUpdated(uint16[8] rates);
    event TaxCollectorUpdated(address indexed collector);
    event AddressFrozen(address indexed account, bool frozen, address indexed agent);
    /// @dev ERC-3643 partial freeze events.
    event TokensFrozen(address indexed account, uint256 amount);
    event TokensUnfrozen(address indexed account, uint256 amount);
    event SharesLocked(address indexed holder, uint256 amount, uint256 totalLocked);
    event SharesUnlocked(address indexed holder, uint256 amount, uint256 totalLocked);
    event ForcedTransfer(address indexed from, address indexed to, uint256 amount, address indexed agent);
    event WalletRecovered(
        address indexed lostWallet, address indexed newWallet, uint256 amount, address indexed agent
    );
    event ComplianceUpdated(address indexed compliance);
    event IdentityRegistryUpdated(address indexed identityRegistry);
    event MaxSupplyUpdated(uint256 maxSupply);

    error TransferRejected(uint8 code);
    error ZeroAddress();
    error ZeroAmount();
    error InvalidValuation();
    error NavChangeTooLarge(uint256 previous, uint256 proposed);
    error InvalidPolicy();
    error InvalidTerms();
    error UnknownRound(uint80 round);
    error NoShareholders();
    error NothingToClaim();
    error AccountFrozen(address account);
    error NotVerified(address account);
    error InsufficientUnlocked(address holder, uint256 available, uint256 requested);
    error InsufficientLocked(address holder, uint256 locked, uint256 requested);
    error InsufficientFrozen(address holder, uint256 frozen, uint256 requested);
    error LengthMismatch();
    error SameWallet();
    error MaxSupplyBelowSupply();
    error WithholdingTooHigh(uint8 category, uint16 bps);
    error TaxCollectorNotSet();

    constructor() {
        _disableInitializers();
    }

    function initialize(InitParams calldata p) external initializer {
        if (
            p.admin == address(0) || p.identityRegistry == address(0) || p.compliance == address(0)
                || p.settlementToken == address(0)
        ) revert ZeroAddress();
        if (p.maxSupply == 0) revert ZeroAmount();
        if (p.navPerShare == 0) revert InvalidValuation();
        _validateTerms(p.terms);

        __ERC20_init(p.name, p.symbol);
        __AccessControl_init();
        __Pausable_init();

        assetId = p.assetId;
        assetRegistry = p.assetRegistry;
        identityRegistry = IIdentityRegistry(p.identityRegistry);
        compliance = IAssetCompliance(p.compliance);
        settlementToken = IERC20(p.settlementToken);
        maxSupply = p.maxSupply;
        _terms = p.terms;

        _grantRole(DEFAULT_ADMIN_ROLE, p.admin);
        _grantIfSet(AGENT_ROLE, p.agent);
        _grantIfSet(ISSUER_ROLE, p.issuer);
        _grantIfSet(VALUATOR_ROLE, p.valuator);
        _grantIfSet(DISTRIBUTOR_ROLE, p.distributor);

        _setValuation(p.navPerShare, p.assetValue, p.valuationReportHash);
        if (p.taxCollector != address(0)) _setTaxCollector(p.taxCollector);
        _setWithholding(p.withholdingBps);
    }

    // ---------------------------------------------------------------------------------------
    // Transfer checks
    // ---------------------------------------------------------------------------------------

    /// @notice Pre-flight check for a mint (`from` = 0), burn (`to` = 0) or transfer.
    /// @return A TransferCode value. Anything but OK means the movement would revert.
    function transferStatus(address from, address to, uint256 amount) external view returns (uint8) {
        return _transferStatus(from, to, amount);
    }

    /// @notice ERC-1404: the restriction code for a transfer, 0 when it is allowed.
    function detectTransferRestriction(address from, address to, uint256 value)
        external
        view
        returns (uint8)
    {
        return _transferStatus(from, to, value);
    }

    /// @notice ERC-1404: human-readable text for a restriction code.
    function messageForTransferRestriction(uint8 code) external pure returns (string memory) {
        return TransferCode.message(code);
    }

    /// @notice Shares the holder can transfer or lock: balance minus locked and frozen shares.
    function freeBalanceOf(address holder) public view returns (uint256) {
        return balanceOf(holder) - lockedBalance[holder] - _frozenTokens[holder];
    }

    /// @notice ERC-3643: shares frozen in the holder's wallet by the transfer agent.
    function getFrozenTokens(address holder) external view returns (uint256) {
        return _frozenTokens[holder];
    }

    // The batch functions call these once per entry; the calls go to the platform's own identity
    // registry and compliance module, and the batches are sized by the agent.
    // slither-disable-start calls-loop,costly-loop
    function _transferStatus(address from, address to, uint256 amount) internal view returns (uint8) {
        if (paused()) return TransferCode.PAUSED;
        if (to == address(0)) return TransferCode.OK; // burns: issuer-only and lock-aware
        if (isMatured()) return TransferCode.MATURED;
        if (from == address(0)) {
            if (totalSupply() + amount > maxSupply) return TransferCode.SUPPLY_CAP;
        } else {
            if (isFrozen[from]) return TransferCode.SENDER_FROZEN;
            if (!identityRegistry.isVerified(from)) return TransferCode.SENDER_NOT_VERIFIED;
            uint256 balance = balanceOf(from);
            if (amount > balance) return TransferCode.INSUFFICIENT_BALANCE;
            uint256 unlocked = balance - lockedBalance[from];
            if (amount > unlocked) return TransferCode.LOCKED_BALANCE;
            if (amount + _frozenTokens[from] > unlocked) return TransferCode.FROZEN_TOKENS;
        }
        if (isFrozen[to]) return TransferCode.RECEIVER_FROZEN;
        if (!identityRegistry.isVerified(to)) return TransferCode.RECEIVER_NOT_VERIFIED;
        return compliance.checkTransfer(from, to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (!_privileged) {
            uint8 code = _transferStatus(from, to, value);
            if (code != TransferCode.OK) revert TransferRejected(code);
        }
        // Book income earned at the old balances before they change.
        _accrue(from);
        _accrue(to);

        uint256 fromBefore = from == address(0) ? 0 : balanceOf(from);
        uint256 toBefore = to == address(0) ? 0 : balanceOf(to);
        super._update(from, to, value);

        if (value != 0 && from != to) {
            if (to != address(0) && toBefore == 0) holderCount += 1;
            if (from != address(0) && fromBefore == value) holderCount -= 1;
        }
    }

    // slither-disable-end calls-loop,costly-loop

    /// @notice Sends shares to several verified investors in one transaction; every leg is checked.
    function batchTransfer(address[] calldata to, uint256[] calldata amounts) external {
        if (to.length != amounts.length) revert LengthMismatch();
        for (uint256 i = 0; i < to.length; ++i) {
            _transfer(msg.sender, to[i], amounts[i]);
        }
    }

    // ---------------------------------------------------------------------------------------
    // Issuer: primary issuance and redemption (IssuanceDesk)
    // ---------------------------------------------------------------------------------------

    function mint(address to, uint256 amount) external onlyRole(ISSUER_ROLE) {
        if (amount == 0) revert ZeroAmount();
        _mint(to, amount);
    }

    /// @notice Burns shares that were locked for a redemption request or at maturity.
    function redeem(address holder, uint256 amount) external onlyRole(ISSUER_ROLE) {
        if (amount == 0) revert ZeroAmount();
        uint256 locked = lockedBalance[holder];
        if (amount > locked) revert InsufficientLocked(holder, locked, amount);
        lockedBalance[holder] = locked - amount;
        emit SharesUnlocked(holder, amount, locked - amount);
        _burn(holder, amount);
    }

    /// @notice Locks shares in the holder's wallet while a redemption request is pending.
    /// @dev The holder keeps earning income on locked shares until they are redeemed.
    function lockShares(address holder, uint256 amount) external onlyRole(ISSUER_ROLE) {
        if (amount == 0) revert ZeroAmount();
        uint256 free = freeBalanceOf(holder);
        if (amount > free) revert InsufficientUnlocked(holder, free, amount);
        lockedBalance[holder] += amount;
        emit SharesLocked(holder, amount, lockedBalance[holder]);
    }

    function unlockShares(address holder, uint256 amount) external onlyRole(ISSUER_ROLE) {
        uint256 locked = lockedBalance[holder];
        if (amount > locked) revert InsufficientLocked(holder, locked, amount);
        lockedBalance[holder] = locked - amount;
        emit SharesUnlocked(holder, amount, locked - amount);
    }

    // ---------------------------------------------------------------------------------------
    // Valuation and terms
    // ---------------------------------------------------------------------------------------

    /// @param newNavPerShare Price of one whole share in settlement-token units.
    /// @param newAssetValue Appraised value of the whole asset in settlement-token units.
    /// @param reportHash Hash of the valuation report kept off-chain.
    function updateValuation(uint256 newNavPerShare, uint256 newAssetValue, bytes32 reportHash)
        external
        onlyRole(VALUATOR_ROLE)
    {
        if (newNavPerShare == 0) revert InvalidValuation();
        uint16 band = maxNavChangeBps;
        if (band != 0) {
            uint256 previous = navPerShare;
            uint256 diff = newNavPerShare > previous ? newNavPerShare - previous : previous - newNavPerShare;
            if (diff * 10_000 > previous * band) revert NavChangeTooLarge(previous, newNavPerShare);
        }
        _setValuation(newNavPerShare, newAssetValue, reportHash);
    }

    /// @notice Sets how old a NAV may be before the desk stops pricing at it, and how far one update
    ///         may move it. A larger move needs the admin to widen the band first. 0 turns a check off.
    function setValuationPolicy(uint32 maxAge, uint16 maxChangeBps) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (maxChangeBps > 10_000) revert InvalidPolicy();
        maxValuationAge = maxAge;
        maxNavChangeBps = maxChangeBps;
        emit ValuationPolicyUpdated(maxAge, maxChangeBps);
    }

    /// @notice True when the NAV is recent enough to price subscriptions and redemptions at.
    function isValuationCurrent() public view returns (bool) {
        uint32 maxAge = maxValuationAge;
        return maxAge == 0 || block.timestamp <= uint256(valuationTimestamp) + maxAge;
    }

    /// @notice NAV of a past valuation round (1 = the issue valuation). Read by the asset's NAV feed.
    function navRound(uint80 round) external view returns (uint256 nav, uint64 timestamp) {
        if (round == 0 || round > valuationRound) revert UnknownRound(round);
        NavRound memory r = _navRounds[round];
        return (r.navPerShare, r.timestamp);
    }

    /// @notice Par value, coupon and maturity of a debt instrument; all zero for other assets.
    function terms() external view returns (Terms memory) {
        return _terms;
    }

    /// @notice True from the maturity date on. A matured instrument only moves by redemption at par.
    function isMatured() public view returns (bool) {
        uint64 maturity = _terms.maturityDate;
        return maturity != 0 && block.timestamp >= maturity;
    }

    function _setValuation(uint256 newNavPerShare, uint256 newAssetValue, bytes32 reportHash) private {
        if (newNavPerShare > type(uint192).max) revert InvalidValuation();
        navPerShare = newNavPerShare;
        assetValue = newAssetValue;
        valuationReportHash = reportHash;
        valuationTimestamp = uint64(block.timestamp);
        uint80 round = ++valuationRound;
        _navRounds[round] = NavRound(uint192(newNavPerShare), uint64(block.timestamp));
        emit ValuationUpdated(newNavPerShare, newAssetValue, reportHash, uint64(block.timestamp));
    }

    function _validateTerms(Terms calldata t) private view {
        uint8 months = t.couponMonths;
        bool monthsOk = months == 0 || months == 1 || months == 3 || months == 6 || months == 12;
        bool maturityOk = t.maturityDate == 0 || (t.maturityDate > block.timestamp && t.parValue != 0);
        if (!monthsOk || !maturityOk || t.couponBps > 5000) revert InvalidTerms();
    }

    // ---------------------------------------------------------------------------------------
    // Income distribution
    // ---------------------------------------------------------------------------------------

    /// @notice Deposits rent, coupon or dividend income for all current holders, pro rata.
    /// @param statementHash Hash of the period income statement kept off-chain.
    function depositIncome(uint256 amount, bytes32 statementHash)
        external
        onlyRole(DISTRIBUTOR_ROLE)
        nonReentrant
    {
        if (amount == 0) revert ZeroAmount();
        uint256 supply = totalSupply();
        if (supply == 0) revert NoShareholders();
        settlementToken.safeTransferFrom(msg.sender, address(this), amount);
        incomePerShare += (amount * PRECISION) / supply;
        totalIncomeDeposited += amount;
        uint256 distributionId = ++distributionCount;
        emit IncomeDeposited(distributionId, amount, supply, statementHash);
    }

    /// @notice Pays out the caller's income, less tax withheld at source.
    /// @return amount Gross income paid out.
    /// @return tax Part of `amount` sent to the tax collector.
    function claimIncome() external nonReentrant whenNotPaused returns (uint256 amount, uint256 tax) {
        if (isFrozen[msg.sender]) revert AccountFrozen(msg.sender);
        (amount, tax) = _payout(msg.sender);
        if (amount == 0) revert NothingToClaim();
    }

    /// @notice Automatic payout: sends each listed holder's income to their wallet, less tax, as if
    ///         they had claimed. Frozen wallets and holders with nothing owed are skipped.
    /// @dev Restricted to the paying agent so that only the platform decides when a holder's income
    ///      (and so its tax point) is paid. Pass holders in batches to stay within the block gas limit.
    function payIncome(address[] calldata accounts)
        external
        onlyRole(PAYING_AGENT_ROLE)
        nonReentrant
        whenNotPaused
        returns (uint256 gross, uint256 tax)
    {
        uint256 paid = 0;
        for (uint256 i = 0; i < accounts.length; ++i) {
            address account = accounts[i];
            if (account == address(0) || isFrozen[account]) continue;
            (uint256 amount, uint256 withheld) = _payout(account);
            if (amount == 0) continue;
            gross += amount;
            tax += withheld;
            ++paid;
        }
        emit IncomePaid(msg.sender, paid, gross, tax);
    }

    /// @notice Gross income the account can claim now.
    function claimableIncome(address account) external view returns (uint256) {
        return _incomeOwed[account] + _pendingIncome(account);
    }

    /// @notice What a claim would pay now: gross, tax withheld at source and net to the holder.
    function previewClaim(address account) external view returns (uint256 gross, uint256 tax, uint256 net) {
        gross = _incomeOwed[account] + _pendingIncome(account);
        tax = _withholdingOn(account, gross);
        net = gross - tax;
    }

    /// @notice Withholding rate in basis points that applies to the account's income now.
    function withholdingRateOf(address account) public view returns (uint16) {
        // slither-disable-next-line calls-loop (payIncome reads the platform's identity registry per holder)
        uint8 category = identityRegistry.taxCategoryOf(account);
        return category < TAX_CATEGORIES ? _withholdingBps[category] : _withholdingBps[0];
    }

    /// @notice Withholding rates in basis points, indexed by tax category.
    function withholdingRates() external view returns (uint16[8] memory) {
        return _withholdingBps;
    }

    /// @notice Sets the withholding rate for every tax category, in basis points.
    function setWithholdingRates(uint16[8] calldata rates) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setWithholding(rates);
    }

    /// @notice Wallet that receives tax withheld, for deposit with the tax authority.
    function setTaxCollector(address collector) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setTaxCollector(collector);
    }

    function _payout(address account) private returns (uint256 amount, uint256 tax) {
        _accrue(account);
        amount = _incomeOwed[account];
        if (amount == 0) return (0, 0);
        tax = _withholdingOn(account, amount);
        _incomeOwed[account] = 0;
        // slither-disable-start costly-loop (payIncome keeps the running totals exact after every holder)
        totalIncomeClaimed += amount;
        totalTaxWithheld += tax;
        // slither-disable-end costly-loop
        if (tax != 0) settlementToken.safeTransfer(taxCollector, tax);
        settlementToken.safeTransfer(account, amount - tax);
        emit IncomeClaimed(account, amount, tax);
    }

    function _withholdingOn(address account, uint256 gross) private view returns (uint256) {
        if (gross == 0) return 0;
        return (gross * withholdingRateOf(account)) / 10_000;
    }

    function _setWithholding(uint16[8] memory rates) private {
        bool any = false;
        for (uint8 i = 0; i < TAX_CATEGORIES; ++i) {
            if (rates[i] > MAX_WITHHOLDING_BPS) revert WithholdingTooHigh(i, rates[i]);
            any = any || rates[i] != 0;
        }
        if (any && taxCollector == address(0)) revert TaxCollectorNotSet();
        _withholdingBps = rates;
        emit WithholdingRatesUpdated(rates);
    }

    function _setTaxCollector(address collector) private {
        if (collector == address(0)) revert ZeroAddress();
        taxCollector = collector;
        emit TaxCollectorUpdated(collector);
    }

    function _pendingIncome(address account) private view returns (uint256) {
        return (balanceOf(account) * (incomePerShare - _incomePerSharePaid[account])) / PRECISION;
    }

    function _accrue(address account) private {
        if (account == address(0)) return;
        uint256 pending = _pendingIncome(account);
        if (pending != 0) _incomeOwed[account] += pending;
        _incomePerSharePaid[account] = incomePerShare;
    }

    // ---------------------------------------------------------------------------------------
    // Agent controls (ERC-3643 names)
    // ---------------------------------------------------------------------------------------

    /// @notice Freezes or unfreezes a whole wallet: no transfers or claims while frozen.
    function setAddressFrozen(address account, bool frozen) external onlyRole(AGENT_ROLE) {
        _setAddressFrozen(account, frozen);
    }

    function batchSetAddressFrozen(address[] calldata accounts, bool[] calldata frozen)
        external
        onlyRole(AGENT_ROLE)
    {
        if (accounts.length != frozen.length) revert LengthMismatch();
        for (uint256 i = 0; i < accounts.length; ++i) {
            _setAddressFrozen(accounts[i], frozen[i]);
        }
    }

    /// @notice Freezes part of a holding, e.g. shares pledged as loan security or attached by a
    ///         court. Frozen shares keep earning income but cannot move until unfrozen.
    function freezePartialTokens(address account, uint256 amount) external onlyRole(AGENT_ROLE) {
        _freezePartial(account, amount);
    }

    function unfreezePartialTokens(address account, uint256 amount) external onlyRole(AGENT_ROLE) {
        _unfreezePartial(account, amount);
    }

    function batchFreezePartialTokens(address[] calldata accounts, uint256[] calldata amounts)
        external
        onlyRole(AGENT_ROLE)
    {
        if (accounts.length != amounts.length) revert LengthMismatch();
        for (uint256 i = 0; i < accounts.length; ++i) {
            _freezePartial(accounts[i], amounts[i]);
        }
    }

    function batchUnfreezePartialTokens(address[] calldata accounts, uint256[] calldata amounts)
        external
        onlyRole(AGENT_ROLE)
    {
        if (accounts.length != amounts.length) revert LengthMismatch();
        for (uint256 i = 0; i < accounts.length; ++i) {
            _unfreezePartial(accounts[i], amounts[i]);
        }
    }

    /// @notice Moves shares without the holder's signature, e.g. on a court order, pledge
    ///         enforcement or estate settlement. Skips compliance rules but the receiver must be
    ///         verified. Frozen, then locked, shares are released as needed.
    function forcedTransfer(address from, address to, uint256 amount) external onlyRole(AGENT_ROLE) {
        _forcedTransfer(from, to, amount);
    }

    function batchForcedTransfer(address[] calldata from, address[] calldata to, uint256[] calldata amounts)
        external
        onlyRole(AGENT_ROLE)
    {
        if (from.length != to.length || from.length != amounts.length) revert LengthMismatch();
        for (uint256 i = 0; i < from.length; ++i) {
            _forcedTransfer(from[i], to[i], amounts[i]);
        }
    }

    /// @notice Moves everything a lost wallet holds (shares, locks, frozen shares, unclaimed
    ///         income, freeze status) to the investor's new verified wallet.
    function recoverWallet(address lostWallet, address newWallet) external onlyRole(AGENT_ROLE) {
        if (lostWallet == address(0) || newWallet == address(0)) revert ZeroAddress();
        if (lostWallet == newWallet) revert SameWallet();
        if (!identityRegistry.isVerified(newWallet)) revert NotVerified(newWallet);

        _accrue(lostWallet);
        _accrue(newWallet);
        _incomeOwed[newWallet] += _incomeOwed[lostWallet];
        _incomeOwed[lostWallet] = 0;

        uint256 locked = lockedBalance[lostWallet];
        if (locked != 0) {
            lockedBalance[lostWallet] = 0;
            lockedBalance[newWallet] += locked;
        }
        uint256 frozenTokens = _frozenTokens[lostWallet];
        if (frozenTokens != 0) {
            _frozenTokens[lostWallet] = 0;
            _frozenTokens[newWallet] += frozenTokens;
            emit TokensUnfrozen(lostWallet, frozenTokens);
            emit TokensFrozen(newWallet, frozenTokens);
        }
        if (isFrozen[lostWallet]) {
            isFrozen[newWallet] = true;
            emit AddressFrozen(newWallet, true, msg.sender);
        }

        uint256 amount = balanceOf(lostWallet);
        _privilegedTransfer(lostWallet, newWallet, amount);
        emit WalletRecovered(lostWallet, newWallet, amount, msg.sender);
    }

    function pause() external onlyRole(AGENT_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(AGENT_ROLE) {
        _unpause();
    }

    function _setAddressFrozen(address account, bool frozen) private {
        if (account == address(0)) revert ZeroAddress();
        isFrozen[account] = frozen;
        emit AddressFrozen(account, frozen, msg.sender);
    }

    function _freezePartial(address account, uint256 amount) private {
        if (account == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        uint256 free = freeBalanceOf(account);
        if (amount > free) revert InsufficientUnlocked(account, free, amount);
        _frozenTokens[account] += amount;
        emit TokensFrozen(account, amount);
    }

    function _unfreezePartial(address account, uint256 amount) private {
        if (amount == 0) revert ZeroAmount();
        uint256 frozen = _frozenTokens[account];
        if (amount > frozen) revert InsufficientFrozen(account, frozen, amount);
        _frozenTokens[account] = frozen - amount;
        emit TokensUnfrozen(account, amount);
    }

    function _forcedTransfer(address from, address to, uint256 amount) private {
        if (from == address(0) || to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        // slither-disable-next-line calls-loop (batchForcedTransfer: the platform's identity registry)
        if (!identityRegistry.isVerified(to)) revert NotVerified(to);
        uint256 balance = balanceOf(from);
        if (amount > balance) revert ERC20InsufficientBalance(from, balance, amount);
        uint256 free = freeBalanceOf(from);
        if (amount > free) {
            uint256 needed = amount - free;
            uint256 frozen = _frozenTokens[from];
            uint256 unfreeze = needed < frozen ? needed : frozen;
            if (unfreeze != 0) {
                _frozenTokens[from] = frozen - unfreeze;
                emit TokensUnfrozen(from, unfreeze);
                needed -= unfreeze;
            }
            if (needed != 0) {
                lockedBalance[from] -= needed;
                emit SharesUnlocked(from, needed, lockedBalance[from]);
            }
        }
        _privilegedTransfer(from, to, amount);
        emit ForcedTransfer(from, to, amount, msg.sender);
    }

    // A storage flag rather than a parameter, because ERC20's _transfer reaches _update without one.
    // slither-disable-start costly-loop
    function _privilegedTransfer(address from, address to, uint256 amount) private {
        _privileged = true;
        _transfer(from, to, amount);
        _privileged = false;
    }
    // slither-disable-end costly-loop

    // ---------------------------------------------------------------------------------------
    // Admin
    // ---------------------------------------------------------------------------------------

    function setCompliance(address newCompliance) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (newCompliance == address(0)) revert ZeroAddress();
        compliance = IAssetCompliance(newCompliance);
        emit ComplianceUpdated(newCompliance);
    }

    function setIdentityRegistry(address newRegistry) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (newRegistry == address(0)) revert ZeroAddress();
        identityRegistry = IIdentityRegistry(newRegistry);
        emit IdentityRegistryUpdated(newRegistry);
    }

    function setMaxSupply(uint256 newMaxSupply) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (newMaxSupply < totalSupply()) revert MaxSupplyBelowSupply();
        maxSupply = newMaxSupply;
        emit MaxSupplyUpdated(newMaxSupply);
    }

    function _grantIfSet(bytes32 role, address account) private {
        if (account != address(0)) _grantRole(role, account);
    }
}
