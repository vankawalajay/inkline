"use client";

import { useRouter } from "next/navigation";
import { refreshAllPages } from "@/app/(dashboard)/cache-actions";
import { createClient } from "@/lib/supabase/client";
import { LogOut } from "lucide-react";

export function SignOutButton({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const supabase = createClient();

  async function handleSignOut() {
    // Drop every page kept in memory (staleTimes), so none of them can be
    // shown again once signed out.
    await refreshAllPages();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  if (compact) {
    return (
      <button onClick={handleSignOut} aria-label="Sign out" title="Sign out" className="text-muted hover:text-ink transition-colors">
        <LogOut size={15} />
      </button>
    );
  }

  return (
    <button onClick={handleSignOut} className="text-[12px] text-muted hover:text-ink transition-colors">
      Sign out
    </button>
  );
}
