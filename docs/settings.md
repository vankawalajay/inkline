# Settings outside the app

Most settings are inside Inkline, under **Settings**: categories, accounts, connections, time zone and family remittances. This page covers the few that are set where Inkline runs. You don't need any of them for a normal install.

## On your own computer

Put these in a file called `.env` next to `docker-compose.yml`, then run `docker compose up -d`.

| Setting | Default | What it does |
|---|---|---|
| `INKLINE_PORT` | `3800` | The port Inkline opens on |
| `INKLINE_BIND` | `127.0.0.1` | Who can open it. `127.0.0.1` is this computer only; `0.0.0.0` is every device on your network. [Read this first](deploy-local.md#open-it-from-your-phone). |
| `INKLINE_IMAGE` | the published image | Which build to run, such as one you [built yourself](deploy-local.md#or-build-it-from-a-downloaded-copy) |
| `ANTHROPIC_MODEL` | `claude-sonnet-5` | The Claude model behind the digests. Prices differ by model. |

Passwords and keys are made on the first start and kept in Docker volumes, so there's nothing to set.

## In the free cloud

Put these in `inkline-tokens.env`, then run the setup command.

| Setting | Default | What it does |
|---|---|---|
| `SUPABASE_ACCESS_TOKEN` | needed | Lets the tool set up your Supabase project |
| `VERCEL_TOKEN` | needed | Lets the tool set up your Vercel project |
| `INKLINE_REGION` | `us-east-1` | Where your data is kept. It can't be changed later. |
| `SUPABASE_ORG` | none | Only needed if your Supabase account has several organizations |

To use a different Claude model, add `ANTHROPIC_MODEL` to the project's environment variables in Vercel, then run the setup command again.

## Running the code directly

For development without the ready-made installs, copy `.env.example` to `.env.local`. Every setting is explained in that file.
