"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { refreshAllPages } from "@/app/(dashboard)/cache-actions";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/select";

/** "America/New_York" → "New York (America)". */
function zoneLabel(zone: string): string {
  const [region, ...place] = zone.split("/");
  return place.length ? `${place.reverse().join(", ").replace(/_/g, " ")} (${region})` : zone;
}

export function PreferencesForm({
  timeZone,
  timeZones,
  trackFamilyRemittances,
}: {
  timeZone: string;
  /** Listed by the server, so it and the browser render the same options. */
  timeZones: string[];
  trackFamilyRemittances: boolean;
}) {
  const router = useRouter();
  const [zone, setZone] = useState(timeZone);
  const [remittances, setRemittances] = useState(trackFamilyRemittances);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: "good" | "critical" } | null>(null);

  async function save(data: { time_zone?: string; track_family_remittances?: boolean }, undo: () => void) {
    setSaving(true);
    setMessage(null);
    const { auth } = createClient();
    const { error } = await auth.updateUser({ data });
    if (error) {
      undo();
      setMessage({ text: `Couldn't save: ${error.message}`, tone: "critical" });
    } else {
      // Pages read these from the session, so get one that carries the change.
      await auth.refreshSession();
      setMessage({ text: "Saved.", tone: "good" });
      await refreshAllPages();
      router.refresh();
    }
    setSaving(false);
  }

  return (
    <section className="flex flex-col gap-5 min-w-0">
      <div>
        <h2 className="font-[var(--font-display)] text-[20px] font-semibold tracking-tight">Preferences</h2>
        <p className="font-[var(--font-display)] italic text-muted text-2nd mt-0.5 max-w-2xl">How Inkline works for you.</p>
      </div>
      <Card>
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[14px] font-semibold">Time zone</div>
              <p className="text-cap text-muted mt-0.5">Decides when a new day and a new month start.</p>
            </div>
            <Select
              aria-label="Time zone"
              value={zone}
              disabled={saving}
              onChange={(e) => {
                const previous = zone;
                setZone(e.target.value);
                void save({ time_zone: e.target.value }, () => setZone(previous));
              }}
              className="w-auto max-w-full"
            >
              {timeZones.map((z) => (
                <option key={z} value={z}>
                  {zoneLabel(z)}
                </option>
              ))}
            </Select>
          </div>

          <label className="flex items-start justify-between gap-3 border-t border-line pt-5 cursor-pointer">
            <span className="min-w-0">
              <span className="block text-[14px] font-semibold">Track family remittances</span>
              <span className="block text-cap text-muted mt-0.5 max-w-md">
                For money you send to family. Adds a tile to Overview and includes it in AI insights. The spending category is there either way.
              </span>
            </span>
            <input
              type="checkbox"
              checked={remittances}
              disabled={saving}
              onChange={(e) => {
                const next = e.target.checked;
                setRemittances(next);
                void save({ track_family_remittances: next }, () => setRemittances(!next));
              }}
              className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
            />
          </label>

          {message && (
            <p role="status" className={`text-[12px] ${message.tone === "good" ? "text-good" : "text-critical"}`}>
              {message.text}
            </p>
          )}
        </div>
      </Card>
    </section>
  );
}
