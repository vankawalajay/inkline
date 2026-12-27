"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

interface MobileActionsValue {
  actions: ReactNode;
  setActions: (node: ReactNode) => void;
}

const MobileActionsContext = createContext<MobileActionsValue | null>(null);

// Lets the current page's header actions (Sync accounts, Sync Splitwise,
// etc.) surface inside the shared mobile hamburger menu, which lives in the
// layout shell above where any individual page renders. Pages register via
// PageActions; MobileTopBar reads the result.
export function MobileActionsProvider({ children }: { children: ReactNode }) {
  const [actions, setActions] = useState<ReactNode>(null);
  return <MobileActionsContext.Provider value={{ actions, setActions }}>{children}</MobileActionsContext.Provider>;
}

export function useMobileActions(): ReactNode {
  const ctx = useContext(MobileActionsContext);
  if (!ctx) throw new Error("useMobileActions must be used within MobileActionsProvider");
  return ctx.actions;
}

// Registers `node` as the active page's mobile actions for as long as the
// calling component stays mounted — clears on unmount so navigating to a
// page with no sync buttons doesn't leave the previous page's stale.
export function useSetMobileActions(node: ReactNode) {
  const ctx = useContext(MobileActionsContext);
  if (!ctx) throw new Error("useSetMobileActions must be used within MobileActionsProvider");
  const { setActions } = ctx;
  useEffect(() => {
    setActions(node);
    return () => setActions(null);
    // Registers once per mount — a page's action buttons don't change
    // identity across its own lifetime, only between different pages.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
