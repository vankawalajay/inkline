"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Sparkles, X } from "lucide-react";
import type { InsightItem, InvestmentInsights, WeeklyInsights } from "@/lib/anthropic";
import { refreshAllPages } from "@/app/(dashboard)/cache-actions";

interface Section {
  key: string;
  label: string;
}

interface Digest {
  key: "weekly" | "investments";
  label: string;
  endpoint: string;
  sections: Section[];
  content: Record<string, InsightItem[] | undefined> | null;
  generatedAt: string | null;
  emptyState: string;
  footer?: string;
}

// Suggestions lead: they're the part you can act on.
const WEEKLY_SECTIONS: Section[] = [
  { key: "suggestions", label: "Suggestions" },
  { key: "patterns", label: "Patterns" },
  { key: "comparisons", label: "How you compare" },
  { key: "headlines", label: "Worth knowing" },
  { key: "funFacts", label: "Fun facts" },
];

const INVESTMENT_SECTIONS: Section[] = [
  { key: "news", label: "Portfolio news" },
  { key: "rebalancing", label: "Rebalancing" },
  { key: "volatility", label: "Volatility" },
  { key: "outlook", label: "Sector outlook" },
  { key: "funFacts", label: "Fun facts" },
];

function updatedLabel(iso: string | null, timeZone: string): string {
  return iso
    ? `Updated ${new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone })}`
    : "Not generated yet";
}

/**
 * Every AI digest in one place: a floating button (bottom-right, on every
 * page and every screen size) that opens a panel with one tab per digest —
 * this week's spending digest and the investing digest — and that digest's
 * sections inside it. Replaces the inline cards Overview and Investments
 * used to carry, which took a whole column of page space for content you
 * read once a week.
 */
export function AiInsightsWidget({
  weekly,
  weeklyGeneratedAt,
  investments,
  investmentsGeneratedAt,
  timeZone,
}: {
  weekly: WeeklyInsights | null;
  weeklyGeneratedAt: string | null;
  investments: InvestmentInsights | null;
  investmentsGeneratedAt: string | null;
  timeZone: string;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Digest["key"]>(pathname.startsWith("/investments") ? "investments" : "weekly");
  const [sectionKey, setSectionKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleOpen() {
    // Open on the digest that matches the page you're on.
    if (!open) setTab(pathname.startsWith("/investments") ? "investments" : "weekly");
    setOpen(!open);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const digests: Digest[] = [
    {
      key: "weekly",
      label: "This week",
      endpoint: "/api/analyze/insights",
      sections: WEEKLY_SECTIONS,
      content: weekly as unknown as Digest["content"],
      generatedAt: weeklyGeneratedAt,
      emptyState:
        "Weekly patterns, how you compare to typical US spending, tailored suggestions, a couple of real headlines and a fun fact. Tap Refresh to generate your first digest.",
    },
    {
      key: "investments",
      label: "Investments",
      endpoint: "/api/analyze/investments",
      sections: INVESTMENT_SECTIONS,
      content: investments as unknown as Digest["content"],
      generatedAt: investmentsGeneratedAt,
      emptyState:
        "News on what you hold, notable volatility, sector outlook, structural rebalancing ideas and a fun fact. Tap Refresh to generate your first digest.",
      footer: "Informational only — not personalized investment advice. Never a recommendation to buy, sell, or hold any specific security.",
    },
  ];

  const digest = digests.find((d) => d.key === tab) ?? digests[0];
  const populated = digest.sections.filter((s) => (digest.content?.[s.key]?.length ?? 0) > 0);
  const section = populated.find((s) => s.key === sectionKey) ?? populated[0] ?? null;

  async function refresh() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(digest.endpoint, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error ?? "Refresh failed");
      else {
        void refreshAllPages();
        router.refresh();
      }
    } catch {
      setError("Refresh failed — check the server log");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={toggleOpen}
        aria-label={open ? "Close AI insights" : "Open AI insights"}
        aria-expanded={open}
        className="fixed bottom-24 right-4 md:bottom-6 md:right-6 z-40 w-14 h-14 rounded-full bg-accent text-paper shadow-lg flex items-center justify-center hover:opacity-90 transition-opacity"
      >
        {open ? <X size={22} /> : <Sparkles size={22} />}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            role="dialog"
            aria-label="AI insights"
            className="fixed z-40 bottom-40 left-4 right-4 md:left-auto md:right-6 md:bottom-24 md:w-[420px] max-h-[70vh] bg-surface border border-line rounded-2xl shadow-[var(--shadow-card)] flex flex-col overflow-hidden"
          >
            <div className="px-4 pt-3.5 pb-3 border-b border-line shrink-0">
              <div className="flex items-center justify-between gap-3">
                <div role="tablist" aria-label="Digest" className="inline-flex rounded-xl border border-line overflow-hidden">
                  {digests.map((d) => (
                    <button
                      key={d.key}
                      type="button"
                      role="tab"
                      aria-selected={tab === d.key}
                      onClick={() => {
                        setTab(d.key);
                        setSectionKey(null);
                        setError(null);
                      }}
                      className={`px-3 py-1.5 text-2nd font-semibold ${tab === d.key ? "bg-accent text-paper" : "text-ink-secondary hover:bg-surface-hover"}`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={refresh}
                  disabled={busy}
                  className="shrink-0 rounded-lg border border-line text-cap font-semibold px-2.5 py-1.5 disabled:opacity-60 whitespace-nowrap"
                >
                  {busy ? "Thinking…" : "Refresh"}
                </button>
              </div>
              <div className="font-[var(--font-display)] italic text-cap text-muted mt-2">AI insight · {updatedLabel(digest.generatedAt, timeZone)}</div>
              {error && <p className="text-cap text-critical mt-1.5">{error}</p>}
            </div>

            {populated.length === 0 ? (
              <p className="px-4 py-4 text-2nd text-ink-secondary leading-relaxed overflow-y-auto">{digest.emptyState}</p>
            ) : (
              <>
                <div className="flex gap-1 px-3 pt-2.5 overflow-x-auto shrink-0">
                  {populated.map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setSectionKey(s.key)}
                      aria-pressed={section?.key === s.key}
                      className={`whitespace-nowrap px-2.5 py-1.5 rounded-lg text-cap font-semibold ${
                        section?.key === s.key ? "bg-[var(--accent-soft)] text-accent" : "text-ink-secondary hover:bg-surface-hover"
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
                <div className="px-4 py-3 overflow-y-auto flex flex-col gap-3.5">
                  {(digest.content?.[section?.key ?? ""] ?? []).map((item, i) => (
                    <div key={i}>
                      <div className="text-2nd font-semibold">{item.title}</div>
                      <div className="text-2nd text-ink-secondary leading-relaxed">{item.detail}</div>
                      {item.url && (
                        <a href={item.url} target="_blank" rel="noopener noreferrer" className="text-cap text-accent underline">
                          Source
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}

            {digest.footer && <p className="px-4 pb-3 pt-2 border-t border-line shrink-0 text-cap text-muted leading-relaxed">{digest.footer}</p>}
          </div>
        </>
      )}
    </>
  );
}
