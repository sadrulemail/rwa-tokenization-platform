# Changelog

All notable changes to this project. Versions follow [Semantic Versioning](https://semver.org/); the
format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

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

[1.1.0]: https://github.com/sadrulemail/rwa-tokenization-platform/compare/f613adb...HEAD
[1.0.0]: https://github.com/sadrulemail/rwa-tokenization-platform/tree/f613adb
