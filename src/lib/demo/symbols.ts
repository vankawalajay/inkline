// The demo's holdings are made up, and so are their prices. Their own prefix
// keeps them out of price syncs and lets them be removed with the demo.
export const DEMO_SYMBOL_PREFIX = "DEMO.";

export function isDemoSymbol(symbol: string): boolean {
  return symbol.startsWith(DEMO_SYMBOL_PREFIX);
}
