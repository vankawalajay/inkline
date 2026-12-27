import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { createClient } from "@/lib/supabase/server";
import { Sidebar } from "@/components/sidebar";
import { MobileTopBar } from "@/components/mobile-top-bar";
import { BottomNav } from "@/components/bottom-nav";
import { MobileActionsProvider } from "@/components/mobile-actions-context";
import { AiInsightsWidget } from "@/components/ai-insights-widget";
import { DrilldownProvider } from "@/components/drilldown";
import type { InvestmentInsights, WeeklyInsights } from "@/lib/anthropic";
import { getUserSettings } from "@/lib/user-settings";

export async function generateMetadata(): Promise<Metadata> {
  const { firstName } = await getUserSettings();
  return firstName ? { description: `Personal finance dashboard for ${firstName}` } : {};
}

// Shared by every authenticated route (the proxy already gates all of
// these behind a session — see src/proxy.ts). Previously each page
// re-rendered its own Sidebar and ran its own auth.getUser() call just for
// the email in the footer; that meant a full sidebar remount (losing
// hover/animation state, flickering) plus a redundant auth round-trip on
// every single navigation. One shared layout fixes both.
//
// Below md: Sidebar hides in favor of MobileTopBar (hamburger menu) + a
// fixed BottomNav — MobileActionsProvider lets each page's own header
// buttons (Sync accounts, etc.) surface inside that hamburger menu via
// PageActions, without the layout needing to know what any given page has.
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const supabase = await createClient();
  // The AI digests live in one floating widget on every page (see
  // AiInsightsWidget), so their latest rows load here, once, alongside the
  // user — not separately by each page that used to show them inline. The
  // user is verified locally from the session JWT (see proxy.ts), with
  // no Auth server trip.
  const [{ data: claimsData }, { data: weeklyRow }, { data: investmentRow }, settings, { data: needsCode }] = await Promise.all([
    supabase.auth.getClaims(),
    supabase.from("ai_insights").select("content, generated_at").order("generated_at", { ascending: false }).limit(1).maybeSingle(),
    supabase
      .from("ai_investment_insights")
      .select("content, generated_at")
      .order("generated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    getUserSettings(),
    supabase.rpc("needs_second_step"),
  ]);
  // Password entered, code still missing: the database returns no rows until
  // it's done, so ask for it instead of showing empty pages.
  if (needsCode) redirect("/login?step=code");
  const userEmail = claimsData?.claims.email;

  return (
    <MobileActionsProvider>
      <div className="min-h-screen flex flex-col">
        <Sidebar userEmail={userEmail} />
        <MobileTopBar userEmail={userEmail} />
        {/* dashboard-content's margin-left (desktop only, see globals.css)
            reserves space for the now-fixed sidebar, kept in sync with its
            collapsed width via the data-sidebar-collapsed attribute. */}
        <div className="dashboard-content flex-1 pt-16 pb-24 md:pt-0 md:pb-0">
          {settings.isDemo && (
            <p className="mx-4 md:mx-8 mt-4 rounded-xl border border-line bg-surface px-4 py-2.5 text-2nd text-ink-secondary">
              You&rsquo;re looking at a demo with made-up data.{" "}
              <Link href="/setup" className="text-accent font-semibold">
                Create your account
              </Link>{" "}
              when you&rsquo;re ready; the demo is deleted then.
            </p>
          )}
          <DrilldownProvider>{children}</DrilldownProvider>
        </div>
        <BottomNav />
        <AiInsightsWidget
          weekly={(weeklyRow?.content as WeeklyInsights | undefined) ?? null}
          weeklyGeneratedAt={weeklyRow?.generated_at ?? null}
          investments={(investmentRow?.content as InvestmentInsights | undefined) ?? null}
          investmentsGeneratedAt={investmentRow?.generated_at ?? null}
          timeZone={settings.timeZone}
        />
      </div>
    </MobileActionsProvider>
  );
}
