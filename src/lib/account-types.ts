import type { AccountType } from "@/lib/database.types";

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  checking: "Checking",
  savings: "Savings",
  credit_card: "Credit card",
  brokerage: "Brokerage",
  hsa: "HSA",
  "401k": "401(k)",
  roth_ira: "Roth IRA",
  ira: "IRA",
};

// Which account types get "full investment treatment" — net worth's
// invested bucket, the Investments tab, excluded from spending — kept as
// one list so every call site stays in sync instead of each hardcoding
// its own type === "investment"-style check.
export const INVESTMENT_ACCOUNT_TYPES: readonly AccountType[] = ["brokerage", "hsa", "401k", "roth_ira", "ira"];

export function isInvestmentAccountType(type: AccountType | string | null | undefined): boolean {
  return !!type && (INVESTMENT_ACCOUNT_TYPES as readonly string[]).includes(type);
}
