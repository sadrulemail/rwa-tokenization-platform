# Changelog

All notable changes to this project. Versions follow [Semantic Versioning](https://semver.org/); the
format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [1.3.0] - 2026-12-22

Real-world asset features: bonds with maturity, ERC-3643 style agent controls in the token, automatic
income payouts, proof of reserves, a Chainlink-compatible NAV feed, an investor-to-investor secondary
market, and redemption policies.

### Added

- **Bonds and notes** (contracts): asset class 3 (Bond). `IAssetToken.Terms {maturityDate, couponBps,
  couponMonths, parValue}` is set at issue through `AssetFactory.AssetParams.terms` and validated by the
  token (coupon every 1, 3, 6 or 12 months; maturity in the future with a face value). From the maturity
  date `isMatured()` is true, transfers return code 15 and the desk takes no new requests.
  `IssuanceDesk.redeemAtMaturity(token, holders)` (operator, batches) and `claimAtMaturity(token)` (the
  holder) burn the units and pay face value from the treasury (`MaturityRedeemed`). The asset page shows the
  terms and principal repaid; the asset manager tokenizes with terms and repays from the console.
- **ERC-3643 style controls** in `AssetToken`: partial freeze of a holding (`freezePartialTokens`,
  `unfreezePartialTokens`, batch versions, `getFrozenTokens`, `TokensFrozen` / `TokensUnfrozen`),
  `batchSetAddressFrozen`, `batchForcedTransfer`, `batchTransfer`; frozen shares are released before locked
  ones in a forced transfer and move with a wallet recovery. Transfer code 14 for frozen shares. ERC-1404
  `detectTransferRestriction` and `messageForTransferRestriction`. `AssetCompliance.canTransfer`.
- **Automatic payouts**: `AssetToken.payIncome(accounts)` for `PAYING_AGENT_ROLE` pays what each holder
  would claim, with the same tax deduction (`IncomePaid` per batch, `IncomeClaimed` per account). The API's
  payout keeper (`PAYOUT_INTERVAL_SECONDS`, default 300) pays every asset that granted its wallet the role,
  in batches of 100, and records `INCOME_PAID` in the audit trail; `GET /payouts` and `POST /payouts/run`.
  The admin turns payouts on or off per asset; treasury sees what is waiting and can pay now; investors see
  a note on the asset and "Paid automatically" on their income.
- **Proof of reserves**: `ReserveOracle` with `ATTESTOR_ROLE` for an independent trustee (`attest` with a
  report hash, in date order), a policy per asset (maximum age, minimum coverage), `coverage`, and
  `mintStatus`, which the desk checks before minting (`ReserveCheckFailed(id, code)`). New staff role
  TRUSTEE (anvil account 12, `TRUSTEE_ADDRESS`) with an attestation card; the asset page shows reserves, what
  holders are owed at NAV, coverage and the history (`GET /market/assets/:token/reserves`).
- **Price feed and valuation policy**: every NAV update is a round (`navRound`, `valuationRound`); the
  factory deploys a `NavFeed` per asset implementing Chainlink `AggregatorV3Interface`. The admin's valuation
  policy (`setValuationPolicy`) sets how long a NAV stays current (the desk refuses stale NAVs,
  `StaleValuation`) and the largest move per update (`NavChangeTooLarge`).
- **Secondary market**: `SecondaryMarket` order book between verified investors. Sell orders keep the shares
  in the wallet, buy orders escrow taka; partial fills, expiry up to 180 days, cancel and refund; settlement
  through `transferFrom`, so every transfer rule applies; market fee to the treasury (`MARKET_FEE_BPS`,
  default 0.25%). `SUPERVISOR_ROLE` (compliance officer) halts an asset's market, sets a price band around
  NAV and cancels orders. Investors get a Trade tab; the asset page shows the last price against NAV, the
  book and recent trades; Portfolio lists open orders and trades; the officer has a supervision card.
- **Redemption policy** per asset (`IssuanceDesk.setRedemptionPolicy`): closed (`RedemptionsClosed`), exit
  fee up to 10% kept by the treasury (`RedemptionFeeCharged`), notice period up to 365 days
  (`NoticePeriodRunning`). The Redeem tab shows the payout after the fee and the notice period.
- **Reports and statements**: secondary market trades CSV with the NAV in force and the premium or discount
  (`GET /reports/trades`); the requests CSV has the exit fee; the withholding register says whether each
  payment was an automatic payout or the investor's claim. Statements gain market purchase, market sale and
  maturity repayment lines with the cash.
- **Indexer**: `income_payout`, `reserve_attestation`, `market_order` and `trade` tables; bond terms,
  policies, reserves and market figures on `asset`; frozen shares on `holding`; `automatic` and `paid_by` on
  `income_claim`; `fee` on `desk_request`.
- **Web**: activity lines and badges for every new event in English and Bangla; readable messages for the
  new contract errors; a Bond asset class style.
- **Seed**: a fourth asset, the Teesta Solar Irrigation Green Bond (9.5% quarterly, three years, coupons
  paid automatically); the SME note gets bond terms; valuation, redemption, reserve and market policies;
  quarterly trustee attestations; two secondary trades and open orders; a partial freeze under a bank lien;
  an exit fee on a fund redemption. New checks: automatic payments in the withholding register, two trades,
  reserve coverage of every asset, the open order and the frozen shares.

### Changed

- `AssetToken.setFrozen` is now `setAddressFrozen` (ERC-3643 name); `freeBalanceOf` excludes frozen shares.
- `AssetFactory.AssetParams` has a `terms` field (zero for assets without a maturity).
- The on-chain actions the audit trail accepts (`POST /audit/onchain`) now live in `@rwa/contracts` as
  `ONCHAIN_AUDIT_ACTIONS`; the web app and the seed type their audit notes with `OnchainAuditAction`, so an
  action the API would refuse no longer compiles. Sixteen actions added for policies, attestations, partial
  freezes, automatic payouts, the market and maturity.
- The local chain has 13 accounts (`--accounts 13`); the deployment record adds `reserveOracle`,
  `secondaryMarket`, `roles.payingAgent` and `roles.trustee`. The deploy script deploys the two new contracts
  after the existing ones, so the existing local addresses do not change.
- Invariant: locked and frozen shares never exceed the balance; the handler also pays income through the
  paying agent and freezes part of a balance.

### Fixed

- Invariant tests: the handler's redemption approval never ran, because `vm.prank` was used up by a view
  call in the condition, so the approve branch reverted and only rejections were exercised. The handler now
  reads first and pranks last; all 7 invariants pass with redemptions approved and no reverted calls.
- Audit trail: a summary written while the signer had Bangla selected was stored with Bengali digits, lakh or
  crore and Bangla month names. The web app now writes every audit summary in English (`toAuditText`).
- Operations console: the reserve trustee's Overview and Assets pages asked for the dashboard and the cap
  table, which the API refused (403). The trustee may now read the dashboard (counts only); the cap table is
  shown only to the roles the API serves it to.
- Matured instruments: a wallet with nothing to collect saw a disabled "Collect ৳0.00" button; it now sees
  why. The terms card is headed "Fixed-income terms", since private credit notes carry the same terms.

### Upgrade notes

- Contracts changed: restart the chain and redeploy (`pnpm chain`, `pnpm deploy:local`), then restart the
  indexer so Ponder rebuilds its tables. The API runs one migration on start (`BondAssetClass`), which
  lets asset profiles carry class 3.
- Start the API with `PAYOUT_INTERVAL_SECONDS=0` before `pnpm seed`, so that only the seed triggers payout
  runs.

## [1.2.0] - 2026-12-07

Bangladesh edition: the platform runs in taka, in Bangla or English, on Dhaka time and the July to June
income year, with Bangladeshi KYC and income tax deducted at source on every income payment.

### Added

- **Tax deducted at source** (contracts): the identity registry keeps a withholding-tax category per wallet
  (`setTaxCategory`, `taxCategoryOf`, event `TaxCategorySet`). Each asset token keeps a rate per category
  (`withholdingRates`, `setWithholdingRates`, `withholdingRateOf`) and a tax collection account
  (`taxCollector`, `setTaxCollector`). `claimIncome` pays the net amount to the investor and the tax to the
  collector in the same transaction; `previewClaim` returns gross, tax and net, and `IncomeClaimed` carries
  the tax. The factory gives new assets default rates and a collector (`setTaxDefaults`). New invariant: tax
  withheld always reaches the collector.
- **Tax categories**: 1 resident individual with proof of submission of return (PSR), 2 without, 3 and 4
  resident entity with and without PSR, 5 non-resident individual, 6 non-resident entity, 7 exempt, and
  0 not assessed. The compliance officer sets the category on KYC approval (suggested from residency,
  investor type, e-TIN and PSR) and can change it later with a reason
  (`POST /compliance/investors/:wallet/tax-category`). Rate presets for dividends and for interest or
  profit follow the FY 2026-27 charts; confirm them with a tax adviser.
- **Tax deduction certificate** (`/tax-certificate`, `GET /statements/tax-certificate?fy=2026-27`): every
  income payment in an income year with gross, rate, tax and net; the payer's name and e-TIN
  (`OPERATOR_NAME`, `OPERATOR_TIN`) and the investor's e-TIN, category and residency. Printable. Investors
  see their own; the admin, compliance officer and treasury can open any investor's.
- **Withholding tax register** (Reports, `GET /reports/withholding`): every income payment with gross, tax,
  rate, net and the investor's category at the time; names and e-TINs for compliance staff.
- **Bangladeshi KYC**: residency (resident, non-resident Bangladeshi, foreign national); NID (10, 13 or 17
  digits) or passport; father's and mother's names; a Bangladesh mobile number (013 to 019), or an
  international one for non-residents; occupation; present and permanent address with division and
  district; e-TIN (12 digits) and PSR; BO account at CDBL (16 digits); up to two nominees whose shares add up
  to 100%; PEP or influential-person declaration. Bengali digits are accepted in every number field.
  Screening adds checks for the mobile number and the e-TIN (also against other wallets), and sends
  declared PEPs and government e-mail domains to review.
- **Bangla interface**: every investor page in Bangla or English (switch in the header, kept in the
  browser), with Bengali digits, including activity badges, the wallet button and asset names in Portfolio,
  Statements and the tax certificate. Asset profiles take a Bangla name, location, description and
  highlights. Switching language keeps what an investor has typed into the KYC form (in memory only, never
  in browser storage). The operations console stays in English.
- **Shariah structure** on asset profiles (Ijarah, Musharakah, Mudarabah, Murabahah, Istisna, Wakalah)
  with the certifying board and certificate reference, and a Shariah filter on the marketplace.
- **Property record** for real estate: division, district, upazila, mouza, khatian, dag, land area in
  decimals (shown with katha and square feet), floor area, plan approval (RAJUK, CDA and others), mutation
  and the last year of land development tax paid.
- Asset page cards for the withholding rates (with the investor's own rate), the Shariah structure and the
  property record. The income tab shows gross, tax and net before claiming; Portfolio, Statements and the
  investor register show tax deducted.
- Admin card for withholding rates: presets, a rate per category, the tax collector and the factory
  defaults.

### Changed

- Amounts are in taka (৳) with lakh and crore grouping (৳12,34,567.00; ৳42.62 lakh); chart axes use
  crore, lakh and thousand.
- On local chains and testnets the settlement token is a 6-decimal Taka Settlement Token (BDTT):
  `MockUSDC` is now `MockStablecoin`, named by `SETTLEMENT_NAME` and `SETTLEMENT_SYMBOL`. `@rwa/contracts`
  exports `mockStablecoinAbi` instead of `mockUSDCAbi`.
- Days, months and periods follow Dhaka time (UTC+06:00); CSV times are ISO 8601 with +06:00. Statement
  periods start with this and last fiscal year (1 July to 30 June).
- `pnpm deploy:local` sets the factory's tax defaults: no withholding, tax to the treasury or to
  `TAX_COLLECTOR_ADDRESS`.
- `pnpm seed` replays a Bangladeshi scenario: a Gulshan office tower (Ijarah, monthly rent), a Chattogram
  SME working-capital note (professional investors, quarterly profit) and a green infrastructure fund
  (Musharakah); resident, non-resident and institutional investors; a tax category change mid-year. It then
  checks two tax certificates and the withholding register against the rates.
- Database migration `1765100000000-BangladeshProfile` adds the KYC and asset profile columns. The indexer
  records the tax and category on every claim, so it re-indexes from the start after the upgrade.

### Fixed

- The admin cap table rounds ownership to two decimals instead of cutting it off (0.52%, not 0.51%), so the
  rows add up to 100%.

## [1.1.0] - 2026-11-15

Back-office release: what an operator needs to run the platform day to day, beyond issuing and trading.

### Added

- **Investor register** (Operations → Investors): every wallet in the identity registry with name, contact,
  country, category, holdings at NAV, income claimed and KYC standing (active, renewal due, lapsed, revoked).
  Search, filters and CSV export.
- **KYC renewal**: the compliance officer extends an approved investor's KYC after a periodic review
  (`POST /compliance/investors/:wallet/renew`), with a review note kept in the audit trail. Investors are
  flagged for renewal `KYC_RENEWAL_NOTICE_DAYS` (default 30) before expiry.
- **Revocation from the register**: the existing revoke endpoint now has a screen.
- **Account statements** (`/statements`, `GET /statements`, `GET /statements/csv`): opening and closing
  positions at NAV, subscriptions, redemptions, transfers, cash invested and returned, income earned and
  received, for any period. Replayed from the on-chain share register; printable, with CSV exports.
  Investors see their own; the admin, compliance officer and treasury can open any investor's.
- **Reports** (Operations → Reports, `GET /reports/*`): CSV exports of the cap table, share register
  movements, income distributions, issuance-desk requests, investor register and audit trail, filtered by
  asset and period. Every export is written to the audit trail with its filters.
- **Operations overview**: monthly subscriptions, redemptions and income for the last 12 months; age of the
  oldest KYC application and desk request; KYC renewals due.
- **Audit trail** filters by action and date, paging past the latest 100 entries, and CSV export.
- **API reference** (OpenAPI) at `/docs` and `/docs/openapi.json`, on by default outside production
  (`API_DOCS`).
- **Readiness check** `GET /health/ready`: database, chain RPC and indexer tables; 503 when any is down.
- **White-label settings** for the web app: `NEXT_PUBLIC_BRAND_NAME`, `NEXT_PUBLIC_BRAND_TAGLINE`,
  `NEXT_PUBLIC_OPERATOR_NAME`, `NEXT_PUBLIC_SUPPORT_EMAIL` (also Docker build arguments).
- Footer with the operator, support contact and an investment risk warning on every page.
- [User guide](docs/USER_GUIDE.md) with the workflow for each role.

### Changed

- Operations tabs are shown by role: KYC reviews, Investors and Audit trail for the admin and compliance
  officer; Reports for the admin, compliance officer, asset manager and treasury.
- `pnpm deploy:local` follows `ANVIL_PORT`, like `pnpm chain`, so the stack can run beside another local node.
- `pnpm seed` approves one investor for 30 days so the register shows a renewal case, waits for the indexer
  to reach the chain head, then reads back the register, a statement and a cap-table export.
- Docker images `sadrulemail/rwa-api`, `rwa-indexer` and `rwa-web` are published as `1.1.0` (and `latest`);
  `docker-compose.images.yml` runs them.

### Fixed

- An investor whose KYC had expired saw "Your KYC has expired" with no way to renew. The verification page
  now shows the form again, with the reason.

## [1.0.0] - 2026-11-05

First release: contracts (asset token, compliance module, identity registry, deed registry, factory,
issuance desk), NestJS API with wallet sign-in, encrypted KYC and a hash-chained audit log, Ponder indexer,
and the Next.js investor portal and operations console. Docker images published on 2026-11-07.

[1.3.0]: https://github.com/sadrulemail/rwa-tokenization-platform/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/sadrulemail/rwa-tokenization-platform/compare/8503bb8...v1.2.0
[1.1.0]: https://github.com/sadrulemail/rwa-tokenization-platform/compare/f613adb...8503bb8
[1.0.0]: https://github.com/sadrulemail/rwa-tokenization-platform/tree/f613adb
