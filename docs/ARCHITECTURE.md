# Architecture

## Components

| Component | Runs | Owns |
|---|---|---|
| Smart contracts | EVM chain | ownership, eligibility, rules, NAV, income, requests |
| API (`apps/api`) | Node.js, port 4000 | sessions, KYC applications (encrypted), asset profiles, audit log, read models |
| Indexer (`apps/indexer`) | Node.js (Ponder), port 42069 | event tables in the `indexer` schema |
| Web (`apps/web`) | Next.js, port 3000 | investor portal and operations console |
| PostgreSQL | Docker, port 5433 | `app` schema (API), `indexer` schema (Ponder) |

The chain is the source of truth for anything that moves value. The API holds what must not be public
(personal data) and records who decided what. The indexer turns events into tables the dashboards can query.

## Sign-in

```mermaid
sequenceDiagram
  participant W as Web app
  participant Wallet
  participant API
  W->>API: GET /auth/nonce
  API-->>W: nonce (single use, 10 min)
  W->>Wallet: sign EIP-4361 message (domain, chain, nonce)
  Wallet-->>W: signature
  W->>API: POST /auth/verify {message, signature}
  API->>API: check domain, chain and nonce, then verify signature (EOA or ERC-1271)
  API-->>W: JWT {sub: wallet, role}
```

Roles come from the deployment record: the admin, officer, operator, valuer and treasury addresses map to
staff roles; any other wallet is an investor.

## Investor onboarding (KYC)

```mermaid
sequenceDiagram
  participant I as Investor
  participant API
  participant O as Compliance officer
  participant R as IdentityRegistry
  I->>API: POST /kyc/applications (identity, NID or passport, contact, e-TIN, BO, nominees, tier)
  API->>API: encrypt PII (AES-256-GCM), keyed fingerprints of the document and e-TIN
  API->>API: screening: sanctions, jurisdiction, PEP, age, document, duplicates, mobile, e-TIN
  API->>API: audit KYC_SUBMITTED
  O->>API: POST /compliance/applications/:id/approve {tier, validityDays, taxCategory?}
  API->>R: registerInvestor(wallet, country, tier, expiry) from the registrar wallet
  API->>R: setTaxCategory(wallet, category) when it differs
  API->>API: audit KYC_APPROVED with tx hash and tax category
```

A REJECT recommendation can only be approved with a written override reason, which is kept in the audit
log. Revocation removes the wallet from the registry; the token then refuses transfers to and from it.

Profile rules that span fields are checked on top of the DTO validation (`KycService.checkProfile`): a
resident gives Bangladesh as the country and a Bangladesh mobile number, division and district; a foreign
national gives a passport; NIDs have 10, 13 or 17 digits; Bangladeshi individuals give their parents' names;
nominee shares add up to 100%; a PSR needs an e-TIN. Bengali digits are converted before validation.

## Subscription (forward pricing)

```mermaid
sequenceDiagram
  participant I as Investor
  participant D as IssuanceDesk
  participant T as AssetToken
  participant O as Officer
  I->>D: requestSubscription(token, payment, minShares)
  D->>D: escrow stablecoin, status Pending
  O->>D: approve(id) (must differ from requester)
  D->>T: shares = payment × 1e18 / NAV, require ≥ minShares
  D->>T: mint(investor, shares) → identity + compliance checks
  D->>D: forward stablecoin to treasury
```

Reject or cancel refunds the escrow. A mint that breaks a rule (country, tier, holder cap, supply cap) reverts
the approval, so the officer rejects it with a reason instead.

## Redemption

```mermaid
sequenceDiagram
  participant I as Investor
  participant D as IssuanceDesk
  participant T as AssetToken
  participant Tr as Treasury
  I->>D: requestRedemption(token, shares, minPayout)
  D->>T: lockShares(investor, shares) (still earning income)
  Note over D: officer approves
  D->>T: redeem(investor, shares) → unlock + burn
  D->>Tr: transferFrom(treasury, investor, shares × NAV)
```

## Income

```text
deposit:  incomePerShare += amount × 1e36 / totalSupply
accrue:   owed[a] += balance[a] × (incomePerShare − paid[a]) / 1e36 ; paid[a] = incomePerShare
          (runs for sender and receiver before every balance change)
claim:    gross = owed[a]; tax = gross × rate[taxCategory(a)] / 10,000
          pay gross − tax to a and tax to the tax collector, in one transaction
```

The tax category lives in the identity registry (`taxCategoryOf`), so one change by the compliance officer
applies to every asset. Each asset token keeps eight rates in basis points (categories 0 to 7) and a tax
collector, set by the admin; the factory hands new assets its defaults. The rate in force at the claim
applies, which is how a withholding agent deducts tax when it pays.

## KYC renewal

```mermaid
sequenceDiagram
  participant O as Compliance officer
  participant API
  participant R as IdentityRegistry
  participant X as Indexer
  API->>X: read registry wallets and holdings, flag KYC near expiry
  O->>API: POST /compliance/investors/:wallet/renew {validityDays, note}
  API->>R: updateInvestor(wallet, country, tier, new expiry) from the registrar wallet
  API->>API: audit KYC_RENEWED with the note, previous expiry and tx hash
  R-->>X: InvestorUpdated, so the register shows the new expiry
```

Expiry is measured against the later of the wall clock and the chain clock, so a back-dated local chain and a
live network behave the same. A lapsed investor keeps their shares and unclaimed income, but the token refuses
transfers to and from the wallet until KYC is renewed.

## Statements and reports

An account statement is computed on request from indexed records; nothing is stored.

```text
opening shares   = Σ transfers in − out before `from`
movements        = mints (subscription | allocation), burns (redemption), transfers in/out, within the period
cash             = desk request settled in the same transaction: payment for a subscription, payout for a redemption
income earned    = Σ distributions in the period: balance before the deposit × ⌊amount × 1e36 / supply⌋ / 1e36
income received  = Σ claims in the period (gross), with the tax withheld and the net beside it
values           = shares × NAV in force at the start and end of the period (latest valuation at or before)
```

Ordering uses block number and log index, so a balance "before a distribution" is exact even within a day.
The arithmetic is a pure function (`apps/api/src/statements/statement.ts`) covered by unit tests. Periods
are calendar days in Dhaka time (UTC+06:00): a statement "to 30 June" includes the evening of 30 June.

A tax deduction certificate (`apps/api/src/statements/tax-certificate.ts`) groups the investor's claims in
an income year (1 July to 30 June) by asset, with gross, tax, net and the rate (tax ÷ gross, rounded to a
basis point); the payer is `OPERATOR_NAME` with `OPERATOR_TIN`, the investor's e-TIN and residency come
from the latest approved KYC file.

Reports are CSV files streamed from the same read models. Amounts are written as decimals, times as ISO 8601
in Dhaka time (+06:00), text that a spreadsheet would run as a formula is neutralised, and a UTF-8
byte-order mark keeps Bangla and accented names intact in Excel. Each export appends a `REPORT_EXPORTED` entry to the audit log with the
report name, filters and row count.

## Clones instead of upgradeable proxies

Each asset gets an EIP-1167 clone of a fixed implementation. Clones are cheap to deploy and cannot be
upgraded, so nobody can change a live token's logic. What does need to change, such as offering rules or
the KYC source, sits behind addresses the admin can repoint (`setCompliance`, `setIdentityRegistry`).

## Data model

### `app` schema (API)

| Table | Notes |
|---|---|
| `app_user` | wallet, role, last sign-in |
| `auth_nonce` | single-use SIWE nonces |
| `kyc_application` | `*_enc` columns are AES-256-GCM (name, contact, document, parents, e-TIN, BO account, nominees); residency, division, district, PSR, PEP, tax category; screening result as JSON; decision, tx hash, expiry |
| `audit_log` | `prev_hash`, `hash`; trigger blocks UPDATE/DELETE/TRUNCATE; unique (tx_hash, action) |
| `asset_profile` | description, highlights, documents, Bangla text, Shariah details, property record; served as the deed's `tokenURI` JSON |

### `indexer` schema (Ponder)

`asset`, `valuation`, `holding`, `share_transfer`, `distribution`, `income_claim`, `desk_request`,
`investor`, `compliance_rules`, `activity`. Amount columns are `numeric(78,0)` and keep full precision.
`income_claim` keeps the gross amount, the tax and the claimant's tax category at the time; `holding` and
`asset` total the tax withheld; `investor` carries the current tax category.

## API surface

| Area | Routes | Roles |
|---|---|---|
| Sign-in | `GET /auth/nonce`, `POST /auth/verify`, `GET /auth/me` | public, then any |
| Onboarding | `GET /kyc/me`, `POST /kyc/applications` | investor |
| Compliance | `GET /compliance/applications[/:id]`, `POST …/approve`, `POST …/reject` | officer (admin reads) |
| Investor register | `GET /compliance/investors`, `POST /compliance/investors/:wallet/renew`, `POST …/revoke`, `POST …/tax-category` | officer (admin reads) |
| Statements | `GET /statements`, `GET /statements/csv`, `GET /statements/tax-certificate` | investor (own); admin, officer, treasury (any) |
| Reports | `GET /reports/cap-table`, `register`, `distributions`, `requests` | admin, officer, asset manager, treasury |
| Reports (tax) | `GET /reports/withholding` | admin, officer, treasury (names and e-TINs for admin and officer) |
| Reports (personal data) | `GET /reports/investors`, `GET /reports/audit` | admin, officer |
| Market | `GET /market/*`, `GET /portfolio`, `GET /dashboard` | public reads; holders and dashboard for staff |
| Audit | `GET /audit`, `GET /audit/actions`, `GET /audit/verify`, `POST /audit/onchain` | admin, officer; any signed-in user records own transactions |
| Health | `GET /health`, `GET /health/ready` | public |

The full reference, with request and response schemas, is served at `/docs`.
