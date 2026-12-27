# Security

Inkline holds people's financial data, so security reports are very welcome.

## Reporting a problem

Please **don't open a public issue.** Use GitHub's private reporting instead: on this repository, open the **Security** tab and choose **Report a vulnerability**. Only the maintainer can see the report.

Include what you found, how to reproduce it, and what someone could do with it. You'll get a reply within a week. Once it's fixed, you'll be credited in the release notes if you'd like to be.

## What's in scope

- The Inkline app, and the database rules that keep each account's data private
- The local install (`docker-compose.yml` and `docker/`)
- The free-cloud setup tool (`deploy/`)

Problems in Supabase, Vercel, SimpleFIN, Splitwise, Anthropic or Alpha Vantage themselves belong with those projects.

## Supported versions

Fixes go into the latest release. Update to it with the steps in the install guides.
