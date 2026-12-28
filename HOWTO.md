# How to set up Inkline

There are two ways to run Inkline. Both are free, and both start with [Docker Desktop](https://www.docker.com/products/docker-desktop/) (on Linux, Docker Engine).

| | [A. On your computer](#a-on-your-computer) | [B. Online, for free](#b-online-for-free) |
|---|---|---|
| Your data is kept | On your computer | In your own Supabase account |
| Open it from | That computer, or your phone with a bit more setup | Anywhere |
| Accounts to sign up for | None | Supabase and Vercel |
| Works when your computer is off | No | Yes |
| Time | About 5 minutes | About 20 minutes |

Not sure? Start with A. It has the fewest steps, and you can try the built-in demo before adding anything of your own.

---

## A. On your computer

1. Install Docker Desktop and open it. Wait until it says it's running.
2. Make a folder called `inkline`, and open a terminal in it. On Windows, use PowerShell.
3. Download the one file Inkline needs.

   Windows:
   ```
   curl.exe -LO https://raw.githubusercontent.com/vankawalajay/inkline/main/docker-compose.yml
   ```
   Mac or Linux:
   ```
   curl -LO https://raw.githubusercontent.com/vankawalajay/inkline/main/docker-compose.yml
   ```
4. Start it. The first time takes a few minutes, because it downloads everything.
   ```
   docker compose up -d
   ```
5. Open <http://localhost:3800> and create your account, or choose **Try the demo first**.

There are no projects, tokens or settings to fill in: passwords and keys are made for you on the first start. Next, [connect your accounts](#connect-your-accounts). Had enough? [Delete everything](#delete-everything).

Backups, opening Inkline from your phone, and fixing problems are in the [full guide](docs/deploy-local.md).

---

## B. Online, for free

Inkline uses two services, both on their free plans:

- **Supabase** keeps your data and handles signing in.
- **Vercel** runs the app and gives it a web address.

**You don't create a project in either one.** A setup command does that for you. You sign up, make one access token for each service so the command can work in your account, and run it.

### 1. Sign up for Supabase

1. Create an account at [supabase.com](https://supabase.com).
2. Open the [dashboard](https://supabase.com/dashboard). If it asks you to create an **organization**, use any name and choose the **Free** plan. An organization is only a container for projects.
3. If it goes on to ask you to create a **project**, stop there. The setup command makes it.

Good to know:

- The free plan allows two active projects, and Inkline uses one. If you already have two, pause or delete one first.
- If you have more than one organization, pick a Free one for Inkline. In a paid organization, a new project can add to your bill.

### 2. Make the Supabase token

An access token is like a password for a program. This one lets the setup command create and look after Inkline's project in your Supabase account.

1. Open [Account → Access Tokens](https://supabase.com/dashboard/account/tokens) and generate a new token.
2. **Name:** `inkline`.
3. **Expiry:** the shortest that suits you. See [After setup](#6-after-setup).
4. **Resources:** all projects in your organization. Don't pick a single project, because Inkline's doesn't exist yet.
5. **Permissions:** these seven, and nothing else.

   | Permission | Access | What it's used for |
   |---|---|---|
   | Organizations | Read only | Finding the organization to put the project in |
   | Organization projects | Read and write | Creating the project |
   | Project settings | Read and write | Checking that it has started, saving sign-in settings, and deleting it if you ever run `remove` |
   | Auth config | Read and write | Closing public sign-up and allowing two-step login |
   | API keys | Read only | Connecting the app to the database |
   | API key secrets | Read only | The same: this shows the keys themselves |
   | Connection pooling | Read only | Finding the database's address, for updates and backups |

6. Create it and copy it right away. Supabase shows it only once.

Supabase doesn't let you change a token's permissions afterwards. If you missed one, delete the token and make another.

**If the setup command says the token wasn't accepted** even though all seven are there, use **Create legacy token** instead. That kind can do everything in your Supabase account, so delete it as soon as you've finished.

### 3. Sign up for Vercel and make its token

1. Create an account at [vercel.com](https://vercel.com) and choose the **Hobby** plan. It's free, for personal, non-commercial use. If it asks you to import or create a project, skip that.
2. Open [Account Settings → Tokens](https://vercel.com/account/settings/tokens).
3. **Name:** `inkline`.
4. **Scope:** **Full Account**. The setup command first looks up your account and then creates a new project, so a token for a single project can't work.
5. **Expiration:** the shortest that suits you.
6. Create it and copy it right away. Vercel shows it only once.

This token is used to create Inkline's project, save the app's settings in it, upload the app, and delete the project if you ever run `remove`. A Full Account token can reach everything in your Vercel account, including any teams you belong to, so treat it like your password.

### 4. Save both tokens in a file

1. Make a folder called `inkline-cloud` and open a terminal in it. On Windows, right-click inside the folder and choose **Open in Terminal**.
2. Paste this. It creates a file called `inkline-tokens.env` and opens it for you.

   Windows (PowerShell):
   ```
   "SUPABASE_ACCESS_TOKEN=", "VERCEL_TOKEN=", "INKLINE_REGION=us-east-1" | Set-Content inkline-tokens.env; notepad inkline-tokens.env
   ```
   Mac:
   ```
   printf 'SUPABASE_ACCESS_TOKEN=\nVERCEL_TOKEN=\nINKLINE_REGION=us-east-1\n' > inkline-tokens.env; open -e inkline-tokens.env
   ```
   Linux:
   ```
   printf 'SUPABASE_ACCESS_TOKEN=\nVERCEL_TOKEN=\nINKLINE_REGION=us-east-1\n' > inkline-tokens.env; nano inkline-tokens.env
   ```

   Only run it once. Running it again empties the file.
3. Paste each token right after its `=`, with no spaces or quotes.
4. `INKLINE_REGION` is where your data will be kept. Change it to the [closest one to you](docs/deploy-free-cloud.md#2-save-them-in-a-file), such as `eu-west-2` for London or `ap-south-1` for Mumbai. It can't be changed later.
5. Save with **Ctrl+S** (**Cmd+S** on a Mac) and close it. In `nano`, press **Ctrl+O**, **Enter**, then **Ctrl+X**. Don't use "Save as", which can change the file's name.

If you have several Supabase organizations, add a line `SUPABASE_ORG=...`. If you leave it out, the command in the next step stops and lists the names to choose from.

Never put this file on GitHub, in an email or in a chat.

### 5. Run the setup command

Open Docker Desktop, then open a terminal in the `inkline-cloud` folder.

Windows (PowerShell):
```
docker run --rm -it -v "${PWD}:/work" ghcr.io/vankawalajay/inkline-deploy
```
Mac or Linux:
```
docker run --rm -it -v "$PWD:/work" ghcr.io/vankawalajay/inkline-deploy
```

It takes about 5 minutes. If it stops partway, run the same command again and it carries on.

At the end it prints your **address** and a **setup code**. Open the address, enter the code and create your account.

#### What it creates

You don't have to set any of this yourself. It's here so you know what you'll see in your two dashboards.

| Where | What | Details |
|---|---|---|
| Supabase | One project called `inkline` | In your region, with a random database password |
| | The database | Inkline's tables, with rules that keep each person's data to themselves |
| | Sign-in settings | Public sign-up closed, passwords of at least 8 characters, two-step login available |
| Vercel | One project called `inkline-` plus six random characters | That name is also your address: `inkline-xxxxxx.vercel.app` |
| | The app | Next.js on Node.js 24, in the Vercel region closest to your database |
| | Six environment variables | The database address and its two keys, a key that encrypts what you save in Settings, a password for the scheduled syncs, and your setup code |
| | Scheduled jobs | Bank and Splitwise syncs three times a day, prices daily, exchange rates weekly |

### 6. After setup

- **Turn on two-step login** in Inkline, under **Settings**. Your Inkline is on the internet, so it's worth it.
- **Keep `inkline-cloud.json` private and safe.** The command makes this file in your folder. It holds the keys to your data, and updates need it.
- **You can delete both tokens now.** Inkline doesn't use them to run. The setup command needs them again for updates, backups and `remove`, so make new ones then and paste them into the same file.
- **Save a backup now and then.** Supabase's free plan doesn't make backups for you. Run the command from step 5 with ` backup` added at the end.

### If it doesn't work

| It says | What to do |
|---|---|
| `There's no inkline-tokens.env in this folder` | Open the terminal in the folder that has the file. If Windows named it `inkline-tokens.env.txt`, run `Rename-Item inkline-tokens.env.txt inkline-tokens.env`. |
| `Supabase didn't accept the token` | It's wrong, expired or missing a permission. Compare it with the [list in step 2](#2-make-the-supabase-token) and make a new one. |
| `Vercel didn't accept the token` | The token is wrong or expired, or its scope isn't Full Account. Make a new one. |
| `This Supabase account has no organization yet` | Open the [Supabase dashboard](https://supabase.com/dashboard) and create one on the Free plan. |
| `The free plan allows two active projects` | Pause or delete a Supabase project you don't need. |

The [full guide](docs/deploy-free-cloud.md) has the other commands and what the free plans mean for you.

---

## Connect your accounts

In Inkline, open **Settings → API credentials** and add only what you want. The [connections guide](docs/connections.md) has the steps for each.

| Connection | What it adds | Cost (December 2026) |
|---|---|---|
| SimpleFIN | Automatic bank, card and investment syncing, mostly US banks | About $15 a year |
| Splitwise | Shared expenses at your share. Needs Splitwise Pro. | About $40 a year |
| Anthropic | Claude's digests, when you ask for one | Roughly 15 to 30 cents each |
| Alpha Vantage | Price history and exchange rates | Free |

Without any of them, you can add accounts by hand and [import statements](docs/connections.md#statement-imports).

## Update and back up

| | On your computer | Online |
|---|---|---|
| **Update** | `docker compose pull`, then `docker compose up -d` | The command from step 5, with `--pull always` added after `docker run` |
| **Back up** | Happens every day. To do it now: `docker compose exec worker inkline backup` | The command from step 5, with ` backup` added at the end |

Either way, a backup is saved before each update. Backups go in the `backups` folder. Anyone who opens one can read your financial data, so keep them private.

## Delete everything

This erases Inkline and all your data for good. **It can't be undone.** To keep a copy, [save a backup](#update-and-back-up) and move the file out of the `backups` folder first.

### On your computer

Open a terminal in the folder with `docker-compose.yml` and paste the whole command. It asks you to type `DELETE`, and anything else cancels. Then it deletes the app, your data, the backups and the settings file.

Windows (PowerShell):
```
if ((Read-Host "This erases Inkline, all its data and its backups. Type DELETE to go ahead") -ceq "DELETE") { docker compose down -v --rmi all; if ($?) { Remove-Item -Recurse -Force backups, .env, docker-compose.yml -ErrorAction SilentlyContinue; "Inkline is deleted." } } else { "Nothing was deleted." }
```
Mac or Linux:
```
printf "This erases Inkline, all its data and its backups. Type DELETE to go ahead: "; read answer; if [ "$answer" = "DELETE" ]; then docker compose down -v --rmi all && rm -rf backups .env docker-compose.yml && echo "Inkline is deleted."; else echo "Nothing was deleted."; fi
```

If you put the folder in OneDrive, Dropbox or iCloud, empty the trash there too.

### Online

1. Your tokens need to be in `inkline-tokens.env`. If you deleted them, [make new ones](#2-make-the-supabase-token).
2. In the `inkline-cloud` folder, run the [setup command](#5-run-the-setup-command) with ` remove --force` added at the end.
3. It asks you to type your project's name, such as `inkline-a1b2c3`. Anything else cancels.

It deletes both projects, the database, the app and its address, plus the backups and `inkline-cloud.json` in your folder.

To keep a last backup, use ` remove` without `--force`. It saves one first, and if that fails, it deletes nothing.

**Lost `inkline-cloud.json`?** Delete the two projects by hand: `inkline` in the [Supabase dashboard](https://supabase.com/dashboard) and `inkline-xxxxxx` in the [Vercel dashboard](https://vercel.com/dashboard). In each, open the project's settings and look for **Delete project**. The site asks you to confirm.

### Then close the doors

Deleting Inkline doesn't cancel anything you connected to it:

- **Access tokens:** delete them on the [Supabase](https://supabase.com/dashboard/account/tokens) and [Vercel](https://vercel.com/account/settings/tokens) token pages, then delete `inkline-tokens.env`.
- **SimpleFIN:** remove Inkline's access at [bridge.simplefin.org](https://bridge.simplefin.org/), and cancel the subscription if nothing else uses it.
- **Splitwise and Anthropic:** delete the keys you made for Inkline on their websites.

## Would you rather have an AI do it?

Point a coding agent at [DEPLOY_AGENT.md](DEPLOY_AGENT.md). You still sign up and make the tokens yourself, and you paste them into the file, never into the chat.
