# Installing Inkline for someone: instructions for AI agents

You're a coding agent, and someone has asked you to install Inkline. Follow this page. People can use the [guides in docs](docs/deploy-local.md) instead.

Inkline holds a person's financial data. Follow these rules throughout.

## Rules

1. **Never ask for a token, key or password in chat, and never print one.** The person puts tokens in a file themselves. Don't open, print or copy `inkline-tokens.env` or `inkline-cloud.json`. To check a token was filled in, use the commands below, which don't show it. The one exception is the setup code in 3B, which you pass on.
2. **Never delete data.** Don't run `docker compose down -v`, `docker volume rm`, `docker system prune` or the cloud tool's `remove` command unless the person asks for exactly that, and you've told them it deletes their data.
3. **Don't create the person's Inkline account.** They choose their own email and password, in the browser.
4. **Don't open Inkline to a network** (`INKLINE_BIND`) or forward a port unless they ask. If they do, tell them the connection isn't encrypted.
5. **Don't edit** `docker-compose.yml`, the database or the code to get past a problem. Report what failed.

## 1. Ask which install they want

Skip this if they've already said.

- **On this computer** (the default): private, nothing to sign up for, and it runs while the computer is on.
- **Free cloud:** opens from anywhere. They'll need free Supabase and Vercel accounts, and to make two access tokens.

## 2. Check Docker

Both installs need it.

```
docker info
docker compose version
```

If `docker` isn't found, ask the person to install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and open it. If it's found but `docker info` fails, Docker isn't running: ask them to open Docker Desktop, or on Linux to start the Docker service. Then check again.

## 3A. On this computer

1. **Check for an existing install:**

   ```
   docker volume ls --quiet --filter name=inkline_db-data
   ```

   If this prints anything, Inkline is or was installed here and that volume holds its data. Stop, and ask the person what they want. Don't start a second install: it would use the same data.

2. **Make a folder** for Inkline that the person will keep, such as `inkline` in their home folder. Backups are saved in it. Copy `docker-compose.yml` from this repository into it, and run every command below from there.

3. **Get the image.** Try the published one:

   ```
   docker compose pull
   ```

   If `ghcr.io/vankawalajay/inkline` can't be downloaded ("denied", "403 Forbidden", "not found", "manifest unknown") and the internet connection works, build it instead. In the folder holding this repository, run:

   ```
   docker build -t inkline:local .
   ```

   Then create a file called `.env` next to the copied `docker-compose.yml`, containing:

   ```
   INKLINE_IMAGE=inkline:local
   ```

   The build can take several minutes.

4. **Check the port.** Inkline uses 3800. This prints something if another program already uses it:

   ```
   lsof -iTCP:3800 -sTCP:LISTEN
   ```

   In PowerShell: `Get-NetTCPConnection -LocalPort 3800 -State Listen -ErrorAction SilentlyContinue`. On Linux without `lsof`: `ss -ltn "sport = :3800"`, which always prints a heading.

   If it's taken, add `INKLINE_PORT=3801` (or another free port) to `.env` next to `docker-compose.yml`, creating the file if there isn't one. Use that port below.

5. **Start it:**

   ```
   docker compose up -d
   ```

6. **Check it.** Repeat this for up to 3 minutes, until it prints `{"ok":true}`:

   ```
   curl -s http://localhost:3800/api/health
   ```

   In Windows PowerShell, use `curl.exe`. Then run `docker compose ps -a`. `db`, `auth`, `rest`, `gateway`, `app` and `worker` should be running, and `init`, `roles` and `migrate` should have exited with code 0.

If it doesn't start, run `docker compose logs migrate app auth db --tail 50` and tell the person what it says.

Go to step 4.

## 3B. Free cloud

1. **Make a folder** the person will keep, such as `inkline-cloud` in their home folder. Not inside this repository.

2. **Create `inkline-tokens.env`** in it with these two lines, left empty:

   ```
   SUPABASE_ACCESS_TOKEN=
   VERCEL_TOKEN=
   ```

3. **Ask where they live,** and add a line for the closest region from the [list in the guide](docs/deploy-free-cloud.md#2-save-them-in-a-file), such as `INKLINE_REGION=eu-west-2`. It can't be changed later.

4. **Ask the person to fill in the file themselves** and tell you when it's saved. Give them these links:
   - Supabase: <https://supabase.com/dashboard/account/tokens>. It needs all projects in their organization and the [seven permissions in HOWTO.md](HOWTO.md#2-make-the-supabase-token). Show them that list.
   - Vercel: <https://vercel.com/account/settings/tokens>. The scope has to be **Full Account**.

   They shouldn't create a project on either site. The setup tool does that.

5. **Check both are filled in,** without showing them. This should print `2`:

   ```
   grep -cE "^(SUPABASE_ACCESS_TOKEN|VERCEL_TOKEN)=[^[:space:]]" inkline-tokens.env
   ```

   In PowerShell:

   ```
   (Select-String -Path inkline-tokens.env -Pattern '^(SUPABASE_ACCESS_TOKEN|VERCEL_TOKEN)=\S').Count
   ```

6. **Get the setup tool.** Try `docker pull ghcr.io/vankawalajay/inkline-deploy`. If it can't be downloaded and the internet connection works, build it instead, in the folder holding this repository:

   ```
   docker build -f deploy/Dockerfile -t inkline-deploy .
   ```

7. **Run it** from the `inkline-cloud` folder. Leave out `-it`, which needs a real terminal:

   ```
   docker run --rm -v "${PWD}:/work" ghcr.io/vankawalajay/inkline-deploy
   ```

   If you built it in step 6:

   ```
   docker run --rm -v "${PWD}:/work" inkline-deploy
   ```

   In Git Bash on Windows, put `MSYS_NO_PATHCONV=1` in front. It takes about 5 minutes, so allow at least 15 before giving up. If it stops partway, run the same command again: it carries on from where it stopped. If the same error comes back, tell the person what it says.

8. The last lines give the address and a **setup code**. Pass both on. The code only works until the first account is made.

## 4. Hand over

Tell the person, in plain words:

- **The address to open.** For an install on this computer: `http://localhost:3800`, or the port you chose.
- **What to do first:** create their account, or choose **Try the demo first**. Sign-up closes for good once the account exists, so they should keep the password somewhere safe. For a cloud install, do this right away, using the setup code, then turn on **Two-step login** in Settings.
- **Where the folder is,** and to keep it. It holds their backups. For a cloud install, it also holds `inkline-cloud.json`, which is private and needed for updates.
- **Bank syncing is next:** Settings → API credentials, following the [connections guide](docs/connections.md). They paste keys into Inkline themselves, never into this chat.
- **For an install on this computer:** it runs while Docker is running. To start it with the computer, they turn on "Start Docker Desktop when you sign in" in Docker Desktop's settings. Also, `docker compose down` followed by `-v` would delete everything.
- **If you built the image:** where the repository folder is, and that updating means getting the new code and building again, not `docker compose pull`.

## Later: updates and other jobs

| Job | On this computer | Free cloud |
|---|---|---|
| Update | `docker compose pull`, then `docker compose up -d` | the command from step 7, with `--pull always` after `docker run` |
| Update a version you built | get the new code, build again, then `docker compose up -d` | get the new code, build again, then run step 7 |
| Back up now | `docker compose exec -T worker inkline backup` | add `backup` to the end of the command from step 7 |
| Lost phone (two-step login) | the person runs `docker compose exec worker inkline users turn-off-two-step <email>` | the person adds `users turn-off-two-step <email>` to the same command |
| Forgotten password | the person runs `docker compose exec worker inkline users reset-password <email>` | the person adds `users reset-password <email>` to the same command |

A backup is saved before every update. Resetting a password prints the new one, so ask the person to run it in their own terminal.
