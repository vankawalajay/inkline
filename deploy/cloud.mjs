#!/usr/bin/env node
// Puts Inkline on the free plans of Supabase (database and sign-in) and Vercel
// (the app), from one command. Run it again to update. Everything it makes is
// remembered in inkline-cloud.json in the folder it runs in, so a run that
// stops halfway picks up where it left off.
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes, randomInt } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";

const WORK = process.env.WORK_DIR || "/work";
const SOURCE = process.env.SOURCE_DIR || "/app/source";
const STATE_FILE = `${WORK}/inkline-cloud.json`;
const TOKENS_FILE = `${WORK}/inkline-tokens.env`;
process.env.BACKUP_DIR = `${WORK}/backups`;

const SUPABASE_API = process.env.SUPABASE_API_URL || "https://api.supabase.com";
const VERCEL_API = process.env.VERCEL_API_URL || "https://api.vercel.com";
const DEFAULT_REGION = "us-east-1";
// Supabase region -> the closest Vercel region, so every page load doesn't cross an ocean.
const VERCEL_REGION = {
  "us-east-1": "iad1", "us-east-2": "cle1", "us-west-1": "sfo1", "us-west-2": "pdx1", "ca-central-1": "yul1",
  "sa-east-1": "gru1", "eu-west-1": "dub1", "eu-west-2": "lhr1", "eu-west-3": "cdg1", "eu-north-1": "arn1",
  "eu-central-1": "fra1", "eu-central-2": "fra1", "ap-south-1": "bom1", "ap-southeast-1": "sin1",
  "ap-southeast-2": "syd1", "ap-northeast-1": "hnd1", "ap-northeast-2": "icn1", "ap-east-1": "hkg1",
};
const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

const USAGE = `Usage: docker run --rm -it -v "<this folder>:/work" ghcr.io/vankawalajay/inkline-deploy [command]

  deploy               put Inkline online, or update it (the default)
  backup               save a backup to the backups folder
  users list           who has an account
  users add <email>
  users reset-password <email>
  users turn-off-two-step <email>   for a lost phone
  setup-code           the code the first-run screen asks for
  remove               delete Inkline and its data from Supabase and Vercel, after a last backup
  remove --force       delete it without a last backup, and delete the backups here too

Both ask you to type the project's name first.

Needs inkline-tokens.env in that folder. See docs/deploy-free-cloud.md.`;

class Stop extends Error {}
const say = (message) => console.log(message);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// --- Settings and memory -----------------------------------------------------

function readTokens() {
  if (!existsSync(TOKENS_FILE)) throw new Stop(`There's no inkline-tokens.env in this folder. See docs/deploy-free-cloud.md.`);
  process.loadEnvFile(TOKENS_FILE);
  const values = process.env;
  const missing = ["SUPABASE_ACCESS_TOKEN", "VERCEL_TOKEN"].filter((name) => !values[name]?.trim());
  if (missing.length > 0) throw new Stop(`Missing from inkline-tokens.env: ${missing.join(" and ")}.`);
  const region = values.INKLINE_REGION?.trim() || DEFAULT_REGION;
  if (!VERCEL_REGION[region]) throw new Stop(`INKLINE_REGION=${region} isn't a Supabase region. Pick one of: ${Object.keys(VERCEL_REGION).join(", ")}`);
  return {
    supabase: values.SUPABASE_ACCESS_TOKEN.trim(),
    vercel: values.VERCEL_TOKEN.trim(),
    region,
    org: values.SUPABASE_ORG?.trim(),
  };
}

const loadState = () => (existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {});

function saveState(state) {
  writeFileSync(`${STATE_FILE}.new`, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
  renameSync(`${STATE_FILE}.new`, STATE_FILE);
}

function newSecrets() {
  const group = () => Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join("");
  return {
    databasePassword: randomBytes(24).toString("base64url"),
    credentialKey: randomBytes(32).toString("base64"),
    cronSecret: randomBytes(32).toString("hex"),
    setupCode: [group(), group(), group(), group()].join("-"),
  };
}

// --- The two APIs ------------------------------------------------------------

let tokens;

/** A token must never reach the screen, not even inside an error message. */
const hide = (text) => [tokens?.supabase, tokens?.vercel].filter(Boolean).reduce((t, secret) => t.replaceAll(secret, "***"), String(text));

async function call(service, method, path, body, { okStatuses = [] } = {}) {
  const [base, token] = service === "supabase" ? [SUPABASE_API, tokens.supabase] : [VERCEL_API, tokens.vercel];
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetch(base + path, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (err) {
      if (attempt < 4) { await sleep(3000 * attempt); continue; }
      throw new Stop(`Couldn't reach ${service === "supabase" ? "Supabase" : "Vercel"} (${err.cause?.code ?? err.message}). Check the internet connection and run it again.`);
    }
    const text = await res.text();
    const data = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
    if (res.ok || okStatuses.includes(res.status)) return { status: res.status, data };
    if ((res.status === 429 || res.status >= 500) && attempt < 4) { await sleep(5000 * attempt); continue; }
    if (res.status === 401 || res.status === 403) {
      const needs = service === "supabase" ? "all projects in your organization and the seven permissions" : "the scope Full Account";
      throw new Stop(`${service === "supabase" ? "Supabase" : "Vercel"} didn't accept the token in inkline-tokens.env (${res.status}). It may be wrong, expired or missing access. It needs ${needs} listed in HOWTO.md. Make a new one and try again.`);
    }
    const message = data?.message ?? data?.error?.message ?? data?.msg ?? text;
    throw new Stop(hide(`${service === "supabase" ? "Supabase" : "Vercel"} said no to ${method} ${path.split("?")[0]}: ${res.status} ${message}`));
  }
}
const supabase = (...args) => call("supabase", ...args).then((r) => r.data);
const vercel = (...args) => call("vercel", ...args).then((r) => r.data);

async function waitFor(what, check, minutes) {
  const until = Date.now() + minutes * 60_000;
  for (;;) {
    const result = await check().catch(() => false);
    if (result) return result;
    if (Date.now() > until) throw new Stop(`${what} is taking longer than ${minutes} minutes. Run the same command again later; it carries on from here.`);
    await sleep(5000);
  }
}

// --- Supabase ------------------------------------------------------------------

async function pickOrganization() {
  const orgs = await supabase("GET", "/v1/organizations");
  if (tokens.org) {
    if (!orgs.some((o) => o.slug === tokens.org)) throw new Stop(`There's no Supabase organization "${tokens.org}". Yours: ${orgs.map((o) => o.slug).join(", ")}`);
    return tokens.org;
  }
  if (orgs.length === 1) return orgs[0].slug;
  if (orgs.length === 0) throw new Stop("This Supabase account has no organization yet. Open supabase.com/dashboard once to make one, then run this again.");
  throw new Stop(`This Supabase account has several organizations. Add one of these to inkline-tokens.env as SUPABASE_ORG=...: ${orgs.map((o) => o.slug).join(", ")}`);
}

async function ensureDatabase(state) {
  if (!state.supabase?.ref) {
    const org = await pickOrganization();
    say(`Making the database in Supabase (${tokens.region})...`);
    const project = await supabase("POST", "/v1/projects", {
      name: "inkline",
      organization_slug: org,
      db_pass: state.secrets.databasePassword,
      region_selection: { type: "specific", code: tokens.region },
    }).catch((err) => {
      if (/limit|maximum|free project/i.test(err.message)) {
        throw new Stop(`${err.message}\nThe free plan allows two active projects. Pause or delete one in supabase.com/dashboard, or use another account.`);
      }
      throw err;
    });
    state.supabase = { ref: project.ref, org, region: tokens.region };
    saveState(state);
  }
  const ref = state.supabase.ref;
  say("Waiting for the database to start (usually 1 to 3 minutes)...");
  await waitFor("Starting the database", async () => {
    const project = await supabase("GET", `/v1/projects/${ref}`);
    if (project.status === "INACTIVE") throw new Stop("The Supabase project is paused. Restore it in supabase.com/dashboard, then run this again.");
    if (project.status !== "ACTIVE_HEALTHY") return false;
    const health = await supabase("GET", `/v1/projects/${ref}/health?services=auth,db,rest,pooler`);
    return health.every((s) => s.status === "ACTIVE_HEALTHY");
  }, 15);

  const keys = await supabase("GET", `/v1/projects/${ref}/api-keys?reveal=true`);
  const key = (type, legacyName) => keys.find((k) => k.type === type && k.api_key)?.api_key ?? keys.find((k) => k.name === legacyName && k.api_key)?.api_key;
  state.supabase.url = `https://${ref}.supabase.co`;
  state.supabase.publicKey = key("publishable", "anon");
  state.supabase.secretKey = key("secret", "service_role");
  if (!state.supabase.publicKey || !state.supabase.secretKey) throw new Stop("Supabase didn't return the project's API keys. Run this again in a minute.");
  saveState(state);
}

/** Through Supabase's pooler: unlike the direct address, it works without IPv6. */
async function connectDatabase(state) {
  const poolers = await supabase("GET", `/v1/projects/${state.supabase.ref}/config/database/pooler`);
  const pooler = poolers.find((p) => p.database_type === "PRIMARY") ?? poolers[0];
  if (!pooler) throw new Stop("Supabase didn't say how to reach the database. Run this again in a minute.");
  const db = await import("../docker/database.mjs");
  db.useDatabase({
    PGHOST: pooler.db_host,
    // Session mode (port 5432): one connection the whole time, which updates and backups need.
    PGPORT: String(pooler.pool_mode === "session" ? pooler.db_port : 5432),
    PGUSER: pooler.db_user,
    PGDATABASE: pooler.db_name,
    PGPASSWORD: state.secrets.databasePassword,
    PGSSLMODE: process.env.PGSSLMODE || "require",
    PGCONNECT_TIMEOUT: "15",
    schemas: ["public", "auth", "supabase_migrations"],
  });
  // A new project's pooler can take a few minutes longer than the project itself.
  await waitFor("Connecting to the database", async () => (db.ping(), true), 10);
  return db;
}

async function configureSignIn(state) {
  await supabase("PATCH", `/v1/projects/${state.supabase.ref}/config/auth`, {
    site_url: state.vercel.url,
    uri_allow_list: `${state.vercel.url}/**`,
    // The first-run screen makes the one account; nobody signs up by themselves.
    disable_signup: true,
    mailer_autoconfirm: true,
    password_min_length: 8,
    // Two-step login, for whoever turns it on in Settings.
    mfa_totp_enroll_enabled: true,
    mfa_totp_verify_enabled: true,
  });
}

// --- Vercel --------------------------------------------------------------------

async function vercelScope() {
  const { user } = await vercel("GET", "/v2/user");
  return user.defaultTeamId ? `?teamId=${user.defaultTeamId}` : "";
}

async function ensureVercelProject(state) {
  const scope = await vercelScope();
  if (!state.vercel?.projectId) {
    // Names are first come, first served across all of Vercel, and the name becomes the address.
    for (let attempt = 0; attempt < 5 && !state.vercel?.projectId; attempt++) {
      const name = `inkline-${randomBytes(3).toString("hex")}`;
      const { status, data } = await call("vercel", "POST", `/v11/projects${scope}`, { name, framework: "nextjs" }, { okStatuses: [409] });
      if (status === 409) continue;
      state.vercel = { projectId: data.id, name, scope };
      saveState(state);
    }
    if (!state.vercel?.projectId) throw new Stop("Couldn't find a free project name on Vercel. Run this again.");
  }
  const project = await vercel("GET", `/v9/projects/${state.vercel.projectId}${scope}`);
  state.vercel.orgId = project.accountId;
  // The same Node.js as the Docker image.
  await call("vercel", "PATCH", `/v9/projects/${state.vercel.projectId}${scope}`, { nodeVersion: "24.x" }, { okStatuses: [400] });
  const domains = await vercel("GET", `/v9/projects/${state.vercel.projectId}/domains${scope}`);
  const domain = domains.domains?.find((d) => d.name.endsWith(".vercel.app"))?.name ?? domains.domains?.[0]?.name ?? `${state.vercel.name}.vercel.app`;
  state.vercel.url = `${/^(localhost|127\.|host\.docker)/.test(domain) ? "http" : "https"}://${domain}`;
  saveState(state);
}

async function setAppSettings(state) {
  const values = {
    SUPABASE_PUBLIC_URL: state.supabase.url,
    SUPABASE_ANON_KEY: state.supabase.publicKey,
    SUPABASE_SERVICE_ROLE_KEY: state.supabase.secretKey,
    CREDENTIAL_ENCRYPTION_KEY: state.secrets.credentialKey,
    CRON_SECRET: state.secrets.cronSecret,
    SETUP_CODE: state.secrets.setupCode,
  };
  const body = Object.entries(values).map(([key, value]) => ({ key, value, type: key === "SUPABASE_PUBLIC_URL" ? "plain" : "sensitive", target: ["production"] }));
  const scope = state.vercel.scope ? `${state.vercel.scope}&upsert=true` : "?upsert=true";
  await vercel("POST", `/v10/projects/${state.vercel.projectId}/env${scope}`, body);
}

function deployApp(state) {
  const build = "/tmp/inkline-build";
  rmSync(build, { recursive: true, force: true });
  cpSync(SOURCE, build, { recursive: true });
  const config = JSON.parse(readFileSync(`${build}/vercel.json`, "utf8"));
  config.regions = [VERCEL_REGION[state.supabase.region]];
  writeFileSync(`${build}/vercel.json`, JSON.stringify(config, null, 2));
  mkdirSync(`${build}/.vercel`, { recursive: true });
  writeFileSync(`${build}/.vercel/project.json`, JSON.stringify({ orgId: state.vercel.orgId, projectId: state.vercel.projectId }));

  say("Uploading the app to Vercel and building it (2 to 4 minutes)...");
  const result = spawnSync("vercel", ["deploy", "--prod", "--yes", "--cwd", build], {
    env: { ...process.env, VERCEL_TOKEN: tokens.vercel, VERCEL_TELEMETRY_DISABLED: "1" },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) {
    const output = hide(`${result.stdout}\n${result.stderr}`).trim().split("\n").slice(-25).join("\n");
    throw new Stop(`Vercel couldn't build the app:\n${output}`);
  }
}

async function waitForApp(state) {
  await waitFor("The app answering", async () => {
    const res = await fetch(`${state.vercel.url}/api/health`, { signal: AbortSignal.timeout(20_000) });
    return res.ok;
  }, 5);
}

// --- Commands ------------------------------------------------------------------

async function deploy() {
  const state = loadState();
  const isUpdate = state.done === true;
  if (!state.secrets) {
    state.secrets = newSecrets();
    saveState(state);
  }
  say(isUpdate ? "Updating Inkline." : "Putting Inkline online. Everything is saved as it goes, so if anything stops you can run the same command again.");

  await ensureDatabase(state);
  const db = await connectDatabase(state);
  say("Updating the database...");
  db.migrate(); // backs up first when there's an account

  await ensureVercelProject(state);
  await configureSignIn(state);
  await setAppSettings(state);
  deployApp(state);
  say("Waiting for the app to answer...");
  await waitForApp(state);

  state.done = true;
  state.updatedAt = new Date().toISOString();
  saveState(state);
  say(`
Inkline is online: ${state.vercel.url}
${isUpdate ? "" : `
Open it and create your account. The setup code is: ${state.secrets.setupCode}
`}
Keep inkline-cloud.json private and somewhere safe. It holds the keys to your
data, and running this again needs it.`);
}

function needDeployed() {
  const state = loadState();
  if (!state.done) throw new Stop("Inkline isn't online yet from this folder. Run the deploy command first.");
  return state;
}

const commands = {
  deploy,
  backup: async () => {
    const state = needDeployed();
    (await connectDatabase(state)).backup();
  },
  users: async (args) => {
    const state = needDeployed();
    process.env.SUPABASE_PUBLIC_URL = state.supabase.url;
    process.env.SUPABASE_SERVICE_ROLE_KEY = state.supabase.secretKey;
    process.argv = [process.argv[0], "users.mjs", ...args];
    await import("../scripts/users.mjs");
  },
  "setup-code": async () => say(needDeployed().secrets.setupCode),
  remove: async (args) => {
    const state = loadState();
    if (!state.supabase?.ref && !state.vercel?.projectId) throw new Stop("Nothing to remove: there's no Inkline from this folder.");
    const name = state.vercel?.name ?? state.supabase.ref;
    const force = args.includes("--force");
    let answer = args.includes("--confirm") ? (args[args.indexOf("--confirm") + 1] ?? "") : undefined;
    if (answer === undefined) {
      if (!process.stdin.isTTY) throw new Stop(`To confirm, run: remove ${force ? "--force " : ""}--confirm ${name}`);
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const what = force
        ? "This deletes Inkline and all its data from Supabase and Vercel, and every backup in this folder.\nNo last backup is made. It can't be undone."
        : "This deletes Inkline and all its data from Supabase and Vercel.\nA last backup is saved first.";
      answer = (await rl.question(`${what} Type ${name} to go ahead: `)).trim();
      rl.close();
    }
    if (answer !== name) throw new Stop("Nothing was removed.");
    if (state.supabase?.ref && !force) {
      try {
        (await connectDatabase(state)).backup("final");
      } catch (err) {
        throw new Stop(`The last backup failed, so nothing was removed: ${err.message}\nTo delete it without a backup, run: remove --force`);
      }
    }
    if (state.vercel?.projectId) await call("vercel", "DELETE", `/v9/projects/${state.vercel.projectId}${state.vercel.scope ?? ""}`, undefined, { okStatuses: [404] });
    if (state.supabase?.ref) await call("supabase", "DELETE", `/v1/projects/${state.supabase.ref}`, undefined, { okStatuses: [404] });
    if (force) {
      rmSync(`${WORK}/backups`, { recursive: true, force: true });
      rmSync(STATE_FILE, { force: true });
      say("Removed, along with the backups. You can delete this folder now, and the two access tokens on the Supabase and Vercel websites.");
      return;
    }
    renameSync(STATE_FILE, `${STATE_FILE.slice(0, -5)}-removed-${Date.now()}.json`);
    say("Removed. The backups folder is still here.");
  },
};

const [command = "deploy", ...args] = process.argv.slice(2);
try {
  if (!Object.hasOwn(commands, command)) {
    const asked = ["help", "--help", "-h"].includes(command);
    (asked ? console.log : console.error)(USAGE);
    process.exit(asked ? 0 : 1);
  }
  tokens = readTokens();
  await commands[command](args);
} catch (err) {
  console.error(err instanceof Stop ? err.message : hide(err instanceof Error ? err.stack ?? err.message : String(err)));
  process.exit(1);
}
