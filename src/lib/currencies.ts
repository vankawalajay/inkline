// USD is the app's own currency: every total is in dollars. An account can be
// held in any currency below; its balance is converted at the latest synced rate.
import type { AccountCurrency } from "@/lib/database.types";

export const HOME_CURRENCY = "USD";

export const CURRENCIES: { code: AccountCurrency; name: string }[] = [
  { code: "USD", name: "US dollar" },
  { code: "AED", name: "UAE dirham" },
  { code: "ARS", name: "Argentine peso" },
  { code: "AUD", name: "Australian dollar" },
  { code: "BDT", name: "Bangladeshi taka" },
  { code: "BRL", name: "Brazilian real" },
  { code: "CAD", name: "Canadian dollar" },
  { code: "CHF", name: "Swiss franc" },
  { code: "CLP", name: "Chilean peso" },
  { code: "CNY", name: "Chinese yuan" },
  { code: "COP", name: "Colombian peso" },
  { code: "CZK", name: "Czech koruna" },
  { code: "DKK", name: "Danish krone" },
  { code: "EGP", name: "Egyptian pound" },
  { code: "EUR", name: "Euro" },
  { code: "GBP", name: "British pound" },
  { code: "GHS", name: "Ghanaian cedi" },
  { code: "HKD", name: "Hong Kong dollar" },
  { code: "HUF", name: "Hungarian forint" },
  { code: "IDR", name: "Indonesian rupiah" },
  { code: "ILS", name: "Israeli shekel" },
  { code: "INR", name: "Indian rupee" },
  { code: "JPY", name: "Japanese yen" },
  { code: "KES", name: "Kenyan shilling" },
  { code: "KRW", name: "South Korean won" },
  { code: "LKR", name: "Sri Lankan rupee" },
  { code: "MXN", name: "Mexican peso" },
  { code: "MYR", name: "Malaysian ringgit" },
  { code: "NGN", name: "Nigerian naira" },
  { code: "NOK", name: "Norwegian krone" },
  { code: "NPR", name: "Nepalese rupee" },
  { code: "NZD", name: "New Zealand dollar" },
  { code: "PEN", name: "Peruvian sol" },
  { code: "PHP", name: "Philippine peso" },
  { code: "PKR", name: "Pakistani rupee" },
  { code: "PLN", name: "Polish zloty" },
  { code: "RON", name: "Romanian leu" },
  { code: "SAR", name: "Saudi riyal" },
  { code: "SEK", name: "Swedish krona" },
  { code: "SGD", name: "Singapore dollar" },
  { code: "THB", name: "Thai baht" },
  { code: "TRY", name: "Turkish lira" },
  { code: "TWD", name: "New Taiwan dollar" },
  { code: "UAH", name: "Ukrainian hryvnia" },
  { code: "VND", name: "Vietnamese dong" },
  { code: "ZAR", name: "South African rand" },
];

/** The fx_rates key for a currency: units of it per 1 USD. */
export function fxPair(currency: AccountCurrency): string {
  return `${HOME_CURRENCY}/${currency}`;
}

/** "₹", "€", or the code itself when it has no symbol. */
export function currencySymbol(currency: AccountCurrency): string {
  const parts = new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "narrowSymbol" }).formatToParts(0);
  return parts.find((p) => p.type === "currency")?.value ?? currency;
}

export function formatNative(value: number, currency: AccountCurrency): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    trailingZeroDisplay: "stripIfInteger",
  }).format(value);
}
