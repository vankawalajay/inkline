// Account commands, for whoever runs this Inkline. There's no screen for these.
//
//   npm run users -- list
//   npm run users -- add someone@example.com
//   npm run users -- reset-password someone@example.com
//   npm run users -- turn-off-two-step someone@example.com
//
// Passwords are generated and printed once. Plain fetch, no packages: the
// Docker image doesn't carry node_modules for scripts.
import { randomBytes } from "node:crypto";

const [command, rawEmail] = process.argv.slice(2);
const email = rawEmail?.trim().toLowerCase();

function fail(message) {
  console.error(message);
  process.exit(1);
}

const url =
  process.env.SUPABASE_INTERNAL_URL ||
  (process.env.SUPABASE_PUBLIC_URL !== "same-origin" && process.env.SUPABASE_PUBLIC_URL) ||
  process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) fail("The Supabase address and SUPABASE_SERVICE_ROLE_KEY need to be set. See .env.example.");

if (!["list", "add", "reset-password", "turn-off-two-step"].includes(command) || (command !== "list" && !email)) {
  fail("Usage: users list | users add <email> | users reset-password <email> | users turn-off-two-step <email>");
}

async function api(what, path, method = "GET", body) {
  try {
    const res = await fetch(new URL(path, url), {
      method,
      // Supabase's newer secret keys go in apikey only; the older ones are tokens.
      headers: { apikey: key, ...(key.split(".").length === 3 ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json" },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const data = await res.json().catch(() => null);
    if (res.ok) return data;
    return fail(`${what}: ${data?.msg ?? data?.message ?? `error ${res.status}`}`);
  } catch (err) {
    return fail(`${what}: Supabase didn't answer (${err.cause?.code ?? err.message}).`);
  }
}

const newPassword = () => randomBytes(15).toString("base64url");
const { users } = await api("Couldn't read the accounts", "/auth/v1/admin/users?per_page=1000");

if (command === "list") {
  for (const u of users) console.log(`${u.email}  created ${u.created_at.slice(0, 10)}${u.app_metadata?.is_demo ? "  (demo)" : ""}`);
  if (users.length === 0) console.log("No accounts yet.");
} else if (command === "add") {
  // The first account belongs to whoever opens the setup screen.
  const owner = await api("Couldn't check for an owner", "/rest/v1/app_owner?select=owner_id");
  if (owner.length === 0) fail("Open Inkline in a browser and create your own account first.");
  const password = newPassword();
  await api(`Couldn't add ${email}`, "/auth/v1/admin/users", "POST", { email, password, email_confirm: true });
  console.log(`Added ${email}. Password: ${password}`);
} else {
  const user = users.find((u) => u.email === email);
  if (!user) fail(`There's no account for ${email}.`);
  if (command === "turn-off-two-step") {
    const factors = (await api("Couldn't read the authenticators", `/auth/v1/admin/users/${user.id}/factors`)) ?? [];
    for (const f of factors) await api("Couldn't turn it off", `/auth/v1/admin/users/${user.id}/factors/${f.id}`, "DELETE");
    const wasOn = factors.some((f) => f.status === "verified");
    console.log(wasOn ? `Two-step login is off for ${email}. The password is enough to sign in now.` : `Two-step login wasn't on for ${email}.`);
    process.exit(0);
  }
  const password = newPassword();
  await api("Couldn't reset the password", `/auth/v1/admin/users/${user.id}`, "PUT", { password });
  console.log(`New password for ${email}: ${password}`);
}
