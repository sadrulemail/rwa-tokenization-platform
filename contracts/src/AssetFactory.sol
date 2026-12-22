// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

import {AssetCompliance} from "./AssetCompliance.sol";
import {AssetRegistry} from "./AssetRegistry.sol";
import {AssetToken} from "./AssetToken.sol";
import {NavFeed} from "./NavFeed.sol";
import {IAssetCompliance} from "./interfaces/IAssetCompliance.sol";
import {IAssetToken} from "./interfaces/IAssetToken.sol";

/// @title AssetFactory
/// @notice Tokenizes a new asset in one transaction: clones a share token and its compliance
///         module, deploys its Chainlink-compatible NAV feed, mints the deed to the custodian and
///         wires every operator role.
contract AssetFactory is AccessControl {
    bytes32 public constant ASSET_MANAGER_ROLE = keccak256("ASSET_MANAGER_ROLE");

    /// @notice Accounts that receive roles on every new asset.
    struct Operators {
        address admin; // DEFAULT_ADMIN_ROLE on token and compliance (a Safe multisig in production)
        address agent; // AGENT_ROLE: freeze, pause, forced transfer, recovery
        address issuer; // ISSUER_ROLE: the IssuanceDesk
        address valuator; // VALUATOR_ROLE
        address distributor; // DISTRIBUTOR_ROLE: treasury that deposits income
        address complianceOfficer; // COMPLIANCE_ROLE on the compliance module
        address custodian; // receives the deed NFT
    }

    struct AssetParams {
        string name;
        string symbol;
        AssetRegistry.AssetClass assetClass;
        string jurisdiction;
        string metadataURI;
        bytes32 documentHash;
        uint256 maxSupply;
        uint256 navPerShare;
        uint256 assetValue;
        bytes32 valuationReportHash;
        IAssetCompliance.Rules rules;
        uint16[] blockedCountries;
        IAssetToken.Terms terms; // bonds and notes: par, coupon and maturity; zero otherwise
    }

    address public immutable tokenImplementation;
    address public immutable complianceImplementation;
    AssetRegistry public immutable assetRegistry;
    address public immutable identityRegistry;
    address public immutable settlementToken;
    uint8 private immutable _settlementDecimals;

    Operators private _operators;
    address[] private _assets;
    /// @notice NAV price feed (AggregatorV3) of each asset token.
    mapping(address token => address) public navFeedOf;

    /// @notice Tax collector and withholding rates (basis points per tax category) for new assets.
    ///         Each asset's admin can change its own rates later, for example by income type.
    address public defaultTaxCollector;
    uint16[8] private _defaultWithholdingBps;

    event AssetCreated(
        uint256 indexed assetId,
        address indexed token,
        address indexed compliance,
        AssetRegistry.AssetClass assetClass,
        string name,
        string symbol
    );
    event NavFeedDeployed(address indexed token, address indexed feed);
    event OperatorsUpdated(Operators operators);
    event TaxDefaultsUpdated(address indexed taxCollector, uint16[8] withholdingBps);

    error ZeroAddress();
    error WithholdingTooHigh(uint8 category, uint16 bps);
    error TaxCollectorNotSet();

    constructor(
        address admin,
        address tokenImplementation_,
        address complianceImplementation_,
        address assetRegistry_,
        address identityRegistry_,
        address settlementToken_,
        Operators memory operators_
    ) {
        if (
            admin == address(0) || tokenImplementation_ == address(0)
                || complianceImplementation_ == address(0) || assetRegistry_ == address(0)
                || identityRegistry_ == address(0) || settlementToken_ == address(0)
        ) revert ZeroAddress();
        tokenImplementation = tokenImplementation_;
        complianceImplementation = complianceImplementation_;
        assetRegistry = AssetRegistry(assetRegistry_);
        identityRegistry = identityRegistry_;
        settlementToken = settlementToken_;
        _settlementDecimals = IERC20Metadata(settlementToken_).decimals();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _setOperators(operators_);
    }

    function createAsset(AssetParams calldata p)
        external
        onlyRole(ASSET_MANAGER_ROLE)
        returns (address token, address compliance, uint256 assetId)
    {
        token = Clones.clone(tokenImplementation);
        compliance = Clones.clone(complianceImplementation);
        Operators memory ops = _operators;
        _assets.push(token);
        // The feed only stores the token address, so it can be deployed before the token is set up.
        address feed =
            address(new NavFeed(token, _settlementDecimals, string.concat(p.symbol, " NAV per share")));
        navFeedOf[token] = feed;

        assetId = assetRegistry.registerAsset(
            ops.custodian,
            AssetRegistry.NewAsset({
                assetClass: p.assetClass,
                shareToken: token,
                documentHash: p.documentHash,
                name: p.name,
                jurisdiction: p.jurisdiction,
                metadataURI: p.metadataURI
            })
        );

        AssetCompliance(compliance)
            .initialize(
                ops.admin, ops.complianceOfficer, token, identityRegistry, p.rules, p.blockedCountries
            );
        AssetToken(token).initialize(_tokenParams(p, assetId, compliance, ops));

        // slither-disable-next-line reentrancy-events (calls go only to the registry and fresh clones)
        emit AssetCreated(assetId, token, compliance, p.assetClass, p.name, p.symbol);
        emit NavFeedDeployed(token, feed);
    }

    function setOperators(Operators calldata operators_) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setOperators(operators_);
    }

    function operators() external view returns (Operators memory) {
        return _operators;
    }

    /// @notice Sets the tax collector and withholding rates that new assets start with.
    function setTaxDefaults(address taxCollector, uint16[8] calldata withholdingBps)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        bool any = false;
        for (uint8 i = 0; i < 8; ++i) {
            if (withholdingBps[i] > 5000) revert WithholdingTooHigh(i, withholdingBps[i]);
            any = any || withholdingBps[i] != 0;
        }
        if (any && taxCollector == address(0)) revert TaxCollectorNotSet();
        defaultTaxCollector = taxCollector;
        _defaultWithholdingBps = withholdingBps;
        emit TaxDefaultsUpdated(taxCollector, withholdingBps);
    }

    function defaultWithholdingRates() external view returns (uint16[8] memory) {
        return _defaultWithholdingBps;
    }

    function assetCount() external view returns (uint256) {
        return _assets.length;
    }

    function assetAt(uint256 index) external view returns (address) {
        return _assets[index];
    }

    function allAssets() external view returns (address[] memory) {
        return _assets;
    }

    function _tokenParams(AssetParams calldata p, uint256 assetId, address compliance, Operators memory ops)
        private
        view
        returns (AssetToken.InitParams memory)
    {
        return AssetToken.InitParams({
            name: p.name,
            symbol: p.symbol,
            assetId: assetId,
            assetRegistry: address(assetRegistry),
            identityRegistry: identityRegistry,
            compliance: compliance,
            settlementToken: settlementToken,
            maxSupply: p.maxSupply,
            navPerShare: p.navPerShare,
            assetValue: p.assetValue,
            valuationReportHash: p.valuationReportHash,
            admin: ops.admin,
            agent: ops.agent,
            issuer: ops.issuer,
            valuator: ops.valuator,
            distributor: ops.distributor,
            taxCollector: defaultTaxCollector,
            withholdingBps: _defaultWithholdingBps,
            terms: p.terms
        });
    }

    function _setOperators(Operators memory operators_) private {
        if (
            operators_.admin == address(0) || operators_.issuer == address(0)
                || operators_.custodian == address(0)
        ) {
            revert ZeroAddress();
        }
        _operators = operators_;
        emit OperatorsUpdated(operators_);
    }
}
