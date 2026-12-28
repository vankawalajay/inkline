# Inkline

**A personal finance dashboard you run yourself.** It's built for real life: splitting costs with friends, travelling, paying for big things once a year, and investing. It sits on your own computer or in your own free cloud accounts, and Claude can read your numbers and write you a digest whenever you ask.

![Inkline's overview page, showing net worth, income, expenses, IOUs, savings rate, a budget streak and spread payments](docs/screenshots/overview.png)

<sub>All screenshots use the built-in demo's made-up data.</sub>

Inkline does the usual dashboard things: net worth, spending by category, budgets and charts. Three things set it apart.

### 1. Private by default

Your data stays on your computer, or in your own free Supabase and Vercel accounts. There's no Inkline server in between, and no ads, analytics or data sales.

AI is off until you turn it on. Claude only sees your numbers if you add your own key and ask for a digest, and even then it gets a summary, not your transactions. [More on privacy](#privacy-and-security)

### 2. Real numbers

Look only at a bank feed, and a $120 group dinner is $120 of spending, a friend paying you back is income, and paying your card bill is another expense. Inkline counts what's really yours:

- **Your share of shared costs,** from [Splitwise](#splitwise-built-into-the-ledger) (needs Splitwise Pro) or IOUs you track by hand. The card charge isn't counted twice, and settle-ups aren't counted as income.
- **What friends owe you** is part of your net worth.
- **Moving money around isn't spending.** Transfers between your own accounts, card payments, and buying or selling [investments](#investments-next-to-your-spending) stay out of it.
- **Big yearly bills are counted fairly,** a slice a month, with [spread payments](#spread-payments).

### 3. Your rules, then automatic

Set things up your way once, and Inkline keeps doing it:

- **Your own categories, filed by keyword.** Make any category you like and give it keywords, such as "netflix". Any uncategorized transaction whose merchant contains one is filed there by itself.
- **It learns from your fixes.** Correct a transaction once and Inkline remembers that merchant. A rule can be narrowed to one account or one amount, so two subscriptions from the same company land in different places, and messy merchant names can be renamed.
- **[Spread payments](#spread-payments)** over as many months as you like, or move a charge to the month it belongs to.
- **[Trips](#trips)** collect their own charges by date, and suggest the flights and hotels you booked beforehand.
- **[Imports](#imports-that-work-out-the-account-for-you)** work out which account a statement belongs to.
- **[A budget](#a-budget-that-explains-itself)** that suggests amounts from your own spending, and shows why.
- **[Claude digests](#claude-insights-with-your-own-key)** whenever you ask, written about your real numbers.

To look around before you put in anything real, choose **Try the demo first** the first time you open Inkline. The demo is deleted when you create your account.

## A closer look

### Splitwise, built into the ledger

When you pay for a $120 dinner and split it four ways, you spent $30, not $120. Inkline connects to Splitwise and counts **your share**:

- A Splitwise expense becomes the record of what you really spent, at your share. The full cost is kept alongside it.
- The matching card charge is marked as covered, so the dinner isn't counted twice.
- Settle-ups (a Zelle payment from a friend, say) are matched to Splitwise payments, so they don't show up as income.
- Matches Inkline isn't sure about go to a review queue. If you turn one down, it's never suggested again.
- What friends owe you, and what you owe them, counts toward your net worth.
- Connecting needs **Splitwise Pro**: Splitwise only lets Pro accounts use its API. Without it, enter balances by hand on the IOUs page.

![The IOUs page, showing what you're owed, what you owe, and recent split expenses at your share](docs/screenshots/ious.png)

### Spread payments

You pay car insurance once a year, but it's really a monthly cost. Mark any payment as **spread** and Inkline counts it toward your budget a slice at a time, for as many months as you choose. A timeline shows each slice, and the budget keeps track of what's still to count. You can also move a single charge to a different month, for example a January bill that arrived on December 31st.

### A budget that explains itself

- **Suggestions you can check.** Budget suggestions come from your own spending, with recent months counting for more. Each category shows what's behind its number: which way it's trending, last month's spend, or whether it's still learning. There's no black-box model.
- **Discretionary spending on its own.** Rent, bills and other fixed costs are kept separate from the spending you choose month to month. Bills that change a lot from month to month (insurance, car repairs) are averaged over the year.
- **A streak you can trust.** The streak calendar judges each month against the budget you had at the time, not today's. It also warns you when this month looks like it's heading over.
- **Two ways to look at it.** The budget view counts spread payments a slice a month. The cash view shows when the money actually left.
- **The whole plan on one page.** Income by source, savings and investing targets, and an illustrative projection of where your net worth could be in one year and in five.
- **A grace period at month end,** so a charge that posts a day late doesn't spoil the month.

![The Budget page, showing yearly income, savings estimate, the expense budget and monthly income split into savings, fixed costs and discretionary spending](docs/screenshots/budget.png)

### Trips

Create a trip with its dates, and the charges inside those dates attach to it by themselves.

- Inkline also suggests charges that might belong: flights and hotels booked weeks before you left, and card charges that posted after you got back.
- Each trip shows your spend per day, its biggest costs, and who you travelled with.
- Shared costs count at your Splitwise share.
- Business trips track what work owes you back, and how much of it is still outstanding.

![A trip page, showing your spend, per-day cost, charges matched automatically, and charges that might belong to the trip](docs/screenshots/trip.png)

### Claude insights, with your own key

Add an [Anthropic API key](https://console.anthropic.com/) in Settings, and Claude writes digests about your real numbers whenever you ask:

- **Weekly digest:** patterns in your spending, how you compare with published research (with links to the sources it found), suggestions with targets you can measure, relevant headlines, and a fun fact or two. It avoids repeating what it told you last time.
- **Investment digest:** news about what you hold, observations on how your portfolio is put together, and what's happening in its sectors. It never tells you to buy or sell.
- **Spending analysis** on the Goals page, looking only at categories that changed compared with their own usual level, plus your recurring charges.

You pay Anthropic directly, and only for the digests you ask for.

![The Claude insights panel open over the overview, showing a suggestions tab](docs/screenshots/claude.png)

### Investments next to your spending

Investment accounts sync with everything else. You get a portfolio chart, your all-time return against what you paid, and a sparkline for each account. With a free [Alpha Vantage](https://www.alphavantage.co/) key, you also get price history for each holding. Buying, selling and dividends never count as spending or income, so your budget stays honest.

![The Investments page in dark mode, showing portfolio value over time and all-time return](docs/screenshots/investments.png)

### Imports that work out the account for you

Bank syncing is optional. You can import **CSV**, **Excel**, or **Apple Card and Apple Savings PDF statements** instead.

Inkline works out which account a file belongs to from a few clues: a layout it has seen before, overlap with transactions it already has, familiar merchants, the last four digits of the card, and the currency. It also works out whether charges are written as positive or negative numbers.

Imports are also how you go back further than bank syncing reaches. Bring in old statements and your history starts years earlier.

### Private, and yours to run

- **Your data stays with you.** Inkline runs on your computer (one file, one command) or in your own free Supabase and Vercel accounts (one command). There's no Inkline company server in between.
- **No ads, no data sales, no subscription.** The software is free.
- **Your keys are protected.** The keys you save in Settings are encrypted.
- **Nobody else can sign up.** Sign-up closes for good once you create your account. If you want to add someone, you do it with a command, and they see only their own data.

## Everything else it does

- **Transactions** filed by your keywords, and by rules that learn: fix a category once, and that merchant follows from then on. Every transaction can be counted as spending, a refund, income, a transfer between your own accounts, a card payment, an investment, a loan to a friend, or a repayment.
- **Transfers between your own accounts** are paired up and kept out of spending. Pairs Inkline isn't sure about are flagged for you to check.
- **Insights page:** net worth over time (cash, investments and IOUs, minus card balances), savings rate, money in and out, a treemap and waterfall of spending, top merchants, category trends, and recurring charges. Tap a chart or total to see the transactions behind it, and fix them right there.
- **Goals:** an emergency fund measured in months of essential costs, a savings-rate target, and a monthly investing target.
- **Family remittances** (optional): if you send money home to family, track it separately from your own spending.
- **Accounts in 46 currencies,** converted to US dollars. All totals are in US dollars for now.
- **Your own time zone,** so days and months start when yours do.
- **Dark mode** and a **phone layout**.

![The Insights page, showing balances, this month's activity, net worth over time and savings rate](docs/screenshots/insights.png)

## How it compares

Many of the features above exist somewhere. What's hard to find is all of them in one app, running on your own computer or your own accounts. Here's what we found in December 2026, from each product's own documentation, help pages and public feedback boards. Products change, so check them yourself too.

| Feature | Elsewhere |
|---|---|
| Splitwise | Not built into Monarch, Copilot, YNAB or Lunch Money. People connect them with community tools like [MonarchWise](https://github.com/alex-shen1/MonarchWise) and [lunchable-splitlunch](https://github.com/juftin/lunchable-splitlunch), or follow [YNAB's manual guide](https://support.ynab.com/en_us/splitwise-and-ynab-a-guide-H1GwOyuCq). |
| Spreading one payment over months | [Lunch Money](https://feedback.lunchmoney.app/budget/p/ability-to-amortize-a-transaction-over-time) and [Copilot](https://help.copilot.money/en/articles/5325255-splitting-a-transaction-across-multiple-months) can do it by splitting the payment into several transactions. Inkline keeps it as the one payment you made, so your budget sees the slices and the cash view still shows the day the money left. |
| Trips | Done with tags you add yourself in [Monarch](https://help.monarch.com/hc/en-us/articles/4409690120596-Organizing-Transactions-with-Tags) and [Copilot](https://help.copilot.money/en/articles/9554370-creative-ways-to-use-tags). We didn't find trips that collect charges by date, suggest bookings made beforehand, or track what work owes you. |
| AI insights | Monarch and Copilot have assistants inside their subscriptions. Claude and ChatGPT can now read linked bank accounts in chat (more below). |
| Running it yourself | [Actual Budget](https://actualbudget.org/) (envelope budgeting) and [Firefly III](https://www.firefly-iii.org/) (double-entry bookkeeping) are excellent, but they don't come with Splitwise, trips or AI digests built in. [Maybe](https://github.com/maybe-finance/maybe) is no longer maintained. |

**Some of these exist elsewhere on their own. We didn't find another app with all of them:**

1. Splitwise shares as the ledger's source of truth, with card charges and settle-ups matched to them
2. Spread payments with a slice-by-slice timeline, plus a cash view
3. Trips that collect their own charges, with what work owes you
4. Budget suggestions that explain themselves, and a streak judged against the budget you had at the time
5. Claude digests that cite published research, using your own key
6. Investment tracking that never leaks into your spending
7. Imports that recognise the account and how it writes its numbers
8. Family remittance tracking
9. The app itself is free, on your own computer or your own free cloud accounts (some connections cost money from their own providers)

### Inkline and Claude Personal Finance

In November 2026 Anthropic launched [Personal Finance in Claude](https://9to5mac.com/2026/11/05/anthropic-upgrades-claude-with-new-personal-finance-feature/), a beta for paid plans in the US. It links your bank accounts read-only through Plaid and lets you ask questions about up to two years of transactions ([more coverage](https://www.bleepingcomputer.com/news/artificial-intelligence/anthropic-wants-claude-to-analyze-your-bank-account-and-financial-data/)). It's a great way to ask about your money in conversation.

Inkline is a different kind of tool, and the two work fine side by side:

- **A ledger you keep.** You correct categories, mark transfers, spread payments and review Splitwise matches, and it stays that way. It doesn't need to be worked out again in every chat.
- **Pages that are ready when you open them.** Budgets, streaks, trips, IOUs and charts are there without you asking.
- **Your data stays where you put it.** On your computer, or in your own Supabase and Vercel accounts. Claude only sees a summary when you ask for a digest.
- **Any history, anywhere.** Statement imports reach back as far as your statements go, and they work wherever you bank. Bank syncing through SimpleFIN covers many US banks.

## What Inkline doesn't do

- **No investment advice.** It never tells you to buy or sell anything.
- **No bill negotiation or subscription cancelling.** Inkline is for knowing where your money goes, not for handing it to a service.
- **No ads, and no selling or sharing your data.**
- **It never sees your bank password.** Bank syncing goes through SimpleFIN, which is read-only.

## What might come later

These are ideas, not promises:

- **Debt management planning:** plans for paying down what you owe
- **Loan affordability:** will this car or home payment fit your budget without breaking your savings and investing targets?
- **Shared household accounts:** more than one person on the same finances
- **Asking questions about your data** in chat

## Get started

**New here? Follow [HOWTO.md](HOWTO.md),** which walks through both ways step by step.

| | On your computer | Free cloud |
|---|---|---|
| Where it runs | Your computer (Windows, Mac or Linux) | Your own Supabase and Vercel accounts, on their free plans |
| You need | [Docker Desktop](https://www.docker.com/products/docker-desktop/) | Docker on your computer, just to run the setup command |
| Open it from | That computer, or your phone through [Tailscale](https://tailscale.com) | Anywhere |
| Backups | Automatic, every day | Saved to your computer by a command |
| Guide | [Run Inkline on your own computer](docs/deploy-local.md) | [Put Inkline online for free](docs/deploy-free-cloud.md) |

Would you rather have an AI coding agent do it? Point it at [DEPLOY_AGENT.md](DEPLOY_AGENT.md).

Then add your connections inside Inkline, under **Settings**: the [connections guide](docs/connections.md) covers each one, and what they cost is below.

## What it costs

**Inkline itself is free,** and so is running it: on your own computer, or on the free plans of Supabase and Vercel. The connections are paid to their own providers, and you only pay for the ones you use.

| Connection | What it adds | Cost (December 2026) |
|---|---|---|
| [SimpleFIN Bridge](https://bridge.simplefin.org/) | Syncs your bank, card and investment accounts automatically (mostly US banks) | About **$15 a year** |
| [Splitwise Pro](https://secure.splitwise.com/apps) | Syncs shared expenses at your share. Splitwise only lets Pro accounts use its API. | About **$40 a year** in the US; prices vary by country |
| [Anthropic](https://console.anthropic.com/) | Claude digests | Pay as you go, roughly **15 to 30 cents per digest**. Credits start at $5. |
| [Alpha Vantage](https://www.alphavantage.co/support/#api-key) | Price history for your holdings, and exchange rates if you use more than one currency | Free |

**You'll almost certainly want SimpleFIN.** Inkline can work without it, but then you import every account's statements by hand each month. That only works for banks whose exports Inkline can read: CSV, Excel, and Apple Card and Apple Savings PDFs. For most people, SimpleFIN is what makes Inkline practical.

Splitwise Pro and Claude are optional. Without Splitwise Pro, you can keep IOUs by hand. Without a Claude key, everything except the digests still works.

Some typical setups:

| Setup | About |
|---|---|
| Bank syncing | $15 a year |
| Bank syncing and Splitwise | $55 a year |
| Everything, with a weekly digest of each kind | $55 a year, plus about $2 a month for Claude |

Prices are the providers' own and can change. Check their sites before you sign up.

## More documentation

- [Connections](docs/connections.md): setting up SimpleFIN, Splitwise, Claude and Alpha Vantage, and importing statements
- [Settings outside the app](docs/settings.md)
- [How Inkline works](docs/how-it-works.md)
- [Changelog](CHANGELOG.md)

## Privacy and security

- **Where your data lives:** in your own database, on your computer or in your own Supabase project. Inkline has no server of its own and collects no analytics.
- **What leaves it, and only when you've set it up:**
  - SimpleFIN and Splitwise send your data *to* Inkline.
  - Alpha Vantage receives the ticker symbols you hold and the currencies you use.
  - Anthropic receives a summary when you ask for a digest: account names and balances, income and category totals, the names of recurring charges, your goals and your holdings. It doesn't get your full list of transactions.
- **Keys** you save in Settings are encrypted with AES-256-GCM before they're stored.
- **Sign-in:** sign-up closes once you create your account. If your Inkline can be reached from other devices before then, creating the account needs a one-time setup code.
- **Two-step login** is optional. Turn it on in Settings, and signing in also takes a code from an authenticator app on your phone. The database checks it too, so a stolen password alone shows nothing.
- **Backups** contain all your financial data. Keep them as private as the data itself.

To report a security problem, please don't open a public issue. See [SECURITY.md](SECURITY.md).

## Disclaimer

Inkline is a tool for keeping track of your own money. It isn't financial, tax or investment advice, and the net worth projections are illustrations, not forecasts. Check anything important against your bank and with a professional.

Inkline is an independent project. It isn't affiliated with or endorsed by Anthropic, Splitwise, SimpleFIN, Alpha Vantage, Supabase, Vercel or any bank. Their names are used only to say what Inkline works with.

## License

Inkline is free software under the [GNU AGPL-3.0](LICENSE). You can use it, change it and share it. If you run a changed version for other people, you have to share your changes under the same license. The Inkline name and logo aren't covered by the license; see [TRADEMARKS.md](TRADEMARKS.md). Contributions are welcome under a contributor agreement; see [CONTRIBUTING.md](CONTRIBUTING.md).

## Built by

Built by Jay Vankawala ([@vankawalajay](https://github.com/vankawalajay)). It started as a personal tool for exactly these problems, and it's now open for anyone who has them too.
