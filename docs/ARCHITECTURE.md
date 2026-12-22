# Architecture

## Components

| Component | Runs | Owns |
|---|---|---|
| Smart contracts | EVM chain | ownership, eligibility, rules, NAV and its feed, bond terms, income, requests, reserves, secondary market |
| API (`apps/api`) | Node.js, port 4000 | sessions, KYC applications (encrypted), asset profiles, audit log, read models, payout keeper |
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

Roles come from the deployment record: the admin, officer, operator, valuer, treasury and trustee addresses
map to staff roles; any other wallet is an investor.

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
  participant RO as ReserveOracle
  participant O as Officer
  I->>D: requestSubscription(token, payment, minShares)
  D->>D: escrow stablecoin, status Pending
  O->>D: approve(id) (must differ from requester)
  D->>T: isMatured? isValuationCurrent? (NAV younger than the valuation policy allows)
  D->>T: shares = payment × 1e18 / NAV, require ≥ minShares
  D->>RO: mintStatus(token, shares, payment): fresh attestation, coverage after the mint
  D->>T: mint(investor, shares) → identity + compliance checks
  D->>D: forward stablecoin to treasury
```

Reject or cancel refunds the escrow. A mint that breaks a rule (country, tier, holder cap, supply cap) reverts
the approval, so the officer rejects it with a reason instead. A stale NAV (`StaleValuation`) or a failed
reserve check (`ReserveCheckFailed(id, code)`: 1 no attestation, 2 too old, 3 under-covered) also blocks
the approval until the valuer or the trustee acts; the request stays pending.

## Proof of reserves

```text
attest:    trustee records (reserves, asOf, reportHash); asOf must be later than the last one and not in the future
policy:    per asset (maxAge, minCoverageBps), set by the admin; maxAge 0 = no reserve check
owed:      totalSupply × NAV / 1e18
mint ok:   latest asOf + maxAge ≥ now  and  (reserves + cash paid in) × 10,000 ≥ (supply + new shares) × NAV × minCoverageBps
```

Cash paid in by the subscription counts toward the coverage, so a subscription at NAV never makes coverage
worse; an allocation (no cash) needs reserves that already cover it. The indexer keeps every attestation
with the liabilities and coverage at that block, and the asset page shows the history.

## NAV feed and valuation policy

Each NAV update is a round: `navRound()`, `valuationRound(round)` on the token. The factory deploys a
`NavFeed` per asset that exposes them as Chainlink `AggregatorV3Interface` (`latestRoundData`,
`getRoundData`, `decimals` = the settlement token's, `description` "SYMBOL NAV per share"). The admin's
valuation policy sets `maxValuationAge` (the desk waits for a new NAV when it is older) and
`maxNavChangeBps` (the valuer cannot move the NAV further in one update, `NavChangeTooLarge`).

## Secondary market

```mermaid
sequenceDiagram
  participant S as Seller
  participant M as SecondaryMarket
  participant B as Buyer
  participant T as AssetToken
  S->>T: approve(market, shares)
  S->>M: placeSellOrder(token, shares, price, expiresAt): verified maker, price within band, shares free
  B->>M: fill(id, shares) after approving taka
  M->>T: transferFrom(seller, buyer, shares) → every transfer rule applies
  M->>S: value − fee
  M->>M: fee to the fee collector (treasury)
```

A buy order escrows `shares × price` in taka; a seller fills it after approving the shares, and any unused
escrow is refunded when the order fills or is cancelled. Orders live up to 180 days. The supervisor (the
compliance officer) can halt an asset's market, set a price band around NAV (`PriceOutsideBand`) and cancel
any order. The last trade price and time are kept per asset.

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
  D->>Tr: transferFrom(treasury, investor, shares × NAV − exit fee)
```

The admin sets a redemption policy per asset: closed (`RedemptionsClosed`: bonds and closed-end funds exit
through the market or at maturity), an exit fee up to 10% that stays with the treasury
(`RedemptionFeeCharged`), and a notice period up to 365 days before the request can be approved
(`NoticePeriodRunning`). The investor's `minPayout` is checked against the payout after the fee.

## Maturity

A bond or note has `Terms {maturityDate, couponBps, couponMonths, parValue}` set at issue and validated by
the token. From the maturity date `isMatured()` is true: transfers return code 15, the desk takes no new
requests, and holders are repaid at face value. `redeemAtMaturity(token, holders)` (operator, in batches) or
`claimAtMaturity(token)` (the holder) locks the free shares, burns every locked share (a pending redemption
request is folded in) and pays `shares × parValue` from the treasury (`MaturityRedeemed`). Frozen wallets
and frozen shares wait until the transfer agent releases them.

## Income

```text
deposit:  incomePerShare += amount × 1e36 / totalSupply
accrue:   owed[a] += balance[a] × (incomePerShare − paid[a]) / 1e36 ; paid[a] = incomePerShare
          (runs for sender and receiver before every balance change)
claim:    gross = owed[a]; tax = gross × rate[taxCategory(a)] / 10,000
          pay gross − tax to a and tax to the tax collector, in one transaction
pay:      payIncome(accounts) by the paying agent: the same claim for each listed account; frozen wallets
          and accounts with nothing owed are skipped; IncomeClaimed per account, IncomePaid per batch
```

```text
keeper:   every PAYOUT_INTERVAL_SECONDS the API lists assets where its wallet has PAYING_AGENT_ROLE,
          reads claimableIncome for every indexed holder, and calls payIncome in batches of 100;
          one run at a time; POST /payouts/run (admin, treasury) runs it on request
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
cash             = desk request settled in the same transaction: payment for a subscription, payout for a redemption;
                   market trades (paid or received after the fee) and principal repaid at maturity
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

`asset`, `valuation`, `holding`, `share_transfer`, `distribution`, `income_claim`, `income_payout`,
`desk_request`, `investor`, `compliance_rules`, `reserve_attestation`, `market_order`, `trade`, `activity`.
Amount columns are `numeric(78,0)` and keep full precision. `income_claim` keeps the gross amount, the tax,
the claimant's tax category at the time and whether the paying agent paid it; `holding` and `asset` total
the tax withheld; `holding` keeps frozen shares; `investor` carries the current tax category. `asset` also
carries the bond terms, valuation, redemption, reserve and market settings, the latest reserves, the last
trade price and the traded volume.

## API surface

| Area | Routes | Roles |
|---|---|---|
| Sign-in | `GET /auth/nonce`, `POST /auth/verify`, `GET /auth/me` | public, then any |
| Onboarding | `GET /kyc/me`, `POST /kyc/applications` | investor |
| Compliance | `GET /compliance/applications[/:id]`, `POST …/approve`, `POST …/reject` | officer (admin reads) |
| Investor register | `GET /compliance/investors`, `POST /compliance/investors/:wallet/renew`, `POST …/revoke`, `POST …/tax-category` | officer (admin reads) |
| Statements | `GET /statements`, `GET /statements/csv`, `GET /statements/tax-certificate` | investor (own); admin, officer, treasury (any) |
| Reports | `GET /reports/cap-table`, `register`, `distributions`, `requests`, `trades` | admin, officer, asset manager, treasury |
| Payouts | `GET /payouts`, `POST /payouts/run` | status: admin, officer, asset manager, treasury; run: admin, treasury |
| Reports (tax) | `GET /reports/withholding` | admin, officer, treasury (names and e-TINs for admin and officer) |
| Reports (personal data) | `GET /reports/investors`, `GET /reports/audit` | admin, officer |
| Market | `GET /market/*` (assets, reserves, orders, trades, payouts), `GET /portfolio`, `GET /dashboard` | public reads; holders and dashboard for staff |
| Audit | `GET /audit`, `GET /audit/actions`, `GET /audit/verify`, `POST /audit/onchain` | admin, officer; any signed-in user records own transactions |
| Health | `GET /health`, `GET /health/ready` | public |

The full reference, with request and response schemas, is served at `/docs`.
