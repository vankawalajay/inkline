#!/usr/bin/env node
// Every job in a local install, in one command. docker-compose.yml runs the
// first group; people run the second:  docker compose exec worker inkline <command>
import { APP_DIR, readSecrets, writeConfig } from "./config.mjs";

const USAGE = `Usage: docker compose exec worker inkline <command>

  backup                          save a backup now
  backups                         list the backups
  restore <file>                  go back to a backup
  users list                      who has an account
  users add <email>               add someone, with a generated password
  users reset-password <email>    make a new password
  users turn-off-two-step <email> sign in without a code, for a lost phone
  setup-code                      the code the first-run screen asks for`;

const [command, ...args] = process.argv.slice(2);
const loadAppSettings = () => process.loadEnvFile(`${APP_DIR}/app.env`);

/** Is this install only reachable from the computer it runs on? */
function isLocalOnly() {
  const address = process.env.INKLINE_BIND || "127.0.0.1";
  return address === "localhost" || address === "::1" || address === "[::1]" || /^127\./.test(address);
}

const commands = {
  // --- Run by docker-compose.yml ---
  init: () => writeConfig(),
  roles: async () => (await import("./database.mjs")).ensureRoles(),
  migrate: async () => (await import("./database.mjs")).migrate(),
  serve: async () => {
    loadAppSettings();
    if (isLocalOnly()) {
      delete process.env.SETUP_CODE;
      process.env.ALLOW_SETUP_WITHOUT_CODE = "true";
    }
    await import("../server.js");
  },
  worker: async () => {
    loadAppSettings();
    const { dailyBackup } = await import("./database.mjs");
    (await import("./scheduler.mjs")).start({ hourly: dailyBackup });
  },

  // --- Run by people ---
  backup: async () => void (await import("./database.mjs")).backup(),
  backups: async () => {
    const all = (await import("./database.mjs")).listBackups();
    if (all.length === 0) console.log("No backups yet.");
    for (const b of all) console.log(`${b.name}  ${(b.size / 1024 / 1024).toFixed(1)} MB`);
  },
  restore: async () => {
    if (!args[0]) throw new Error("Which one? inkline restore <file>. To see what's there: inkline backups");
    (await import("./database.mjs")).restore(args[0]);
  },
  users: async () => {
    loadAppSettings();
    process.argv.splice(2, 1); // users.mjs reads its own command from here
    await import("../scripts/users.mjs");
  },
  "setup-code": () => console.log(isLocalOnly() ? "No code needed: only this computer can open Inkline." : readSecrets().setupCode),
};

try {
  if (!Object.hasOwn(commands, command ?? "")) {
    console.error(USAGE);
    process.exit(1);
  }
  await commands[command]();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
