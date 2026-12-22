# User guide

How each role uses the platform. Every action that moves value is signed by the user's own wallet and
checked against their on-chain role; every decision lands in the audit trail.

| Role | Main screens |
|---|---|
| [Investor](#investor) | Marketplace, asset pages, Portfolio, Statements, Tax certificate, Verification |
| [Compliance officer](#compliance-officer) | KYC reviews, Investors (renewals, tax categories), Approvals, Assets (transfer agent, rules, secondary market), Reports, Audit trail |
| [Asset manager](#asset-manager) | Assets (tokenize, allocate, lifecycle, maturity repayment), Reports |
| [Valuer](#valuer) | Assets (publish NAV) |
| [Treasury](#treasury) | Assets (distribute income, automatic payouts), Reports, Statements, Tax certificates |
| [Reserve trustee](#reserve-trustee) | Overview (totals and queues), Assets (attest reserves) |
| [Platform admin](#platform-admin) | Everything the officer sees, plus withholding rates, investor protection policies and automatic payouts; read-only on decisions that need the officer |

Sign in by connecting a wallet and signing the sign-in message. Signing is free and sends no transaction.
On a local chain, the connect dialog lists a wallet for every role under **Local node**.

**Language.** Investor pages are in English or Bangla (বাংলা): use the switch in the header. Numbers then use
Bengali digits; the choice is kept in your browser. Amounts are in taka (৳) with lakh and crore grouping,
and every date and period is on Dhaka time. The operations console is in English, and the audit trail
records every summary in English whichever language the signer reads.

## Investor

### Get verified

1. Open **Verification** and fill in your details:
   * **Residency**: resident in Bangladesh, non-resident Bangladeshi (NRB) or foreign national.
   * **Identity**: name as on your NID or passport, father's and mother's names, date of birth, occupation.
     Residents give their NID (10, 13 or 17 digits) or passport; foreign nationals give a passport.
   * **Contact**: e-mail and mobile number (residents: a Bangladesh number such as 01711-234567; others with
     the country code), present address with division and district, and permanent address.
   * **Tax and depository**: e-TIN (12 digits) and whether you can show the proof of submission of your
     latest return (PSR), and your BO account at CDBL (16 digits) if you have one.
   * **Nominees** (individuals): up to two, with shares that add up to 100%.
   * **Investment profile**: investor category, main source of funds and whether you are a politically
     exposed or influential person (PEP).

   You can type numbers in Bengali digits.
2. Automated screening runs at once (sanctions, jurisdiction, PEP, age, identity document, duplicates,
   mobile number, e-TIN). A compliance officer then reviews the application.
3. On approval your wallet is added to the identity registry with your country, category, KYC expiry and
   withholding-tax category. Your personal details stay encrypted in the platform database and never go
   on-chain.

Some assets are limited to professional or institutional investors, or closed to some countries. The asset
page shows its rules, and the subscribe form warns you before you send a request that would be refused.

**Renewal.** KYC is valid for a fixed period. From 30 days before expiry, Portfolio and Verification show a
renewal notice and the compliance team reviews your file. If it lapses, your holdings and unclaimed income
stay safe, but shares cannot move to or from your wallet; resubmit your details on **Verification**.

### Invest, redeem, trade, transfer, claim

On an asset page, the panel on the right has five tabs:

| Tab | What happens |
|---|---|
| Subscribe | You approve the taka settlement token and send a request. The money is held in escrow until a compliance officer decides. Shares are priced at the NAV in force at approval, within a 1% limit you set by sending the request. If the NAV is out of date or the trustee's reserves would not cover the new shares, the tab says so; the request waits until the valuer or trustee acts. |
| Redeem | Your shares are locked (they keep earning income) until the request is decided. On approval they are burned and the NAV value, less any exit fee, is paid from the treasury. Some assets ask for a notice period; bonds and closed-end assets do not redeem on request (sell them on the Trade tab, or hold a bond to maturity). After a bond matures, this tab collects your principal at face value. |
| Trade | Buys from or sells to other verified investors. Pick an order from the book and the number of shares, or place your own order with a price and how many days it stays open. A sell order keeps the shares in your wallet until someone buys; a buy order holds the taka in the market until it fills or you cancel it. The seller pays the market fee. Every trade passes the asset's transfer rules. |
| Transfer | Sends shares to another verified investor. The form checks the asset's rules before you sign. |
| Income | Claims the rent, profit or dividends your shares have earned. Before you claim, the tab shows the gross amount, the tax deducted at source at your rate and the net amount you receive. On assets with automatic payouts the income arrives in your wallet after each distribution without a claim. |

You can cancel a pending request and your open market orders on **Portfolio**, which also lists your market
trades, income paid automatically and any shares the transfer agent has frozen (for example under a lien).

**What the asset page shows.** Besides NAV and income history: the bond terms (face value, coupon, maturity,
principal repaid), the secondary market (last trade against NAV, order book, recent trades), **proof of
reserves** (the trustee's latest attestation, what holders are owed at NAV, coverage and the history), and the
**price feed** (the feed contract other applications read, the number of valuation rounds and how long a NAV
stays current).

### Tax deducted at source

Income tax is deducted from every income claim and paid to the tax collection account in the same
transaction. The rate depends on the asset (dividend or profit) and on your **tax category**, which the
compliance team sets from your KYC: resident individual or entity, with or without proof of submission of
return (PSR), non-resident, or exempt. Residents without a PSR pay a higher rate, so send your PSR to the
compliance team each year; the new rate applies to claims from then on. The asset page shows each
category's rate and yours.

**Tax certificate** gives a tax deduction certificate for an income year (1 July to 30 June): every income
payment with gross amount, rate, tax deducted and net, your e-TIN and category, and the platform's e-TIN as
the payer. Print it or save it as PDF for your return.

### Statements

**Statements** produces an account statement for any period (this or last fiscal year from 1 July, this or
last month, last quarter, last 12 months, calendar year or custom dates, all on Dhaka time):

* opening and closing positions per asset, valued at the NAV in force on each date;
* subscriptions, redemptions and transfers, with the cash paid or received;
* income earned (each distribution in the period at the shares you held when it was paid) and income
  received (what you claimed), with the tax deducted and the net paid to you;
* every transaction with its on-chain reference.

Use **Print or save as PDF** for a paper copy, or download the positions and transactions as CSV for your
accountant.

## Compliance officer

### Review KYC applications

**Operations → KYC reviews** lists applications to review, with the screening result for each check.

* **Approve** writes the wallet, country, category, expiry and withholding-tax category to the identity
  registry. You can approve a different investor category from the one requested, and set the validity (30
  to 1,095 days). The tax category is suggested from the application (residency, individual or entity,
  e-TIN and PSR); choose another if the documents say otherwise.
* If screening recommends rejection, approval needs a written override reason.
* **Reject** needs a reason, which the investor sees.

### Keep the investor register current

**Operations → Investors** is the register of every verified, lapsed and revoked investor, with holdings at
NAV and income claimed. Filter by KYC standing or search by name, e-mail, wallet or country.

* **Renewal due** and **Lapsed** investors need a periodic review. Open the investor (**Manage**), check
  their file, then **Renew in registry** with the new validity and a note of what you checked.
* **Revoke wallet** removes the investor from the registry. Their shares stay in place but cannot move.
  A revoked investor must apply again.
* **Withholding-tax category** records a change, for example when the investor shows the proof of
  submission of return. Give the reason; the new rate applies to claims from then on.
* **Statement** and **Tax certificate** open that investor's account statement and certificate.

### Decide desk requests

**Operations → Approvals** shows subscriptions, redemptions and allocations waiting for a decision, with
what would happen if you approved now. The contract refuses approval by the person who made the request.

### Act as transfer agent

On **Operations → Assets**, the officer can pause and resume trading, freeze or unfreeze a wallet, freeze or
release part of a holding (a pledge, a lien or a court order: the rest stays tradable and all of it keeps
earning income), make a forced transfer, and edit the asset's rules (minimum category, holder cap,
per-investor cap, lock-up, restricted countries).

### Supervise the secondary market

The **Secondary market** card halts and resumes trading in an asset on the market, sets the price band
around NAV (orders and fills outside it are refused) and lists the open orders, any of which the supervisor
can cancel (a buy order's taka goes back to the investor).

## Asset manager

On **Operations → Assets**:

* **Tokenize a new asset**: name, symbol, class, location, jurisdiction, description, highlights, legal
  documents (each hashed; the combined hash goes on-chain), initial NAV, authorised shares and offering
  rules. Optionally: the name, location, description and highlights in Bangla; the Shariah structure,
  board and certificate; and for real estate the land record (division to dag, khatian, land area in
  decimals, plan approval, mutation, land development tax). One transaction creates the share token, its
  compliance module and the deed NFT.
* **Propose allocation**: a direct share issuance that a compliance officer must approve.
* **Bond or note terms** (bond and private-credit classes): maturity date, face value per unit, coupon rate
  and how often it is paid. They are written into the token and cannot change.
* **Lifecycle**: set an asset to active, suspended or retired. Suspended and retired assets accept no new
  requests.
* **Maturity repayment**: once a bond has matured, **Repay all holders** pays every holder face value from
  the treasury, in batches, and burns their units. Holders can also collect their own principal.

## Valuer

On **Operations → Assets**, **Publish valuation** sets the NAV per share and the asset value, with a
reference to the valuation report. The report reference's hash is stored on-chain with the NAV, and the NAV
becomes the next round of the asset's price feed. The valuation policy can limit how far one update moves
the NAV; requests wait while the NAV is older than the policy allows.

## Treasury

* **Distribute income** on **Operations → Assets** deposits rent, coupons or dividends for an asset's
  holders, with a period statement reference. Holders claim their share whenever they like.
* **Automatic payouts** shows, for assets where the admin turned them on, the income waiting and the last
  payout run. The platform's paying agent pays holders on a schedule; **Pay now** runs it at once.
* The treasury wallet receives subscription money and funds redemptions through an allowance to the
  issuance desk.
* **Reports** and **Statements** support reconciliation and investor queries.

## Reserve trustee

The trustee (an independent trustee or auditor) signs in with its own wallet. **Attest reserves** on
**Operations → Assets** records the cash and assets that back an asset, the statement date and a reference
to the bank confirmation or audit report (its hash goes on-chain). The card shows what holders are owed at
NAV and the coverage the attestation gives. Statement dates must be later than the last attestation. While
an attestation is older than the asset's reserve policy allows, or does not cover new shares, the desk
cannot approve subscriptions or allocations. The trustee's **Overview** shows platform totals and work
queues as counts; the cap table and the investor register stay with the staff who manage investors.

## Platform admin

The admin role holds `DEFAULT_ADMIN_ROLE` on every contract: roles, compliance modules and treasury
settings. Use a Safe multisig for it. In the app the admin sees every operations screen; decisions that
need the officer (KYC, requests, renewals, tax categories) stay with the officer.

**Withholding tax** on **Operations → Assets**: pick an asset, start from a preset (dividend, interest or
profit, none) and adjust the rate for each tax category, then save it on-chain. The same card sets the tax
collection account, and the factory defaults that new assets start with.

**Investor protection policies** on the same page, per asset:

* **Valuation**: how many days a NAV stays current and the largest change one update may make.
* **Redemptions**: closed, or open with an exit fee (up to 10%, kept by the asset's treasury) and a notice
  period in days.
* **Proof of reserves**: how recent the trustee's attestation must be and the minimum coverage before new
  shares are approved (0 days turns the check off).

**Automatic payouts**: **Turn on** grants the platform's paying agent the right to pay that asset's income
to holders; **Turn off** takes it back. Tax is deducted the same way as on a claim.

## Reports

**Operations → Reports** exports CSV files for fund administration, compliance and auditors. Choose an
asset and a period at the top; each report uses the filters that apply to it.

| Report | Contents | Who |
|---|---|---|
| Cap table | Holders of one asset now: shares, ownership, locked, value at NAV, income claimed, country, category, KYC expiry (plus names for compliance staff) | Admin, officer, asset manager, treasury |
| Share register movements | Issuance, transfers, forced transfers and redemptions, with block and transaction | Admin, officer, asset manager, treasury |
| Income distributions | Amount, shares in issue, amount per share, statement hash | Admin, officer, asset manager, treasury |
| Secondary market trades | Buyer, seller, shares, price, the NAV in force, premium or discount to NAV, value and market fee | Admin, officer, asset manager, treasury |
| Withholding tax register | Every income payment: gross, tax, rate, net, the investor's tax category at the time, and whether it was an automatic payout or the investor's claim (names and e-TINs for compliance staff) | Admin, officer, treasury |
| Issuance desk requests | Requests with requester, approver, limits, settled amounts, exit fees and reasons | Admin, officer, asset manager, treasury |
| Investor register | Investors with contact details, KYC standing, holdings and approver | Admin, officer |
| Audit trail | Decisions with actor, transaction and each entry's hash | Admin, officer |

Amounts are decimal (taka and share units) and times are ISO 8601 in Dhaka time (+06:00), so the files
open cleanly in a spreadsheet.
Every export is recorded in the audit trail with its filters and row count.

## Audit trail

**Operations → Audit trail** has two halves:

* **Platform decisions**: sign-ins, KYC decisions and renewals, asset profiles, report exports and every
  on-chain action signed in the app. Each entry hashes the one before it; the banner shows whether the
  whole chain recomputes. Filter by action and date, load older entries, or export.
* **On-chain events**: every event from the platform contracts, in order.
