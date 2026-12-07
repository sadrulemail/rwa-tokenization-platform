# Changelog

All notable changes to this project. Versions follow [Semantic Versioning](https://semver.org/); the
format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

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

[1.2.0]: https://github.com/sadrulemail/rwa-tokenization-platform/compare/8503bb8...v1.2.0
[1.1.0]: https://github.com/sadrulemail/rwa-tokenization-platform/compare/f613adb...8503bb8
[1.0.0]: https://github.com/sadrulemail/rwa-tokenization-platform/tree/f613adb
