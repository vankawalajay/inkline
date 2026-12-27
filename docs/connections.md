# Connections

Inkline works on its own, with accounts you add by hand and statements you import. Connections add automatic syncing and Claude's digests. You add each one inside Inkline, under **Settings → API credentials**, and its key is stored encrypted. Each person's keys are their own.

What they cost is in the [README](../README.md#what-it-costs).

## SimpleFIN: bank syncing

SimpleFIN Bridge connects to your bank, card and investment accounts and gives Inkline read-only access. Inkline never sees your bank password. It's mostly for US banks.

1. Sign up at [bridge.simplefin.org](https://bridge.simplefin.org/) and connect your banks there.
2. Under **Connect an app**, create a **setup token** for Inkline.
3. Paste it in Inkline under **SimpleFIN** and press **Connect**. A setup token works only once, so if you ever reconnect, make a new one.

**What syncs:** balances, transactions (pending ones too, replaced when they post), and investment holdings.

**How far back:** SimpleFIN only goes back 90 days. For older history, [import statements](#statement-imports).

**When:** three times a day, at 08:00, 15:00 and 21:00 UTC. To sync right away, open the menu at the top right of any page and press the sync icon next to **SimpleFIN**. An install on your own computer catches up once if it was off or asleep at those times.

## Splitwise: shared expenses

Splitwise expenses become the record of what you spent, at your share. The matching card charge is marked as covered, so nothing counts twice, and settle-ups are matched to Splitwise payments. Matches Inkline isn't sure about wait for you on the **IOUs** page.

**Splitwise only lets accounts with Splitwise Pro use its API.** Without Pro, every request is refused. You can still keep IOU balances by hand on the IOUs page.

1. With Splitwise Pro active, go to [secure.splitwise.com/apps](https://secure.splitwise.com/apps) and register an application. Any name works.
2. Generate a personal API key on that page.
3. Paste it in Inkline under **Splitwise**.

**How far back:** to your oldest bank transaction in Inkline, or three months if there isn't one yet.

**When:** at the same times as bank syncing, or when you press the sync icon next to **Splitwise** in the menu.

If a sync fails with "Splitwise refused the request", check that Splitwise Pro is still active on the account the key came from.

## Anthropic: Claude digests

Claude writes a weekly digest, an investment digest and a spending analysis about your numbers.

1. Make an account at [console.anthropic.com](https://console.anthropic.com/) and buy credits (from $5).
2. Create an API key.
3. Paste it in Inkline under **Anthropic (Claude)**.

**When:** only when you press **Refresh** in the Claude panel, **Analyze now** on the Goals page, or the sync icon next to **Claude** in the menu. Nothing runs on a schedule.

**What Claude receives:** a summary, not your transactions. That's account names, institutions and balances, income and savings figures, totals by category, fixed costs, the names and amounts of recurring charges, your net Splitwise balance, your goals, your holdings (for the investment digest) and the titles of its last digest. It also searches the web for the research, news and facts it cites.

**Model:** Claude Sonnet 5 by default. To use another, set `ANTHROPIC_MODEL` ([settings](settings.md)).

## Alpha Vantage: prices and exchange rates

A free key from [alphavantage.co](https://www.alphavantage.co/support/#api-key) (all it needs is an email address) adds:

- **Price history** for each holding, for the charts on the Investments page. The free plan gives about the last 100 trading days, and allows 25 lookups a day, so a long list of holdings fills in over a few days.
- **Exchange rates,** weekly, if you have accounts in more than one currency.

Paste it under **Alpha Vantage**.

## Statement imports

No connection needed. On the **Transactions** page, import:

- **CSV** or **Excel** exports from any bank
- **Apple Card** and **Apple Savings** PDF statements

Inkline works out which account the file belongs to and how its amounts are written. You can change both before importing. Rows it already has are skipped, so overlapping files are fine. Imports are also how you bring in history older than SimpleFIN's 90 days.
