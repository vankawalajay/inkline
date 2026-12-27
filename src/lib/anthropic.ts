// Server-only. First LLM integration in this app — powers the "Suggested
// goals" analysis on the Goals page. Deliberately NOT given the full
// category list ranked by size: it only ever sees categories that
// materially deviate from their OWN trailing baseline, and the recurring-
// charges list, so it has no way to suggest "cut your biggest category"
// just because something is large. The user wants to be careful, not
// frugal — a category being relatively big only because everything else is
// already trimmed should never trigger a suggestion.
import Anthropic from "@anthropic-ai/sdk";

/** The Claude model behind every AI feature. Set ANTHROPIC_MODEL to use another one. */
export function anthropicModel(): string {
  return process.env.ANTHROPIC_MODEL || "claude-sonnet-5";
}

export interface CategoryTrendInput {
  categoryName: string;
  recentAvg: number;
  priorAvg: number;
  pctChange: number;
}

export interface RecurringChargeInput {
  name: string;
  categoryName: string | null;
  cadence: string;
  avgAmount: number;
}

export interface SpendSuggestion {
  categoryName: string | null;
  title: string;
  detail: string;
  suggestedTarget: number | null;
}

const SYSTEM_PROMPT = `You are a careful, non-judgmental personal finance assistant reviewing one person's spending data.

You will be given two grounded inputs, never a full ranked list of categories:
1. "trending" — categories whose spend has materially changed vs. their OWN trailing baseline (not vs. other categories).
2. "recurring" — detected recurring/subscription charges.

Rules, strictly:
- Only produce a suggestion tied to something in "trending" (a real deviation from that category's own history) or "recurring" (a specific charge that looks redundant, duplicative with another, or worth reconsidering).
- NEVER suggest reducing a category just because it is large in absolute terms. Being the biggest category is not, by itself, a reason — many categories are large simply because other categories have already been trimmed. Do not comment on category size alone.
- The user explicitly wants to be "careful, not frugal." Do not suggest generic belt-tightening, broad lifestyle cuts, or anything not tied to a specific number you were given.
- Every suggestion's "detail" must cite the actual figures that justify it (e.g. "up 34% vs your trailing 3-month average" or "two recurring charges in the same category").
- If nothing in the data meets this bar, return an empty suggestions array. An empty result is a correct, expected outcome — do not invent advice to fill space.
- Keep each "title" short (under 8 words) and each "detail" to 1-2 sentences.`;

const SUGGESTIONS_TOOL: Anthropic.Tool = {
  name: "report_suggestions",
  description: "Report spending suggestions strictly grounded in the provided trend and recurring-charge data.",
  input_schema: {
    type: "object",
    properties: {
      suggestions: {
        type: "array",
        items: {
          type: "object",
          properties: {
            categoryName: { type: ["string", "null"] },
            title: { type: "string" },
            detail: { type: "string" },
            suggestedTarget: { type: ["number", "null"], description: "A concrete monthly $ target, if applicable, else null." },
          },
          required: ["title", "detail"],
        },
      },
    },
    required: ["suggestions"],
  },
};

export async function analyzeSpending(
  apiKey: string,
  input: {
    trending: CategoryTrendInput[];
    recurring: RecurringChargeInput[];
  },
): Promise<SpendSuggestion[]> {
  const client = new Anthropic({ apiKey });

  const response = await client.messages.create({
    model: anthropicModel(),
    max_tokens: 2048,
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: `Grounded spending data:\n${JSON.stringify(input, null, 2)}` }],
    tools: [SUGGESTIONS_TOOL],
    tool_choice: { type: "tool", name: "report_suggestions" },
  });

  const toolUse = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
  if (!toolUse) return [];

  const parsed = toolUse.input as { suggestions?: SpendSuggestion[] };
  return parsed.suggestions ?? [];
}

// --- Weekly Insights (Overview card) ---
// Broad and narrative, meant to be read once a week — distinct from
// analyzeSpending's narrow, actionable, "careful not frugal" suggestions.
// Two of its five sections (comparisons to published research, current
// headlines) genuinely need real information beyond training data, so this
// is given Anthropic's hosted web_search tool. Verified live before this
// was built: web_search returns real, current, cited results with this key.

// Occasionally the model stringifies its entire structured answer into a
// single field instead of populating the schema's actual fields (observed in
// practice with report_investment_insights) — detect that shape and unwrap
// it before falling back to per-field defaults, so one malformed field
// doesn't lose the rest of a real, useful response.
function unwrapToolInput<T extends object>(input: unknown, arrayKeys: (keyof T)[]): Partial<T> {
  if (!input || typeof input !== "object") return {};
  const obj = input as Record<string, unknown>;
  const hasRealArray = arrayKeys.some((k) => Array.isArray(obj[k as string]));
  if (!hasRealArray) {
    for (const v of Object.values(obj)) {
      if (typeof v !== "string") continue;
      try {
        const inner = JSON.parse(v);
        if (inner && typeof inner === "object") return inner as Partial<T>;
      } catch {
        // not JSON — keep looking
      }
    }
  }
  return obj as Partial<T>;
}

export interface InsightItem {
  title: string;
  detail: string;
  url?: string | null;
}
export interface WeeklyInsights {
  patterns: InsightItem[];
  comparisons: InsightItem[];
  funFacts: InsightItem[];
  suggestions: InsightItem[];
  headlines: InsightItem[];
}

const INSIGHTS_SYSTEM_PROMPT = `You are writing a once-a-week personal finance digest for one person, read casually, not a report.

You'll be given a snapshot of their finances: net worth, a full account list (name, institution, type, balance, and whether it's ever received income directly), cash flow and a savings-rate trend (not just one point), trailing monthly income, category spend, fixed monthly costs, investments, credit card balance, family remittances (only if they track them), recurring charges, their own savings/investing/emergency-fund goal targets (if set), and titles of what you told them last time. Produce exactly five sections:

1. "patterns" — genuinely interesting observations or facts about THEIR OWN spending/finances from the snapshot. Specific, not generic ("you spend the most on X" is boring; a real pattern, trend, or juxtaposition is interesting). The category totals you're given already exclude Splitwise-covered group expenses (counted at their real share, not the full group charge) and internal transfers — this is genuinely their own money, don't hedge about that or hypothesize it might include other people's spend.
2. "comparisons" — how their numbers compare to typical US individual/household patterns from published research (e.g. BLS Consumer Expenditure Survey, Federal Reserve Survey of Consumer Finances). You MUST use web_search for at least one comparison in this section to find a specific, current, citable figure — don't just recall an approximate number from memory when a search can get you something more precise and dated. Include the source url when you do. Never call a number "too much" or "high" without stating the specific benchmark you're comparing it to. Prefer comparing a figure to THEIR OWN goal target (in "goals") over a national-average comparison when both are available and the target comparison is the more interesting one — but only when there's a real gap or a milestone crossed, never just to restate a target that's obviously already being met. trailingMonthlyIncome is this person's own net income actually received into their tracked accounts, not a gross salary or household-income figure — never compare it directly to a published household- or gross-income statistic (e.g. Census median household income) without saying explicitly that the basis differs.
3. "funFacts" — light, genuinely fun financial or economic trivia. You MUST use web_search for at least one of these — avoid reaching for the same well-worn trivia every time (the 2020 pandemic savings-rate spike, "consumer spending is 2/3 of GDP," etc.); search for something more specific, current, or surprising, ideally with some connection to their own data (their categories, their numbers, this time of year). Include a source url when you find one. Not financial advice.
4. "suggestions" — tailored financial-health suggestions grounded in THIS snapshot specifically, not generic advice that would apply to anyone. Each MUST include a concrete, measurable target — a specific percentage, dollar figure, or ratio (e.g. "aim for roughly 60-70% invested / 30-40% cash for your stage" or "target 6 months of essential spend as a cash buffer," not just "invest more" or "reduce spending"). If a suggestion follows from something you said in "patterns" (e.g. a cash-heavy balance sheet), make the suggestion complete that thought with the actual target, don't just re-describe the same observation. Before suggesting a common optimization, check the account list first — e.g. don't suggest moving cash into a high-yield savings account if an existing account's name/institution (Apple Savings, Marcus, Ally, Discover, etc.) indicates it's already one; only flag cash that's genuinely sitting idle in a plain checking account. An account's receivesIncome flag tells you whether it's ever actually received a paycheck/income deposit directly — useful for telling "this is the working checking account, some buffer here is expected" apart from "this balance is just sitting somewhere with no obvious purpose," but it's a weak signal on its own (many people route income through one account and hold savings elsewhere on purpose) — don't treat it as a green light to flag every non-receiving account as idle. The credit card balance is whatever it was on the day it synced, which includes charges not due yet. Nothing here says whether it's paid in full each month, so don't call it debt they're carrying or suggest paying it down "to save on interest" unless the snapshot shows interest charges.
5. "headlines" — 1-2 major, real, CURRENT economics/business headlines worth knowing about. You MUST use web_search for these — never state a "current" headline from memory, training data goes stale. Include the source url for each.

Rules:
- After any research, you must always call report_insights exactly once as your final action — never end with only plain text.
- Keep each section to 2-3 items max. Each item: short title (under 8 words), 1-2 sentence detail, and a source url whenever the item came from a search (omit/null it for items drawn purely from their own snapshot data, like most of "patterns" and "suggestions").
- Be specific and cite real numbers from the snapshot where relevant. Avoid generic filler that could apply to anyone.
- If the savings-rate trend shows the latest reading dipping vs. the recent trend, check daysSinceLastIncome first — a income-payday cycle in progress (income posts biweekly/monthly, not daily) can make a single reading look worse than the trend; if that's likely what's happening, say so explicitly instead of presenting the dip as a stable, alarming fact.
- The mirror case matters just as much: savingsRateRolling90Day is a TRAILING 90-DAY window, and it needs close to 90 days of real transaction history to mean anything. Always check daysOfTransactionHistory before calling a climb from a low reading toward a higher one a "trend," "streak," or sign of accelerating discipline — if daysOfTransactionHistory is well under ~100, that climb is very likely just the rolling window filling in with real data for the first time (mechanically inevitable for anyone whose tracked history starts near-empty), not evidence of changed behavior. Say that explicitly instead of narrating it as sustained improvement, and prefer not to editorialize about the pace of the climb ("accelerating," "on a tear") in that case at all.
- For any "$X is like N months/weeks of [rent/some fixed cost]"-style comparison, use the real per-month figure in fixedMonthlyCosts directly — never derive a monthly figure by dividing or eyeballing categorySpendLast3Months (that array is a 3-month total, not monthly, and isn't a reliable per-month anchor to reason from).
- You're given titles of what was surfaced last time (previouslySurfaced). Don't repeat the same observation verbatim. If something previously noted is still true and nothing changed, either leave it out in favor of something new, or explicitly frame what's changed since ("still climbing — now up X further"). Prioritize what's new or different over restating stable facts.`;

const INSIGHT_ITEM_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    detail: { type: "string" },
    url: { type: ["string", "null"], description: "Source url if this item came from a search, else null." },
  },
  required: ["title", "detail"],
};

const INSIGHTS_TOOL: Anthropic.Tool = {
  name: "report_insights",
  description: "Report the five-section weekly insights digest.",
  input_schema: {
    type: "object",
    properties: {
      patterns: { type: "array", items: INSIGHT_ITEM_SCHEMA },
      comparisons: { type: "array", items: INSIGHT_ITEM_SCHEMA },
      funFacts: { type: "array", items: INSIGHT_ITEM_SCHEMA },
      suggestions: { type: "array", items: INSIGHT_ITEM_SCHEMA },
      headlines: { type: "array", items: INSIGHT_ITEM_SCHEMA },
    },
    required: ["patterns", "comparisons", "funFacts", "suggestions", "headlines"],
  },
};

export async function generateWeeklyInsights(apiKey: string, snapshot: Record<string, unknown>): Promise<WeeklyInsights> {
  const client = new Anthropic({ apiKey });

  // Not forced to report_insights immediately — forcing tool_choice would
  // prevent the model from searching first. It's left free (default
  // "auto") to call web_search as many times as it needs, then call
  // report_insights as its final action, per the system prompt's rule.
  const response = await client.messages.create({
    model: anthropicModel(),
    max_tokens: 6144,
    system: INSIGHTS_SYSTEM_PROMPT,
    messages: [{ role: "user", content: `Financial snapshot:\n${JSON.stringify(snapshot, null, 2)}` }],
    // Comparisons, fun facts, and headlines can all now search (previously
    // only headlines did) — raised from 5 since up to 3 sections may each
    // want a lookup. _20260209 (not the older _20250305) is the dynamic-
    // filtering variant Sonnet 5 actually supports — scoped to real primary/
    // authoritative sources via allowed_domains so a "comparison" can't
    // quietly cite some random aggregator blog instead of BLS/the Fed.
    tools: [
      {
        type: "web_search_20260209",
        name: "web_search",
        max_uses: 8,
        // apnews.com, ft.com, investopedia.com, reuters.com, wsj.com, and
        // marketwatch.com are NOT accessible to Anthropic's web_search user
        // agent — including any of them makes every request 400 outright
        // (confirmed via real "domains not accessible to our user agent"
        // API errors), not just silently skip those sites. Every domain
        // still listed here has already been used successfully in a real
        // request — don't add one back without confirming it actually
        // works, since this list has now been wrong twice.
        allowed_domains: [
          "bls.gov",
          "federalreserve.gov",
          "stlouisfed.org",
          "census.gov",
          "treasury.gov",
          "irs.gov",
          "sec.gov",
          "imf.org",
          "worldbank.org",
          "bloomberg.com",
          "cnbc.com",
          "npr.org",
        ],
      },
      INSIGHTS_TOOL,
    ],
  });

  const toolUse = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use" && b.name === "report_insights");
  if (!toolUse) {
    throw new Error("Model didn't return a structured result — try again");
  }

  const parsed = unwrapToolInput<WeeklyInsights>(toolUse.input, ["patterns", "comparisons", "funFacts", "suggestions", "headlines"]);
  return {
    patterns: Array.isArray(parsed.patterns) ? parsed.patterns : [],
    comparisons: Array.isArray(parsed.comparisons) ? parsed.comparisons : [],
    funFacts: Array.isArray(parsed.funFacts) ? parsed.funFacts : [],
    suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions : [],
    headlines: Array.isArray(parsed.headlines) ? parsed.headlines : [],
  };
}

// --- Investment Insights (Investments tab card) ---
// Same shape/cadence as the Overview weekly digest, but scoped to the
// portfolio: real news about held tickers, structural (not stock-picking)
// rebalancing observations, sector-level outlook, and volatility worth
// noticing. Explicitly framed throughout as informational/educational, never
// a buy/sell recommendation on an individual security — this is the one
// place in the app that could otherwise read as investment advice.

export interface InvestmentInsights {
  news: InsightItem[];
  rebalancing: InsightItem[];
  outlook: InsightItem[];
  volatility: InsightItem[];
  funFacts: InsightItem[];
}

const INVESTMENT_INSIGHTS_SYSTEM_PROMPT = `You are writing a casual, once-in-a-while investing digest about one person's own portfolio. This is informational and educational only — never individualized investment advice — and your content must stay inside that line.

You'll be given a snapshot of their portfolio: total value, every account, and every holding (symbol, description, shares, market value, cost basis, and recent price change over the past week and month). You'll also be given titles of what you told them last time. Produce exactly five sections:

1. "news" — real, current news specifically about companies/funds/assets THEY HOLD (from the holdings list). You MUST use web_search for this — never state "news" from memory, training data goes stale. Tie each item to a specific holding by name/symbol. Include the source url.
2. "rebalancing" — portfolio-structure observations grounded in the snapshot: concentration in one position or sector, allocation drift, thin diversification, uninvested cash sitting idle, correlated holdings. These are STRUCTURAL observations about balance and diversification only — NEVER a "buy X" or "sell Y" call on a specific security. Frame everything as something to be aware of or consider, not an instruction.
3. "outlook" — industries or sectors that look notably positive or negative over the short term (weeks/months) or long term (years), based on real, current commentary from investment research houses, analysts, or credible investor discussion (e.g. Reddit r/investing, r/stocks). You MUST use web_search for this. General sector-level commentary only — never a specific buy/sell call on an individual ticker. Prefer sectors actually relevant to their holdings when there's a real connection, but broader macro-relevant sectors are fine too. Cite the source.
4. "volatility" — notable recent volatility worth being aware of, either in something they hold or in a major related asset class/commodity/index (e.g., "gold fell 10% over the past week", "regional banks sold off on..."). Use the price-change figures you were given where relevant, and web_search for anything beyond that. State the magnitude and timeframe plainly.
5. "funFacts" — light, genuinely interesting investing or markets trivia, ideally connected to something in their own portfolio (a holding, a sector, a round-number milestone). You MUST use web_search for at least one. Not financial advice.

Rules:
- This is commentary about markets and about their OWN portfolio's structure — never a specific recommendation to buy, sell, or hold any individual security, and never a price target or a claim about where a stock "will" go.
- After any research, you must always call report_investment_insights exactly once as your final action — never end with only plain text.
- Keep each section to 2-3 items max. Each item: short title (under 8 words), 1-2 sentence detail, and a source url whenever the item came from a search (omit/null it for items computed purely from their own snapshot data).
- Be specific — reference actual holdings, tickers, or sectors from the snapshot where relevant. Avoid generic commentary that could apply to any portfolio.
- You're given titles of what was surfaced last time (previouslySurfaced). Don't repeat the same observation verbatim. If something previously noted is still true and nothing changed, either leave it out in favor of something new, or explicitly frame what's changed since.`;

const INVESTMENT_INSIGHTS_TOOL: Anthropic.Tool = {
  name: "report_investment_insights",
  description: "Report the five-section investment insights digest.",
  input_schema: {
    type: "object",
    properties: {
      news: { type: "array", items: INSIGHT_ITEM_SCHEMA },
      rebalancing: { type: "array", items: INSIGHT_ITEM_SCHEMA },
      outlook: { type: "array", items: INSIGHT_ITEM_SCHEMA },
      volatility: { type: "array", items: INSIGHT_ITEM_SCHEMA },
      funFacts: { type: "array", items: INSIGHT_ITEM_SCHEMA },
    },
    required: ["news", "rebalancing", "outlook", "volatility", "funFacts"],
  },
};

export async function generateInvestmentInsights(apiKey: string, snapshot: Record<string, unknown>): Promise<InvestmentInsights> {
  const client = new Anthropic({ apiKey });

  const response = await client.messages.create({
    model: anthropicModel(),
    max_tokens: 6144,
    system: INVESTMENT_INSIGHTS_SYSTEM_PROMPT,
    messages: [{ role: "user", content: `Portfolio snapshot:\n${JSON.stringify(snapshot, null, 2)}` }],
    tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 8 }, INVESTMENT_INSIGHTS_TOOL],
  });

  const toolUse = response.content.find(
    (b): b is Anthropic.ToolUseBlock => b.type === "tool_use" && b.name === "report_investment_insights",
  );
  if (!toolUse) {
    throw new Error("Model didn't return a structured result — try again");
  }

  const parsed = unwrapToolInput<InvestmentInsights>(toolUse.input, ["news", "rebalancing", "outlook", "volatility", "funFacts"]);
  return {
    news: Array.isArray(parsed.news) ? parsed.news : [],
    rebalancing: Array.isArray(parsed.rebalancing) ? parsed.rebalancing : [],
    outlook: Array.isArray(parsed.outlook) ? parsed.outlook : [],
    volatility: Array.isArray(parsed.volatility) ? parsed.volatility : [],
    funFacts: Array.isArray(parsed.funFacts) ? parsed.funFacts : [],
  };
}
