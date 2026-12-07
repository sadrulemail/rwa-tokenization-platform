# RWA Tokenization Platform

Tokenize real estate, private credit and investment-fund shares on an EVM chain, with KYC-gated ownership,
on-chain transfer rules, income distribution in a taka settlement token, maker-checker approvals and a
tamper-evident audit trail. The back office covers what an operator runs every day: the investor register
and KYC renewals, account statements, CSV reports for fund administration and auditors, and an operations
dashboard. It is set up for Bangladesh: taka with lakh and crore, Bangla and English, Dhaka time and the
July to June income year, Bangladeshi KYC, and income tax deducted at source on every income payment.

![Marketplace](docs/screenshots/marketplace.jpg)

| | |
|---|---|
| **Contracts** | Solidity 0.8.28, OpenZeppelin 5.4, Foundry: 7 contracts, 87 tests (unit, fuzz, invariant), 98.7% line coverage, Slither clean |
| **Standards** | ERC-20 shares with ERC-3643 style controls · ERC-721 asset deeds · EIP-1167 clones · EIP-4361 sign-in |
| **Backend** | NestJS + TypeORM + PostgreSQL: wallet sign-in, KYC review with encrypted PII, investor register, statements, tax deduction certificates, CSV reports, hash-chained audit log, OpenAPI reference |
| **Indexer** | Ponder: every platform event into PostgreSQL within a second |
| **Frontend** | Next.js 16, wagmi, viem, RainbowKit, Tailwind, Recharts: investor portal in Bangla and English, operations console, white-label branding |
| **Chains** | Anvil locally; one deploy script for Arbitrum Sepolia and Polygon Amoy (any EVM chain) |

Release notes are in [CHANGELOG.md](CHANGELOG.md); the [user guide](docs/USER_GUIDE.md) walks through each role.

## What it does

| Requirement | How it is built |
|---|---|
| ERC-20 / ERC-721 asset representation | One **ERC-721 deed** per asset (held by the custodian SPV), one **ERC-20 share token** per asset for fractional ownership |
| Issuance and ownership contracts | `AssetFactory` creates token + compliance module + deed in one transaction; `IssuanceDesk` runs primary issuance |
| Investor registration and role-based access | `IdentityRegistry` whitelist; OpenZeppelin `AccessControl` roles on every contract; staff roles mirrored in the API |
| KYC / whitelist and transfer restrictions | Off-chain KYC (NID or passport, e-TIN, BO account, nominees) with simulated screening → on-chain registry; token checks verification, freeze, locks and per-asset rules on every transfer |
| Dividend / rental income distribution | Pull-based income per share in a taka settlement token: constant gas per payment, correct across transfers |
| Tax deducted at source | Withholding-tax category per investor in the registry, a rate per category on each asset; every claim pays the tax to the tax collection account in the same transaction |
| Valuation and transaction history dashboard | NAV history charts, income history, share register, portfolio, cap table, live activity feed |
| Admin approval, redemption and audit trail | Maker-checker desk for subscriptions, redemptions and allocations; append-only hash-chained audit log + indexed chain events |
| Investor register and periodic KYC | Register of every verified, lapsed and revoked investor with holdings; renewal flagged before expiry; renew or revoke in the identity registry with a reason in the audit trail |
| Investor statements | Any period: opening and closing positions at NAV, subscriptions, redemptions, transfers, cash, income earned and received; printable, CSV |
| Reporting | CSV exports of cap table, share register, distributions, desk requests, withholding tax, investor register and audit trail; each export audited |
| Tax documents | Tax deduction certificate per income year for every investor; withholding register for the tax return |

## Bangladesh edition

Version 1.2 sets the platform up for the Bangladeshi market (`MARKET` in `packages/contracts/src/bangladesh.ts`).

| Area | What it does |
|---|---|
| Currency | Taka (৳) with South Asian grouping: ৳12,34,567.00, ৳42.62 lakh, ৳1.2 crore. Settlement in a 6-decimal taka token (BDTT on local chains and testnets). |
| Language | Investor pages in Bangla or English with Bengali digits; asset profiles carry a Bangla name, location, description and highlights. The operations console is in English. |
| Calendar | Dhaka time (UTC+06:00) for every day, month and period; the income year runs from 1 July to 30 June. |
| KYC | Residency (resident, non-resident Bangladeshi, foreign national), NID (10, 13 or 17 digits) or passport, parents' names, mobile number, division and district, e-TIN with proof of submission of return (PSR), BO account, up to two nominees, PEP declaration. Bengali digits are accepted. |
| Tax at source | Categories 1 to 7 (resident individual or entity with or without PSR, non-resident individual or entity, exempt). Each claim deducts tax at the category's rate; certificates per income year; a withholding register. |
| Islamic finance | Shariah structure (Ijarah, Musharakah, Mudarabah, Murabahah, Istisna, Wakalah), board and certificate on the asset; a Shariah filter on the marketplace. |
| Property | Land record (division, district, upazila, mouza, khatian, dag, area in decimals), plan approval (RAJUK, CDA and others), mutation and land development tax. |

The admin starts each asset's withholding table from a preset that follows the FY 2026-27 rate charts:
dividends 15% for resident individuals and 20% for resident entities, 25% and 20% for non-residents;
interest or profit 10% and 20% for residents, 10% for non-residents; residents without proof of return
pay 50% more. These are starting points. Confirm the rates with a tax adviser before going live.

## Screens

| Asset detail | Portfolio |
|---|---|
| ![Asset](docs/screenshots/asset-detail.jpg) | ![Portfolio](docs/screenshots/portfolio.jpg) |
| **Account statement** | **Investor register** |
| ![Statement](docs/screenshots/statement.jpg) | ![Investor register](docs/screenshots/investors.jpg) |
| **KYC review** | **Maker-checker approvals** |
| ![KYC](docs/screenshots/kyc-review.jpg) | ![Approvals](docs/screenshots/approvals.jpg) |
| **Operations overview** | **Reports** |
| ![Operations](docs/screenshots/operations.jpg) | ![Reports](docs/screenshots/reports.jpg) |
| **Audit trail** | |
| ![Audit trail](docs/screenshots/audit-trail.jpg) | |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    W[Next.js app<br/>wagmi · RainbowKit]
  end
  subgraph Chain[EVM chain]
    IR[IdentityRegistry]
    AF[AssetFactory]
    AR[AssetRegistry<br/>ERC-721 deeds]
    AT[AssetToken clones<br/>ERC-20 shares]
    AC[AssetCompliance clones]
    ID[IssuanceDesk]
    CASH[Taka settlement token]
  end
  subgraph Server
    API[NestJS API]
    IDX[Ponder indexer]
    DB[(PostgreSQL<br/>app + indexer schemas)]
  end
  W -- "SIWE sign-in, KYC, reads" --> API
  W -- "signed transactions" --> Chain
  API -- "registrar wallet: register / revoke / tax category" --> IR
  AF --> AT & AC & AR
  ID -- "mint / redeem / lock" --> AT
  AT -- "checkTransfer" --> AC
  AT -- "isVerified" --> IR
  Chain -- events --> IDX --> DB
  API --> DB
```

More detail, including the flows for KYC, subscription, redemption and income, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### Smart contracts

| Contract | Purpose |
|---|---|
| [`IdentityRegistry`](contracts/src/IdentityRegistry.sol) | Whitelist of verified wallets: country (ISO numeric), investor tier, KYC expiry, withholding-tax category. No personal data on-chain. |
| [`AssetToken`](contracts/src/AssetToken.sol) | ERC-20 shares of one asset. Checks verification, freezes, partial locks and compliance on every mint and transfer; forced transfer and lost-wallet recovery for the transfer agent; NAV; income distribution with tax deducted at source by category. |
| [`AssetCompliance`](contracts/src/AssetCompliance.sol) | Per-asset offering rules: minimum investor tier, blocked countries, maximum holders, per-investor cap, lock-up. Swappable without touching the token. |
| [`AssetRegistry`](contracts/src/AssetRegistry.sol) | ERC-721 deed per asset: class, jurisdiction, document hash, metadata URI, lifecycle status. Deeds move only by admin custody transfer. |
| [`AssetFactory`](contracts/src/AssetFactory.sol) | Clones token + compliance (EIP-1167), mints the deed, wires operator roles and gives the token the default withholding rates and tax collector. |
| [`IssuanceDesk`](contracts/src/IssuanceDesk.sol) | Primary market. Subscriptions escrow stablecoin and mint at the NAV in force at approval; redemptions lock shares, then burn and pay NAV from the treasury; allocations need a second person. |
| [`MockStablecoin`](contracts/src/MockStablecoin.sol) | Six-decimal taka settlement token (BDTT) for local chains and testnets. Real networks pass an existing token. |

### Roles

| Role | Contracts | Can |
|---|---|---|
| Platform admin | all (`DEFAULT_ADMIN_ROLE`) | manage roles, swap compliance modules, set treasury, withholding rates and the tax collector, move deed custody. Use a Safe multisig. |
| Compliance officer | desk `APPROVER`, token `AGENT`, compliance `COMPLIANCE` | approve or reject requests, freeze wallets, pause trading, forced transfers, wallet recovery, edit rules |
| Asset manager | factory `ASSET_MANAGER`, desk `OPERATOR`, registry `RECORDS` | tokenize assets, propose allocations, update documents and status |
| Valuer | token `VALUATOR` | publish NAV with the valuation report hash |
| Treasury | token `DISTRIBUTOR`, desk treasury, deed custodian | deposit income, fund redemptions, receive subscription money |
| KYC service (API) | registry `REGISTRAR` | write approved investors and their tax category to the registry |

The desk refuses approval by the wallet that made the request (`SelfApproval`), so every share movement it
controls involves two people.

### Transfer rules

`AssetToken.transferStatus(from, to, amount)` returns a reason code before anyone signs; the same check runs
inside the token and reverts with `TransferRejected(code)`.

| Code | Meaning | Code | Meaning |
|---|---|---|---|
| 1 | Asset paused | 8 | Lock-up still running |
| 2 / 3 | Sender / receiver frozen | 9 | Receiver tier below minimum |
| 4 / 5 | Sender / receiver not verified | 10 | Receiver country restricted |
| 6 | Amount above balance | 11 | Holder limit reached |
| 7 | Shares locked for redemption | 12 / 13 | Per-investor cap / supply cap |

### Income distribution

Each `depositIncome` adds `amount × 1e36 / totalSupply` to `incomePerShare`. Before any balance changes, the
token books what both accounts earned at their old balances. Holders claim whenever they like (pull model),
so a payment costs the same gas for 4 holders or 40,000, shares bought after a payment earn nothing from it,
and locked shares keep earning until they are redeemed. Fuzz and invariant tests check that claims never
exceed deposits and that the token always holds enough stablecoin for every claim.

On each claim the token reads the claimant's tax category from the identity registry, deducts
`gross × rate / 10,000` and sends it to the tax collection account in the same transaction; the investor
receives the net. `previewClaim(account)` returns gross, tax and net before anyone signs, and the
`IncomeClaimed` event carries both amounts, so certificates and the withholding register come straight from
indexed events. An invariant test checks that every taka withheld reaches the collector.

### Audit trail

* **Platform decisions** (sign-ins, KYC submissions and decisions, asset profiles, and every on-chain action a
  user signs in the app) go into `app.audit_log`. Each row stores `sha256(previous hash ‖ canonical JSON)`;
  a PostgreSQL trigger blocks `UPDATE`, `DELETE` and `TRUNCATE`; `GET /audit/verify` recomputes the chain.
  Entries for on-chain actions are accepted only after the API checks the receipt: successful, sent by the
  signed-in wallet, addressed to a platform contract.
* **On-chain events** from every contract are indexed in order into the `activity` table.

### Back office

| Screen | For | What it does |
|---|---|---|
| Operations overview | All staff | Work queues with the age of the oldest item, KYC renewals due, 12 months of subscriptions, redemptions and income, audit-chain status |
| Investors | Admin, compliance officer | Investor register with KYC standing (active, renewal due, lapsed, revoked), holdings at NAV, income and tax deducted; renew KYC, change the tax category, revoke a wallet, open a statement or tax certificate |
| Reports | Admin, officer, asset manager, treasury | CSV exports filtered by asset and period, including the withholding tax register (admin, officer, treasury); every export is recorded in the audit trail |
| Statements | Investors (own), admin, officer, treasury | Account statement for any period, printable and as CSV |
| Tax certificate | Investors (own), admin, officer, treasury | Tax deduction certificate for an income year: every payment with gross, rate, tax and net; printable |
| Audit trail | Admin, compliance officer | Filter by action and date, page back through history, export with hashes |

Statements are replayed from the on-chain share register, so they hold for any past date: income earned is
each distribution at the balance held when it was paid, rounded down exactly as the token does.

### API reference

The API serves an OpenAPI reference at http://localhost:4000/docs (JSON at `/docs/openapi.json`). It is on by
default outside production; set `API_DOCS=true` to publish it in production. `GET /health` is the liveness
check and `GET /health/ready` checks the database, chain RPC and indexer tables (503 when any is down).

## Run it locally

Prerequisites: Node.js 22.12+, pnpm 10, Docker, [Foundry](https://book.getfoundry.sh/getting-started/installation).

```bash
git clone --recurse-submodules https://github.com/sadrulemail/rwa-tokenization-platform.git
cd rwa-tokenization-platform
pnpm install
pnpm db:up                 # PostgreSQL on localhost:5433
pnpm chain                 # Anvil on :8545, clock starts 400 days back (keep running)
pnpm deploy:local          # second terminal: deploy contracts + export ABIs
pnpm dev                   # API :4000, indexer :42069, web :3000
pnpm seed                  # third terminal: replay about 11 months of activity
```

Open http://localhost:3000 and choose a wallet under **Local node** in the connect dialog. These are Anvil's
development accounts, so every role can be used without a browser extension:

| Wallet | Role | State after `pnpm seed` |
|---|---|---|
| Platform admin | Admin | all admin roles |
| Compliance officer | Approver, transfer agent | 2 desk requests waiting |
| Asset manager | Asset manager | 3 assets listed |
| Valuer | Valuer | monthly / quarterly NAV history |
| Treasury | Treasury | funds income and redemptions; receives the tax withheld |
| Farhana Rahman | Investor, resident (Dhaka), professional, tax category 1 | holds all three assets |
| Tanvir Hossain | Investor, resident (Chattogram), retail | refused the professional-only note; tax category moved from 2 to 1 after his proof of return |
| Lalbagh Staff Provident Fund | Investor, resident entity, institutional | largest holder |
| Nusrat Jahan | Investor, non-resident Bangladeshi (UAE), retail | frozen and released on GLOT; KYC due for renewal |
| Sadia Islam | Applicant | KYC rejected |
| Rahim Chowdhury | Applicant, declared PEP | KYC waiting for review |

No configuration is needed locally: every service has defaults for this setup. See each app's `.env.example`
to override them. If port 8545 is taken, run the chain elsewhere with `ANVIL_PORT=8546 pnpm chain` and
`ANVIL_PORT=8546 pnpm deploy:local`, then point the apps at it with `RPC_URL` and `NEXT_PUBLIC_RPC_URL`.

### Branding

The web app is white-label. Set these at build time (or as Docker build arguments):

| Variable | Shown in |
|---|---|
| `NEXT_PUBLIC_BRAND_NAME` | header, page titles, statements |
| `NEXT_PUBLIC_BRAND_TAGLINE` | header |
| `NEXT_PUBLIC_OPERATOR_NAME` | footer and statements ("Operated by …") |
| `NEXT_PUBLIC_SUPPORT_EMAIL` | footer |

Tax deduction certificates name the payer from the API's `OPERATOR_NAME` and `OPERATOR_TIN` (e-TIN).

### Run with Docker

The three apps are published on Docker Hub (linux/amd64):
[`sadrulemail/rwa-api`](https://hub.docker.com/r/sadrulemail/rwa-api),
[`sadrulemail/rwa-indexer`](https://hub.docker.com/r/sadrulemail/rwa-indexer) and
[`sadrulemail/rwa-web`](https://hub.docker.com/r/sadrulemail/rwa-web). They run against the local chain
instead of `pnpm dev`:

```bash
pnpm chain                                          # Anvil on :8545 (keep running)
pnpm deploy:local                                   # second terminal
docker compose -f docker-compose.images.yml up -d   # API :4000, indexer :42069, web :3000, own PostgreSQL
pnpm seed                                           # optional
```

The images are built from the root `Dockerfile`, one target per app:

```bash
docker build --target api     -t sadrulemail/rwa-api .
docker build --target indexer -t sadrulemail/rwa-indexer .
docker build --target web     -t sadrulemail/rwa-web .
```

Contract addresses and the web app's `NEXT_PUBLIC_*` values are compiled in, so the published images
target Anvil and a browser on the same machine. For another chain, deploy first, then rebuild with
`--build-arg NEXT_PUBLIC_API_URL=… --build-arg NEXT_PUBLIC_CHAIN_ID=… --build-arg NEXT_PUBLIC_RPC_URL=…`
for the web image. The API image runs with `NODE_ENV=production`, which requires every secret in
`apps/api/.env.example`; the compose file switches it to the local defaults.

## Tests and checks

```bash
pnpm contracts:test                        # 87 Foundry tests: unit, fuzz (1,000 runs), 7 invariants
cd contracts && forge coverage --report summary --no-match-coverage "(test|script)/"
cd contracts && python -m slither .        # 0 findings (config: contracts/slither.config.json)
pnpm --filter @rwa/api test                # audit chain, PII encryption, screening, KYC rules, statements, tax certificates, CSV
pnpm --filter @rwa/web test                # taka formatting, Dhaka dates, pricing, Bangla text complete
pnpm typecheck && pnpm lint && pnpm build
```

`pnpm seed` doubles as an end-to-end run: it signs in investors and staff with SIWE, submits and reviews
Bangladeshi KYC through the API, sets tax defaults and lists three taka assets, subscribes, distributes
income, claims with tax deducted, transfers, freezes, redeems, changes a tax category mid-year, then reads back
the investor register, a statement, two tax certificates (checking the rates), the withholding register and a
cap-table export, and finally verifies the audit chain.

Invariants checked over random call sequences: balances add up to supply; holder count matches non-zero
balances; locked shares never exceed the balance; income held equals deposited minus claimed and covers
everything owed; tax withheld reaches the collector; only verified wallets hold shares; supply stays within
the cap.

## Deploy to a testnet

1. Copy `.env.example` to `.env`, set `DEPLOYER_PRIVATE_KEY` (a fresh testnet key with faucet gas) and the role
   addresses. Use a Safe for `ADMIN_ADDRESS`.
2. `pnpm deploy:arbitrum-sepolia` or `pnpm deploy:polygon-amoy`. This writes `contracts/deployments/<chainId>.json`
   and regenerates `packages/contracts`. It verifies the contracts when `ETHERSCAN_API_KEY` is set.
3. Run the API with `CHAIN_ID`, `RPC_URL`, `REGISTRAR_PRIVATE_KEY`, `JWT_SECRET` and `PII_ENCRYPTION_KEY`;
   the indexer with `CHAIN_ID`, `RPC_URL` and `DATABASE_URL`; the web app with `NEXT_PUBLIC_CHAIN_ID`,
   `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID`.

## Project structure

```
contracts/            Foundry project: src/, test/ (unit, invariant), script/Deploy.s.sol, deployments/
packages/contracts/   ABIs, deployment addresses and shared constants for every app (Bangladesh rules in
                      src/bangladesh.ts: digits, NID, e-TIN, divisions, fiscal year, tax categories)
apps/api/             NestJS API: auth (SIWE), kyc and investor register, statements, reports, audit,
                      market read models, asset profiles
apps/indexer/         Ponder config, schema and event handlers
apps/web/             Next.js app: marketplace, asset pages, portfolio, statements, tax certificate, verification,
                      operations console; English and Bangla text in src/lib/messages.ts
scripts/              local chain, deploy, ABI export and the seed scenario
docs/                 architecture, security notes, user guide, screenshots
```

## Security notes

This code has not had an external audit; get one before any mainnet deployment. KYC screening is
simulated: plug a real provider in behind `ScreeningService`. Read [docs/SECURITY.md](docs/SECURITY.md)
for the controls in place and the known limitations.

## License

[MIT](LICENSE) © 2026 Sadrul Alom
