// Database work: roles, updates, backups and restores. For a local install by
// default; the cloud deploy tool points it at Supabase with useDatabase().
import { spawnSync } from "node:child_process";
import { createDecipheriv } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { BACKUP_DIR, DATABASE, readSecrets } from "./config.mjs";

const MIGRATIONS_DIR = process.env.MIGRATIONS_DIR || "/app/migrations";
const KEEP = { daily: 14, "before-update": 5, "before-restore": 5 };
const RESTORING = `${DATABASE}_restore`;
const REPLACED = `${DATABASE}_replaced`;

let target = null;

/** Work on another database than the local install's: libpq settings (PGHOST, PGUSER, ...), and which schemas a backup holds. */
export function useDatabase({ schemas, ...settings }) {
  target = { settings, schemas };
}

function connection(database) {
  if (target) return { ...target.settings, ...(database ? { PGDATABASE: database } : {}) };
  return { PGHOST: "db", PGUSER: "postgres", PGPASSWORD: readSecrets().databasePassword, PGDATABASE: database ?? DATABASE };
}

function run(command, args, { input, database } = {}) {
  const env = { ...process.env, ...connection(database) };
  const result = spawnSync(command, args, { env, input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || `${command} failed`);
  return result.stdout.trim();
}

const PSQL = ["-X", "-q", "-v", "ON_ERROR_STOP=1"];
const sql = (text, database) => run("psql", [...PSQL, "-At"], { input: text, database });
const lines = (text) => text.split("\n").filter(Boolean);

/** The database roles Supabase's services expect. Safe to repeat. */
export function ensureRoles() {
  const { authPassword, apiPassword } = readSecrets();
  sql(`
    do $$
    declare r text;
    begin
      foreach r in array array['anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin'] loop
        if not exists (select from pg_roles where rolname = r) then execute format('create role %I', r); end if;
      end loop;
    end $$;
    alter role anon nologin noinherit;
    alter role authenticated nologin noinherit;
    alter role service_role nologin noinherit bypassrls;
    alter role authenticator login noinherit password '${apiPassword}';
    alter role supabase_auth_admin login noinherit password '${authPassword}';
    alter role supabase_auth_admin set search_path = auth;
    grant anon, authenticated, service_role to authenticator;
    create schema if not exists auth authorization supabase_auth_admin;
    grant usage on schema auth to anon, authenticated, service_role;
    grant create on database ${DATABASE} to supabase_auth_admin;
  `);
  console.log("Database roles are ready.");
}

const shipped = () => readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
const versionOf = (file) => file.split("_")[0];

/** Throws when the database can't be reached. */
export function ping() {
  sql("select 1");
}

const hasOwner = () => sql("select to_regclass('public.app_owner') is not null") === "t" && sql("select count(*) from app_owner") !== "0";

/** Applies the database changes this version brings, after a backup. */
export function migrate() {
  // The same table the Supabase tools use, so the data can move to or from Supabase.
  sql(`
    create schema if not exists supabase_migrations;
    create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);
  `);
  const applied = new Set(lines(sql("select version from supabase_migrations.schema_migrations")));
  const files = shipped();
  const known = new Set(files.map(versionOf));
  if ([...applied].some((v) => !known.has(v))) {
    throw new Error("The database was made by a newer Inkline than this one. Update Inkline, or restore an older backup.");
  }

  const pending = files.filter((f) => !applied.has(versionOf(f)));
  if (pending.length === 0) return console.log("The database is up to date.");
  if (hasOwner()) backup("before-update");

  for (const file of pending) {
    const version = versionOf(file);
    const name = file.slice(version.length + 1, -".sql".length);
    try {
      // One transaction each: a change that fails leaves nothing behind.
      run("psql", [
        ...PSQL,
        "-1",
        "-f",
        join(MIGRATIONS_DIR, file),
        "-c",
        `insert into supabase_migrations.schema_migrations (version, name) values ('${version}', '${name}')`,
      ]);
    } catch (err) {
      throw new Error(`Database change ${file} failed, and was undone:\n${err.message}`);
    }
  }
  // Tells the data service to look at the tables again.
  sql("notify pgrst, 'reload schema'");
  console.log(`Applied ${pending.length} database change${pending.length === 1 ? "" : "s"}.`);
}

export function listBackups() {
  if (!existsSync(BACKUP_DIR)) return [];
  return readdirSync(BACKUP_DIR)
    .filter((f) => f.endsWith(".dump"))
    .map((name) => ({ name, ...(({ mtimeMs, size }) => ({ time: mtimeMs, size }))(statSync(join(BACKUP_DIR, name))) }))
    .sort((a, b) => b.time - a.time);
}

/** Saves the whole database to one file. Kinds in KEEP have their oldest files removed. */
export function backup(kind = "manual") {
  const stamp = new Date().toISOString().slice(0, 19).replace("T", "_").replaceAll(":", "");
  const name = `inkline-${kind}-${stamp}.dump`;
  const path = join(BACKUP_DIR, name);
  mkdirSync(BACKUP_DIR, { recursive: true });
  try {
    // A hosted database also holds the provider's own schemas, which aren't ours to copy.
    const only = (target?.schemas ?? []).map((s) => `--schema=${s}`);
    run("pg_dump", ["--format=custom", ...only, "--file", `${path}.partial`]);
    renameSync(`${path}.partial`, path);
  } catch (err) {
    rmSync(`${path}.partial`, { force: true });
    throw new Error(`The backup failed: ${err.message}`);
  }
  if (KEEP[kind]) {
    const old = listBackups().filter((b) => b.name.startsWith(`inkline-${kind}-`)).slice(KEEP[kind]);
    for (const b of old) rmSync(join(BACKUP_DIR, b.name));
  }
  console.log(`Saved backups/${name}`);
  return name;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Once a day, and not before there's an account worth saving. */
export function dailyBackup() {
  const latest = listBackups().find((b) => b.name.startsWith("inkline-daily-"));
  // An hour's slack, so the time of day doesn't creep forward.
  if (latest && Date.now() - latest.time < DAY_MS - 60 * 60 * 1000) return;
  if (hasOwner()) backup("daily");
}

/** Can this install read a saved key? The format is the one in src/lib/crypto.ts. */
function isReadable(ciphertext) {
  const data = Buffer.from(ciphertext, "base64");
  try {
    const decipher = createDecipheriv("aes-256-gcm", Buffer.from(readSecrets().credentialKey, "base64"), data.subarray(0, 12));
    decipher.setAuthTag(data.subarray(-16));
    decipher.update(data.subarray(12, -16));
    decipher.final();
    return true;
  } catch {
    return false;
  }
}

/** Keys saved on another computer can't be read here. Better to ask for them again than to fail every sync. */
function dropUnreadableKeys() {
  const rows = lines(sql("select id, provider, ciphertext from user_credentials")).map((l) => l.split("|"));
  const unreadable = rows.filter(([, , ciphertext]) => !isReadable(ciphertext));
  if (unreadable.length === 0) return;
  sql(`delete from user_credentials where id in (${unreadable.map(([id]) => `'${id}'`).join(", ")})`);
  const names = [...new Set(unreadable.map(([, provider]) => provider))].join(", ");
  console.log(`This backup is from another computer, so enter these keys again in Settings: ${names}`);
}

const authVersion = () => sql("select max(version) from auth.schema_migrations");

/** The database changes a backup already has; none when the file can't be read. */
function versionsIn(path) {
  try {
    return lines(run("pg_restore", ["--data-only", "--schema=supabase_migrations", "--table=schema_migrations", "--file=-", path]))
      .map((l) => l.split("\t")[0])
      .filter((v) => /^\d{14}$/.test(v));
  } catch {
    return [];
  }
}

/** Swaps the whole database for a backup. The current one is backed up first, and only goes once the other has loaded. */
export function restore(file) {
  const path = join(BACKUP_DIR, basename(file));
  if (!existsSync(path)) {
    throw new Error(`There's no ${basename(file)} in the backups folder. To see what's there: inkline backups`);
  }
  const inBackup = versionsIn(path);
  if (inBackup.length === 0) throw new Error(`${basename(file)} isn't an Inkline backup, or it's damaged.`);
  const known = new Set(shipped().map(versionOf));
  if (inBackup.some((v) => !known.has(v))) throw new Error("That backup was made by a newer Inkline than this one. Update Inkline first.");

  backup("before-restore");
  const authBefore = authVersion();

  sql(`drop database if exists ${RESTORING} with (force)`, "postgres");
  sql(`create database ${RESTORING}`, "postgres");
  try {
    run("pg_restore", ["--exit-on-error", "--single-transaction", `--dbname=${RESTORING}`, path]);
  } catch (err) {
    sql(`drop database if exists ${RESTORING} with (force)`, "postgres");
    throw new Error(`The backup couldn't be loaded, so nothing was changed: ${err.message}`);
  }

  // Closed first, or a service reconnecting at the wrong moment blocks the swap.
  sql(`drop database if exists ${REPLACED} with (force)`, "postgres");
  sql(`alter database ${DATABASE} with allow_connections false`, "postgres");
  try {
    sql(
      `select pg_terminate_backend(pid) from pg_stat_activity where datname = '${DATABASE}';
       alter database ${DATABASE} rename to ${REPLACED};
       alter database ${RESTORING} rename to ${DATABASE};`,
      "postgres",
    );
  } catch (err) {
    const names = lines(sql("select datname from pg_database", "postgres"));
    if (!names.includes(DATABASE)) sql(`alter database ${REPLACED} rename to ${DATABASE}`, "postgres");
    sql(`alter database ${DATABASE} with allow_connections true`, "postgres");
    throw new Error(`The swap failed, so your data is as it was: ${err.message}`);
  }
  sql(`drop database ${REPLACED} with (force)`, "postgres");

  ensureRoles();
  migrate();
  dropUnreadableKeys();
  console.log(`Restored ${basename(file)}.`);
  if (authVersion() !== authBefore) console.log("One more step, because that backup is from an older version: docker compose restart auth");
}
