# Put Inkline online for free (Supabase + Vercel)

Inkline runs on the free plans of [Supabase](https://supabase.com) (database and sign-in) and [Vercel](https://vercel.com) (the app). Neither needs a credit card. One command sets everything up, and the same command updates it later. You need [Docker](https://www.docker.com/products/docker-desktop/) on your computer to run that command.

For a slower walkthrough, including what to pick on each screen, see [HOWTO.md](../HOWTO.md#b-online-for-free). You don't create a project on either site: the command does.

## 1. Make two access tokens

1. **Supabase:** sign up at supabase.com, then open [Account → Access Tokens](https://supabase.com/dashboard/account/tokens) and generate a new token. Give it all projects in your organization and [these seven permissions](../HOWTO.md#2-make-the-supabase-token).
2. **Vercel:** sign up at vercel.com (the Hobby plan), then open [Account Settings → Tokens](https://vercel.com/account/settings/tokens) and create a token with the scope **Full Account**.

Treat both like passwords. Inkline doesn't use them to run, so you can delete them after setup and make new ones for the next update.

## 2. Save them in a file

Make a folder, for example `inkline-cloud`, and in it a file called `inkline-tokens.env` ([a command that makes it for you](../HOWTO.md#4-save-both-tokens-in-a-file)):

```
SUPABASE_ACCESS_TOKEN=paste the Supabase token here
VERCEL_TOKEN=paste the Vercel token here
```

Optional lines:

| Line | What it does |
|---|---|
| `INKLINE_REGION=eu-west-2` | Where your data is kept. The default is `us-east-1` (Virginia). Pick the one nearest you: `us-west-1`, `us-west-2`, `us-east-2`, `ca-central-1`, `sa-east-1`, `eu-west-1`, `eu-west-2`, `eu-west-3`, `eu-central-1`, `eu-central-2`, `eu-north-1`, `ap-south-1`, `ap-southeast-1`, `ap-southeast-2`, `ap-northeast-1`, `ap-northeast-2` or `ap-east-1`. It can't be changed later. |
| `SUPABASE_ORG=...` | Only needed if your Supabase account has more than one organization. The command tells you the names. |

## 3. Run it

Open a terminal in that folder.

**Windows (PowerShell):**
```
docker run --rm -it -v "${PWD}:/work" ghcr.io/vankawalajay/inkline-deploy
```

**Mac or Linux:**
```
docker run --rm -it -v "$PWD:/work" ghcr.io/vankawalajay/inkline-deploy
```

It takes about 5 minutes. At the end it prints your Inkline's address and a **setup code**. Open the address, enter the code, and create your account.

If it stops partway (a dropped connection, a closed laptop), run the same command again. It carries on from where it stopped.

It also writes `inkline-cloud.json` to the folder. **Keep that file private and don't lose it.** It holds the keys to your data, and updates need it.

### Or build the tool from a downloaded copy

You can build the setup tool yourself instead of downloading it. You'll need this if you've changed the code, because the tool puts online the copy of Inkline that's inside it.

1. Download this repository (on GitHub, **Code → Download ZIP**) and unzip it, or clone it with git.
2. Open a terminal in that folder and run:

   ```
   docker build -f deploy/Dockerfile -t inkline-deploy .
   ```

3. Go back to your `inkline-cloud` folder (keep your tokens there, not in the downloaded copy), and run the command from step 3 with `inkline-deploy` in place of `ghcr.io/vankawalajay/inkline-deploy`.

To update, download the new code, build it again, and run the same command. Leave out `--pull always`.

## Update

Run the same command with `--pull always` added after `docker run`. It saves a backup to the `backups` folder first, then updates the database and the app.

## Other commands

Add the command after the image name, for example `... ghcr.io/vankawalajay/inkline-deploy backup`.

| Command | What it does |
|---|---|
| `backup` | Saves a backup to the `backups` folder |
| `users reset-password <email>` | Makes a new password |
| `users turn-off-two-step <email>` | Lets someone who lost their phone sign in with just their password |
| `users add <email>` | Adds an account |
| `users list` | Lists the accounts |
| `setup-code` | Shows the setup code again |
| `remove` | Deletes Inkline from Supabase and Vercel, after a last backup |
| `remove --force` | Deletes it without a last backup, and deletes the backups in your folder too. [What to know first](../HOWTO.md#delete-everything) |

## What the free plans mean for you

- **No automatic backups.** Supabase's free plan doesn't keep backups for you. Your backups are the ones this tool saves to your computer: before every update, and whenever you run `backup`. Run it now and then, and keep the files somewhere safe. Anyone who opens one can read your financial data.
- **Pausing.** Supabase pauses free projects that get little activity for 7 days. Inkline's daily syncs count as activity. If it does get paused, restore it in the Supabase dashboard.
- **Personal use.** Vercel's free (Hobby) plan is for personal, non-commercial projects.
- **Limits.** Two free Supabase projects per account. Inkline uses one.
