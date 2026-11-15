# User guide

How each role uses the platform. Every action that moves value is signed by the user's own wallet and
checked against their on-chain role; every decision lands in the audit trail.

| Role | Main screens |
|---|---|
| [Investor](#investor) | Marketplace, asset pages, Portfolio, Statements, Verification |
| [Compliance officer](#compliance-officer) | KYC reviews, Investors, Approvals, Assets (transfer agent and rules), Reports, Audit trail |
| [Asset manager](#asset-manager) | Assets (tokenize, allocate, lifecycle), Reports |
| [Valuer](#valuer) | Assets (publish NAV) |
| [Treasury](#treasury) | Assets (distribute income), Reports, Statements |
| [Platform admin](#platform-admin) | Everything the officer sees, read-only on decisions that need the officer |

Sign in by connecting a wallet and signing the sign-in message. Signing is free and sends no transaction.
On a local chain, the connect dialog lists a wallet for every role under **Local node**.

## Investor

### Get verified

1. Open **Verification** and fill in your details: legal name, e-mail, date of birth, residential address,
   identity document, investor category and main source of funds.
2. Automated screening runs at once (sanctions, jurisdiction, PEP, age, document format, duplicates). A
   compliance officer then reviews the application.
3. On approval your wallet is added to the identity registry with your country, category and KYC expiry.
   Your personal details stay encrypted in the platform database and never go on-chain.

Some assets are limited to professional or institutional investors, or closed to some countries. The asset
page shows its rules, and the subscribe form warns you before you send a request that would be refused.

**Renewal.** KYC is valid for a fixed period. From 30 days before expiry, Portfolio and Verification show a
renewal notice and the compliance team reviews your file. If it lapses, your holdings and unclaimed income
stay safe, but shares cannot move to or from your wallet; resubmit your details on **Verification**.

### Invest, redeem, transfer, claim

On an asset page, the panel on the right has four tabs:

| Tab | What happens |
|---|---|
| Subscribe | You approve the stablecoin and send a request. The money is held in escrow until a compliance officer decides. Shares are priced at the NAV in force at approval, within a 1% limit you set by sending the request. |
| Redeem | Your shares are locked (they keep earning income) until the request is decided. On approval they are burned and the NAV value is paid from the treasury. |
| Transfer | Sends shares to another verified investor. The form checks the asset's rules before you sign. |
| Income | Claims the rent, coupons or dividends your shares have earned. |

You can cancel a pending request on **Portfolio**.

### Statements

**Statements** produces an account statement for any period (year to date, last quarter, last calendar
year or custom dates, all in UTC):

* opening and closing positions per asset, valued at the NAV in force on each date;
* subscriptions, redemptions and transfers, with the cash paid or received;
* income earned (each distribution in the period at the shares you held when it was paid) and income
  received (what you claimed);
* every transaction with its on-chain reference.

Use **Print or save as PDF** for a paper copy, or download the positions and transactions as CSV for your
accountant.

## Compliance officer

### Review KYC applications

**Operations → KYC reviews** lists applications to review, with the screening result for each check.

* **Approve** writes the wallet, country, category and expiry to the identity registry. You can approve a
  different category from the one requested, and set the validity (30 to 1,095 days).
* If screening recommends rejection, approval needs a written override reason.
* **Reject** needs a reason, which the investor sees.

### Keep the investor register current

**Operations → Investors** is the register of every verified, lapsed and revoked investor, with holdings at
NAV and income claimed. Filter by KYC standing or search by name, e-mail, wallet or country.

* **Renewal due** and **Lapsed** investors need a periodic review. Open the investor (**Manage**), check
  their file, then **Renew in registry** with the new validity and a note of what you checked.
* **Revoke wallet** removes the investor from the registry. Their shares stay in place but cannot move.
  A revoked investor must apply again.
* **Statement** opens that investor's account statement.

### Decide desk requests

**Operations → Approvals** shows subscriptions, redemptions and allocations waiting for a decision, with
what would happen if you approved now. The contract refuses approval by the person who made the request.

### Act as transfer agent

On **Operations → Assets**, the officer can pause and resume trading, freeze or unfreeze a wallet, make a
forced transfer, and edit the asset's rules (minimum category, holder cap, per-investor cap, lock-up,
restricted countries).

## Asset manager

On **Operations → Assets**:

* **Tokenize a new asset**: name, symbol, class, location, jurisdiction, description, highlights, legal
  documents (each hashed; the combined hash goes on-chain), initial NAV, authorised shares and offering
  rules. One transaction creates the share token, its compliance module and the deed NFT.
* **Propose allocation**: a direct share issuance that a compliance officer must approve.
* **Lifecycle**: set an asset to active, suspended or retired. Suspended and retired assets accept no new
  requests.

## Valuer

On **Operations → Assets**, **Publish valuation** sets the NAV per share and the asset value, with a
reference to the valuation report. The report reference's hash is stored on-chain with the NAV.

## Treasury

* **Distribute income** on **Operations → Assets** deposits rent, coupons or dividends for an asset's
  holders, with a period statement reference. Holders claim their share whenever they like.
* The treasury wallet receives subscription money and funds redemptions through an allowance to the
  issuance desk.
* **Reports** and **Statements** support reconciliation and investor queries.

## Platform admin

The admin role holds `DEFAULT_ADMIN_ROLE` on every contract: roles, compliance modules and treasury
settings. Use a Safe multisig for it. In the app the admin sees every operations screen; decisions that
need the officer (KYC, requests, renewals) stay with the officer.

## Reports

**Operations → Reports** exports CSV files for fund administration, compliance and auditors. Choose an
asset and a period at the top; each report uses the filters that apply to it.

| Report | Contents | Who |
|---|---|---|
| Cap table | Holders of one asset now: shares, ownership, locked, value at NAV, income claimed, country, category, KYC expiry (plus names for compliance staff) | Admin, officer, asset manager, treasury |
| Share register movements | Issuance, transfers, forced transfers and redemptions, with block and transaction | Admin, officer, asset manager, treasury |
| Income distributions | Amount, shares in issue, amount per share, statement hash | Admin, officer, asset manager, treasury |
| Issuance desk requests | Requests with requester, approver, limits, settled amounts and reasons | Admin, officer, asset manager, treasury |
| Investor register | Investors with contact details, KYC standing, holdings and approver | Admin, officer |
| Audit trail | Decisions with actor, transaction and each entry's hash | Admin, officer |

Amounts are decimal (USDC and share units) and times are UTC, so the files open cleanly in a spreadsheet.
Every export is recorded in the audit trail with its filters and row count.

## Audit trail

**Operations → Audit trail** has two halves:

* **Platform decisions**: sign-ins, KYC decisions and renewals, asset profiles, report exports and every
  on-chain action signed in the app. Each entry hashes the one before it; the banner shows whether the
  whole chain recomputes. Filter by action and date, load older entries, or export.
* **On-chain events**: every event from the platform contracts, in order.
