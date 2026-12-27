import { createClient } from "@/lib/supabase/server";
import { listConfiguredProviders } from "@/lib/credentials";
import { getCronRunTimes } from "@/lib/cron-runs";
import { formatRelativeTime } from "@/lib/format-relative-time";
import { ConnectionRows, type ConnectionRowData, type Health } from "@/components/connection-rows";

function isFresh(iso: string | null, maxHours: number): boolean {
  if (!iso) return false;
  return (Date.now() - new Date(iso).getTime()) / 3_600_000 <= maxHours;
}

interface RowInput {
  name: string;
  connected: boolean;
  lastRan: string | null;
  freshWithinHours: number;
  syncUrls: string[];
}

function healthOf(row: RowInput): Health {
  if (!row.connected) return "disconnected";
  return isFresh(row.lastRan, row.freshWithinHours) ? "live" : "stale";
}

function statusLabel(row: RowInput, health: Health): string {
  if (health === "disconnected") return "Not connected";
  if (health === "live") return `Live · synced ${formatRelativeTime(row.lastRan)}`;
  return row.lastRan ? `Connected · last synced ${formatRelativeTime(row.lastRan)}` : "Connected · hasn't synced yet";
}

/**
 * SimpleFIN / Splitwise / Claude at a glance, each with its own inline
 * sync button — connected and actually running on its own cron schedule,
 * not just "a key is saved." A stale cron_runs timestamp (job configured
 * but the schedule hasn't fired recently, or ever) shows amber rather
 * than the same green as a real live connection, since those mean
 * different things when something's silently stopped syncing.
 */
export async function ConnectionsStatus() {
  const supabase = await createClient();
  const [configured, cronRuns] = await Promise.all([listConfiguredProviders(supabase), getCronRunTimes(supabase)]);
  const isConfigured = (provider: string) => configured.some((c) => c.provider === provider);

  const claudeLastRan = [cronRuns.weekly_insights, cronRuns.weekly_investment_insights]
    .filter((v): v is string => v != null)
    .sort()
    .pop() ?? null;

  const inputs: RowInput[] = [
    {
      name: "SimpleFIN",
      connected: isConfigured("simplefin"),
      lastRan: cronRuns.daily_accounts,
      freshWithinHours: 36,
      syncUrls: ["/api/sync/simplefin"],
    },
    {
      name: "Splitwise",
      connected: isConfigured("splitwise"),
      lastRan: cronRuns.daily_splitwise,
      freshWithinHours: 36,
      syncUrls: ["/api/sync/splitwise"],
    },
    {
      name: "Claude",
      connected: isConfigured("anthropic"),
      lastRan: claudeLastRan,
      freshWithinHours: 24 * 9,
      syncUrls: ["/api/analyze/insights", "/api/analyze/investments"],
    },
  ];

  const rows: ConnectionRowData[] = inputs.map((row) => {
    const health = healthOf(row);
    return { name: row.name, health, statusLabel: statusLabel(row, health), syncUrls: row.syncUrls };
  });

  return <ConnectionRows rows={rows} />;
}
