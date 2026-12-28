# Run Inkline on your own computer

Everything stays on your machine. You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Windows or Mac) or Docker Engine (Linux), and about 1 GB of free memory.

## Install

1. Install Docker Desktop and open it.
2. Make a folder called `inkline` and save [`docker-compose.yml`](../docker-compose.yml) in it.
3. Open a terminal in that folder and run:

   ```
   docker compose up -d
   ```

4. Open <http://localhost:3800>.

The first start downloads what it needs, so it takes a few minutes. After that it takes seconds. You'll be asked to create your account, or you can try the demo first. The demo is made-up data, and it's deleted when you create your account.

There's nothing to fill in. Bank syncing, Splitwise, Claude and price history are all optional, and you add their keys inside Inkline under **Settings**.

To have Inkline start with your computer, turn on "Start Docker Desktop when you sign in" in Docker Desktop's settings.

### Or build it from a downloaded copy

You can build Inkline yourself instead of downloading the ready-made version. You'll need this if you've changed the code.

1. Download this repository (on GitHub, **Code → Download ZIP**) and unzip it, or clone it with git.
2. Open a terminal in that folder and run:

   ```
   docker build -t inkline:dev .
   ```

3. In the folder with `docker-compose.yml`, make a file called `.env` containing:

   ```
   INKLINE_IMAGE=inkline:dev
   ```

4. Run `docker compose up -d`.

To update a version you built, download the new code, run the build command again, then run `docker compose up -d`.

## Everyday commands

Run these in the folder with `docker-compose.yml`.

| To | Run |
|---|---|
| Stop | `docker compose down` |
| Start | `docker compose up -d` |
| Update | `docker compose pull`, then `docker compose up -d` |
| Save a backup now | `docker compose exec worker inkline backup` |
| List backups | `docker compose exec worker inkline backups` |
| Go back to a backup | `docker compose exec worker inkline restore <file>` |
| Reset a forgotten password | `docker compose exec worker inkline users reset-password <email>` |
| Turn off two-step login after losing a phone | `docker compose exec worker inkline users turn-off-two-step <email>` |

> **Don't add `-v` to `docker compose down`.** That deletes your data.

Accounts sync three times a day. If the computer was off or asleep at those times, Inkline catches up once when it's back on.

## Backups

Inkline saves a backup to the `backups` folder every day while it's running, and one more before each update. It keeps the last 14 daily ones.

- **Keep a copy somewhere else.** If the computer is lost, the folder goes with it. You can put the whole `inkline` folder inside OneDrive, Dropbox or iCloud Drive.
- **Treat the files as private.** Anyone who opens one can read your financial data.
- **On a new computer,** install Inkline but don't create an account. Copy your file into the new `backups` folder, restore it, and sign in with your usual email and password. Keys you saved in Settings can't be read on another computer, so you'll enter those again.

## Optional settings

Put these in a file called `.env` next to `docker-compose.yml`, then run `docker compose up -d`.

| Setting | What it does |
|---|---|
| `INKLINE_PORT=3801` | Uses another port, if 3800 is taken |
| `INKLINE_BIND=0.0.0.0` | Lets other devices on your network open Inkline |
| `ANTHROPIC_MODEL=...` | Uses a different Claude model |

### Open it from your phone

The safest way is [Tailscale](https://tailscale.com), which is free for personal use and works away from home too. Install it on the computer and the phone, then run `tailscale serve --bg 3800` on the computer. It prints a private `https://` address that only your own devices can open.

`INKLINE_BIND=0.0.0.0` also works at home, at `http://<your computer's address>:3800`. That connection isn't encrypted, so only use it on a network you trust. Never forward the port on your router. If you turn this on before creating your account, Inkline asks for a setup code:

```
docker compose exec worker inkline setup-code
```

## If something goes wrong

**It won't start, or stops after an update.** See what happened:

```
docker compose logs migrate app
```

A failed update is undone by itself, and your data stays as it was before it.

**"The database was made by a newer Inkline than this one."** You went back to an older version. Run the update commands above. To stay on the older version instead, restore the `before-update` backup:

```
docker compose run --rm --no-deps worker inkline restore <file>
docker compose up -d
```

**Port 3800 is already in use.** Set `INKLINE_PORT` as shown above.

## Remove Inkline

`docker compose down -v` deletes Inkline and all its data, except the `backups` folder. **It doesn't ask first.** For a command that does, and that deletes the backups too, see [Delete everything](../HOWTO.md#delete-everything).
