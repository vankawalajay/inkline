// Makes every secret and settings file a local install needs, so nobody has to.
// secrets.json is written once; everything else is derived from it on each
// start, so a newer image can change a settings file without losing a key.
import { chmodSync, chownSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createPrivateKey, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from "node:crypto";

export const SERVICES_DIR = process.env.SERVICES_DIR || "/config/services";
export const APP_DIR = process.env.APP_DIR || "/config/app";
export const BACKUP_DIR = process.env.BACKUP_DIR || "/backups";
export const DATABASE = "inkline";

const APP_USER = 1000; // "node" in the image
const TWENTY_YEARS = 20 * 365 * 24 * 3600;
// No 0/O or 1/I/L: people type this one.
const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

const base64url = (value) => Buffer.from(value).toString("base64url");
const password = () => randomBytes(32).toString("base64url");

function setupCode() {
  const group = () => Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join("");
  return [group(), group(), group(), group()].join("-");
}

function newSecrets() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return {
    databasePassword: password(),
    authPassword: password(),
    apiPassword: password(),
    jwtSecret: password(),
    signingKey: { ...privateKey.export({ format: "jwk" }), kid: randomUUID(), alg: "ES256", use: "sig" },
    credentialKey: randomBytes(32).toString("base64"),
    cronSecret: randomBytes(32).toString("hex"),
    setupCode: setupCode(),
  };
}

/** A key for the data service: "anon" for browsers, "service_role" for the server. */
function apiKey(role, jwk) {
  const now = Math.floor(Date.now() / 1000);
  const head = base64url(JSON.stringify({ alg: "ES256", typ: "JWT", kid: jwk.kid }));
  const body = base64url(JSON.stringify({ iss: "inkline", role, iat: now, exp: now + TWENTY_YEARS }));
  const key = createPrivateKey({ key: jwk, format: "jwk" });
  return `${head}.${body}.${sign("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

/** Written in full or not at all, so a crash can't leave half a file. */
function write(path, text) {
  writeFileSync(`${path}.new`, text);
  chmodSync(`${path}.new`, 0o444);
  renameSync(`${path}.new`, path);
}

const envFile = (values) => Object.entries(values).map(([k, v]) => `${k}='${v}'`).join("\n") + "\n";

export function readSecrets() {
  return JSON.parse(readFileSync(`${SERVICES_DIR}/secrets.json`, "utf8"));
}

export function writeConfig() {
  for (const dir of [SERVICES_DIR, APP_DIR, BACKUP_DIR]) mkdirSync(dir, { recursive: true });

  const isNew = !existsSync(`${SERVICES_DIR}/secrets.json`);
  if (isNew) {
    const secrets = newSecrets();
    secrets.anonKey = apiKey("anon", secrets.signingKey);
    secrets.serviceRoleKey = apiKey("service_role", secrets.signingKey);
    write(`${SERVICES_DIR}/secrets.json`, JSON.stringify(secrets, null, 2));
  }
  const s = readSecrets();
  // The same key minus its private part (d), for checking tokens.
  const publicKey = { ...s.signingKey };
  delete publicKey.d;
  const address = `http://localhost:${process.env.INKLINE_PORT || 3800}`;

  write(`${SERVICES_DIR}/db-password`, s.databasePassword);
  write(`${SERVICES_DIR}/jwks.json`, JSON.stringify({ keys: [{ ...publicKey, key_ops: ["verify"] }] }));

  write(
    `${SERVICES_DIR}/auth.env`,
    envFile({
      GOTRUE_API_HOST: "0.0.0.0",
      GOTRUE_API_PORT: 9999,
      API_EXTERNAL_URL: `${address}/auth/v1`,
      GOTRUE_SITE_URL: address,
      GOTRUE_DB_DRIVER: "postgres",
      GOTRUE_DB_DATABASE_URL: `postgres://supabase_auth_admin:${s.authPassword}@db:5432/${DATABASE}`,
      GOTRUE_JWT_SECRET: s.jwtSecret,
      GOTRUE_JWT_KEYS: JSON.stringify([{ ...s.signingKey, key_ops: ["sign", "verify"] }]),
      GOTRUE_JWT_EXP: 3600,
      GOTRUE_JWT_AUD: "authenticated",
      GOTRUE_JWT_DEFAULT_GROUP_NAME: "authenticated",
      GOTRUE_JWT_ADMIN_ROLES: "service_role",
      // The setup screen makes the one account; nobody signs up by themselves.
      GOTRUE_DISABLE_SIGNUP: true,
      GOTRUE_EXTERNAL_EMAIL_ENABLED: true,
      // There's no mail server, so nothing can wait for a confirmation email.
      GOTRUE_MAILER_AUTOCONFIRM: true,
      GOTRUE_PASSWORD_MIN_LENGTH: 8,
      // Two-step login, for whoever turns it on in Settings.
      GOTRUE_MFA_TOTP_ENROLL_ENABLED: true,
      GOTRUE_MFA_TOTP_VERIFY_ENABLED: true,
      // Slows down password guessing.
      GOTRUE_RATE_LIMIT_HEADER: "X-Forwarded-For",
      GOTRUE_RATE_LIMIT_VERIFY: 360,
      GOTRUE_LOG_LEVEL: "warn",
    }),
  );

  write(
    `${SERVICES_DIR}/postgrest.conf`,
    [
      `db-uri = "postgres://authenticator:${s.apiPassword}@db:5432/${DATABASE}"`,
      `db-schemas = "public"`,
      `db-anon-role = "anon"`,
      `jwt-secret = "@${SERVICES_DIR}/jwks.json"`,
      `server-host = "0.0.0.0"`,
      `server-port = 3000`,
      `admin-server-port = 3001`,
      `log-level = "error"`,
      "",
    ].join("\n"),
  );

  // One address for the app and Supabase, so the browser only ever needs that one.
  write(
    `${SERVICES_DIR}/Caddyfile`,
    `{
	admin off
	auto_https off
	persist_config off
}
:3800 {
	handle_path /auth/v1/* {
		reverse_proxy auth:9999
	}
	handle_path /rest/v1/* {
		reverse_proxy rest:3000
	}
	handle {
		reverse_proxy app:3800
	}
}
`,
  );

  write(
    `${APP_DIR}/app.env`,
    envFile({
      SUPABASE_PUBLIC_URL: "same-origin",
      SUPABASE_INTERNAL_URL: "http://gateway:3800",
      SUPABASE_ANON_KEY: s.anonKey,
      SUPABASE_SERVICE_ROLE_KEY: s.serviceRoleKey,
      CREDENTIAL_ENCRYPTION_KEY: s.credentialKey,
      CRON_SECRET: s.cronSecret,
      SETUP_CODE: s.setupCode,
    }),
  );

  // On Linux, Docker makes this folder for root. Not every file system has
  // owners (Windows and Mac folders don't need this).
  try {
    chownSync(BACKUP_DIR, APP_USER, APP_USER);
  } catch {}

  console.log(isNew ? "Made this install's keys." : "Keys are already there.");
}
