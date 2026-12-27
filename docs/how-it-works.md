# How Inkline works

For people who want to change the code, or check what it does with their data.

## The parts

Inkline is a Next.js app on top of Postgres, using Supabase's sign-in and data services.

| Part | On your computer | Free cloud |
|---|---|---|
| App | `app` container | Vercel |
| Database | `db` (Postgres 17) | Supabase |
| Sign-in | `auth` (Supabase Auth) | Supabase |
| Data access | `rest` (PostgREST) | Supabase |
| Scheduled syncs | `worker` container | Vercel cron jobs |
| Backups | `worker`, daily | the setup tool, when you run it |

On your own computer, `gateway` (Caddy) puts it all behind one address. Both installs read the same sync times from `vercel.json`.

## Keeping data private

- **Every table has row-level security.** The database itself only returns rows that belong to the signed-in person, so a mistake in a page can't show someone else's data.
- **Scheduled syncs sign in as each person** instead of bypassing those rules (`src/lib/cron-session.ts`).
- **Saved keys** are encrypted with AES-256-GCM before they reach the database (`src/lib/crypto.ts`). The encryption key lives in the server's settings, never in the database.
- **The first account** is the owner, and sign-up closes after it (`src/lib/setup/owner.ts`). Whoever runs the install can add people with the `users add` command. They see only their own data.

## What counts as spending

This is the heart of Inkline. Each transaction has a **category** (what it was) and a **flow** (how it affects your totals):

| Flow | Meaning | In your totals? |
|---|---|---|
| `spend` | Money out, or your share of a split | Spending |
| `refund` | Money back | Lowers spending |
| `income` | Money in | Income |
| `covered` | A full card charge replaced by your share | No |
| `card_payment` | Paying off a card. The purchases already counted. | No |
| `transfer` | Between your own accounts | No |
| `invest_in`, `invest_out` | Cash into or out of investment accounts | No, shown as invested |
| `investment_internal` | Buys, sells, dividends and fees | No |
| `settle_up` | Settling a Splitwise balance | No |
| `lent`, `repaid` | Money fronted for someone, and paid back | No, shown as IOUs |

The database function `classify_flows()` decides the flow, using the strongest evidence first: links Inkline made itself, then the account type, then the description, then the sign. A flow you set by hand always wins.

Transfers are paired by `pair_transfers()`, which is strict on purpose. It only pairs two transactions when at least one looks like a money movement and each is the other's only good match. Anything else goes to you for review, because a wrong pair would hide real spending.

`src/lib/tx-helpers.ts` holds the shared definition of income and spending. Every page uses it, so totals agree.

## Splitwise

Each sync mirrors your Splitwise expenses, then looks for the card charge behind each one. When it finds one, your share becomes the `spend` row and the card charge becomes `covered`. Less certain matches wait in the review list, and a match you reject is never suggested again.

## Categories

New transactions are filed by the most specific thing that fits:

1. A rule learned from a correction you made: merchant, account and amount, down to merchant alone
2. A keyword you gave a category
3. A built-in list of well-known merchants

A category you set by hand is left alone.

## Budget

`src/lib/budget-engine.ts` suggests an amount for each category from complete past months, giving recent ones more weight. It's ordinary arithmetic, not a trained model, so every number can be traced. Categories marked irregular use a 12-month average.

Every budget change is saved with its date (`budget_changes`), so the streak calendar judges each month by the budget you had then. Spread payments count one slice a month in the budget view, and in full on the day you paid in the cash view.

## Finding your way around

| Folder | What's in it |
|---|---|
| `src/app` | Pages, and the sync and import endpoints under `api` |
| `src/components` | What you see on screen |
| `src/lib` | Calculations, connections, statement readers and the demo |
| `supabase/migrations` | Every database change, in order |
| `docker` | The local install: keys, migrations, backups, scheduler |
| `deploy` | The free-cloud setup tool |
