# Contributing

Thanks for helping. Bug reports, ideas and code are all welcome.

## Before you start

- **Bugs:** open an issue with what you did, what you expected, and what happened. Leave out real financial data. The built-in demo is a good place to reproduce problems.
- **New features:** open an issue first to talk it through, so your time isn't wasted on something that doesn't fit. [What Inkline doesn't do](README.md#what-inkline-doesnt-do) covers some features that are out of scope on purpose.
- **Security problems:** don't open an issue. See [SECURITY.md](SECURITY.md).

## The contributor agreement

Before a pull request can be merged, you sign the [contributor agreement](CLA.md). A bot asks you in the pull request, and it takes one click. You keep the copyright to your work. The agreement lets the project keep offering Inkline under the AGPL, or under other terms later, without having to track down every contributor.

## Working on the code

You need Node.js 24 and Docker.

1. Fork and clone the repository.
2. Run `npm ci`.
3. Run Inkline from your copy. Build the image with `docker build -t inkline:dev .`, then follow [Run Inkline on your own computer](docs/deploy-local.md) with `INKLINE_IMAGE=inkline:dev` in the `.env` file.
4. Before you open a pull request, run `npm run typecheck` and `npm run lint`.
5. If you changed the database, the Docker setup or an endpoint, also run `.github/smoke-test.sh inkline:dev`. It starts a separate fresh install, checks it and removes it again. On Windows, use Git Bash.

Some things to know:

- The app uses Next.js 16, which differs from older versions. The docs for the installed version are in `node_modules/next/dist/docs/`.
- Database changes go in a new file in `supabase/migrations/`. Never edit a migration that has already been released.
- Every table holding user data needs row-level security that limits rows to their owner, plus the `second_step` policy from `20261227000000_two_step_login.sql`. The smoke test checks both.
- Keep on-screen text short and plain.

## Pull requests

Keep each one to a single change, explain what it does and why, and include screenshots for anything you can see. Use the demo's made-up data in screenshots, never your own.
