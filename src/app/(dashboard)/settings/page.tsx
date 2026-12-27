import { createClient } from "@/lib/supabase/server";
import { listConfiguredProviders, type CredentialProvider } from "@/lib/credentials";
import { Card } from "@/components/ui/card";
import { CredentialField, SimpleFinCredentialField } from "@/components/credential-form";
import { AccountsManager } from "@/components/accounts-manager";
import { CategoriesManager, type CategoryRow } from "@/components/categories-manager";
import { PageActions } from "@/components/page-actions";
import { ConnectionsStatus } from "@/components/connections-status";
import { PreferencesForm } from "@/components/preferences-form";
import { TwoStepLogin } from "@/components/two-step-login";
import { getUserSettings } from "@/lib/user-settings";

const SIMPLEFIN_STEPS = [
  "Go to bridge.simplefin.org and create an account — it's a small paid subscription; SimpleFIN doesn't offer a free tier.",
  "Connect your bank, card, and investment accounts through their institution search.",
  "Under “Connect an app,” generate a new setup token for Inkline.",
  "Paste that setup token below and click Connect.",
];
const SIMPLEFIN_NOTE = "A setup token can only be claimed once — if you ever need to reconnect, generate a fresh one.";

const PROVIDERS: {
  provider: CredentialProvider;
  label: string;
  placeholder: string;
  helpText: string;
  steps: string[];
  note: string;
}[] = [
  {
    provider: "splitwise",
    label: "Splitwise",
    placeholder: "Personal API key",
    helpText: "Reconciles group expenses and settle-ups against your bank ledger.",
    steps: [
      "Requires a Splitwise PRO subscription — the API isn't available on Splitwise's free plan.",
      "Go to secure.splitwise.com/apps and register an application (any name works).",
      "Generate a personal API key from that page.",
      "Paste it below.",
    ],
    note: "Optional — leave unconfigured to use Inkline without Splitwise reconciliation.",
  },
  {
    provider: "anthropic",
    label: "Anthropic (Claude)",
    placeholder: "sk-ant-…",
    helpText: "Powers the weekly insights digest, investment commentary, and spending suggestions.",
    steps: [
      "Go to console.anthropic.com and create an account (pay-as-you-go billing).",
      "Create a new API key under “API Keys.”",
      "Paste it below.",
    ],
    note: "Optional — leave unconfigured to use Inkline without AI-generated insights. Each generation uses a small amount of your own Anthropic credit.",
  },
  {
    provider: "alphavantage",
    label: "Alpha Vantage",
    placeholder: "API key",
    helpText: "Price history for your holdings, and exchange rates for accounts in other currencies.",
    steps: [
      "Go to alphavantage.co/support/#api-key and ask for a free key. All it needs is an email address.",
      "Paste it below.",
    ],
    note: "Optional — a free key covers 25 requests a day, so a long list of holdings fills in over a few days.",
  },
];

export default async function SettingsPage() {
  const supabase = await createClient();
  const [configured, { data: categories }, { data: matchWords }, settings] = await Promise.all([
    listConfiguredProviders(supabase),
    supabase.from("categories").select("id, name, color_slot, is_commitment, is_system, is_irregular, trip_eligible, kind").order("name"),
    supabase.from("category_match_words").select("id, category_id, word").order("word"),
    getUserSettings(),
  ]);
  const configuredMap = new Map(configured.map((c) => [c.provider, c.lastVerifiedAt]));

  const wordsByCategory = new Map<string, { id: string; word: string }[]>();
  for (const w of matchWords ?? []) {
    const list = wordsByCategory.get(w.category_id) ?? [];
    list.push({ id: w.id, word: w.word });
    wordsByCategory.set(w.category_id, list);
  }
  const categoryRows: CategoryRow[] = (categories ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    color_slot: c.color_slot,
    is_commitment: c.is_commitment,
    is_system: c.is_system,
    is_irregular: c.is_irregular,
    trip_eligible: c.trip_eligible,
    kind: c.kind,
    matchWords: wordsByCategory.get(c.id) ?? [],
  }));

  return (
    <>
      <header className="flex items-start justify-between gap-3 px-4 md:px-8 pt-6">
        <div>
          <h1 className="font-[var(--font-display)] text-[27px] font-semibold tracking-tight">Settings</h1>
          <p className="font-[var(--font-display)] italic text-muted text-[14px] mt-1 max-w-2xl">
            Your credentials, accounts, and categories — all scoped to you alone.
          </p>
        </div>
        <PageActions status={<ConnectionsStatus />} />
      </header>

      {/* Wide screens: two independent columns (so neither waits on the
          other's height): categories then credentials, and accounts.
          Narrower: one column, ordered by how often each is touched,
          credentials (set up once, rarely revisited) last. The column
          wrappers are `contents` there, so `order` applies across both.
          Statements are imported from the Transactions page. */}
      <main className="px-4 md:px-8 pb-10 pt-5 flex flex-col gap-8 xl:grid xl:grid-cols-2 xl:items-start">
        <div className="contents xl:flex xl:flex-col xl:gap-8 min-w-0">
          <div id="categories" className="scroll-mt-6 min-w-0 order-1">
            <CategoriesManager categories={categoryRows} />
          </div>
          <CredentialsSection configuredMap={configuredMap} />
        </div>

        <div className="contents xl:flex xl:flex-col xl:gap-8 min-w-0">
          <div className="min-w-0 order-2">
            <AccountsManager />
          </div>
          <div className="min-w-0 order-3">
            <PreferencesForm
              timeZone={settings.timeZone}
              timeZones={[...new Set([...Intl.supportedValuesOf("timeZone"), "UTC", settings.timeZone])].sort()}
              trackFamilyRemittances={settings.trackFamilyRemittances}
            />
          </div>
          {!settings.isDemo && (
            <div className="min-w-0 order-3">
              <TwoStepLogin />
            </div>
          )}
        </div>
      </main>
    </>
  );
}

function CredentialsSection({ configuredMap }: { configuredMap: Map<CredentialProvider, string | null> }) {
  return (
    <section className="flex flex-col gap-5 min-w-0 order-4">
      <div>
        <h2 className="font-[var(--font-display)] text-[20px] font-semibold tracking-tight">API credentials</h2>
        <p className="font-[var(--font-display)] italic text-muted text-2nd mt-0.5 max-w-2xl">
          Stored encrypted, used only for your own syncs and insights. All of them are optional:
          without SimpleFIN, import statements from your bank instead.
        </p>
      </div>
      <Card>
        <div className="flex flex-col">
          <SimpleFinCredentialField
            isConfigured={configuredMap.has("simplefin")}
            lastVerifiedAt={configuredMap.get("simplefin") ?? null}
            steps={SIMPLEFIN_STEPS}
            note={SIMPLEFIN_NOTE}
          />
          {PROVIDERS.map((p) => (
            <CredentialField
              key={p.provider}
              provider={p.provider}
              label={p.label}
              placeholder={p.placeholder}
              helpText={p.helpText}
              isConfigured={configuredMap.has(p.provider)}
              lastVerifiedAt={configuredMap.get(p.provider) ?? null}
              steps={p.steps}
              note={p.note}
            />
          ))}
        </div>
      </Card>
    </section>
  );
}
