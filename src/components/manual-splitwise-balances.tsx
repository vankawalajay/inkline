"use client";

import { useEffect, useState, useTransition } from "react";
import { setManualSplitwiseBalance } from "@/app/(dashboard)/reconcile/actions";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatTile } from "@/components/ui/stat-tile";
import { NumberInput } from "@/components/ui/number-input";
import { formatUsd } from "@/lib/format";

// The page subtitle's "Edit balances" lives in the server-rendered header,
// away from this component's state; it asks for the editor by event.
const EDIT_EVENT = "inkline:edit-ious";

export function EditIousButton() {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(EDIT_EVENT))}
      className="text-accent font-semibold not-italic underline decoration-dotted underline-offset-2"
    >
      Edit balances
    </button>
  );
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Splitwise balances for anyone without a live connection — the same
 * "you're owed / you owe / net" figures the live-connected KPIs show,
 * hand-entered instead of fetched. Net is always owed - owe wherever it's
 * read (this page, Insights' net worth calc); the "type Net directly"
 * escape hatch below is reconciled against the other two at save time,
 * not stored as its own number.
 *
 * Net's displayed value follows owed/owe live as you edit them, UNTIL you
 * type into Net directly — at that point it stops auto-following (you've
 * taken over), and if you've ALSO changed owed/owe in the same edit,
 * they're validated against each other on save rather than silently
 * letting one win.
 */
export function ManualSplitwiseBalances({ owedToYou, youOwe }: { owedToYou: number; youOwe: number }) {
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const net = round2(owedToYou - youOwe);

  const [owedInput, setOwedInput] = useState(String(owedToYou));
  const [oweInput, setOweInput] = useState(String(youOwe));
  const [netInput, setNetInput] = useState(String(net));
  const [netTouched, setNetTouched] = useState(false);

  useEffect(() => {
    const open = () => {
      setOwedInput(String(owedToYou));
      setOweInput(String(youOwe));
      setNetInput(String(round2(owedToYou - youOwe)));
      setNetTouched(false);
      setError(null);
      setEditing(true);
    };
    window.addEventListener(EDIT_EVENT, open);
    return () => window.removeEventListener(EDIT_EVENT, open);
  }, [owedToYou, youOwe]);

  function handleOwedChange(v: string) {
    setOwedInput(v);
    if (!netTouched) setNetInput(String(round2((Number(v) || 0) - (Number(oweInput) || 0))));
  }
  function handleOweChange(v: string) {
    setOweInput(v);
    if (!netTouched) setNetInput(String(round2((Number(owedInput) || 0) - (Number(v) || 0))));
  }
  function handleNetChange(v: string) {
    setNetInput(v);
    setNetTouched(true);
  }

  function handleSave() {
    setError(null);
    const owed = Number(owedInput) || 0;
    const owe = Number(oweInput) || 0;
    const typedNet = Number(netInput) || 0;
    const owedOweChanged = owed !== owedToYou || owe !== youOwe;

    let finalOwed = owed;
    let finalOwe = owe;

    if (netTouched && owedOweChanged) {
      if (Math.abs(round2(owed - owe) - round2(typedNet)) > 0.005) {
        setError(
          `${formatUsd(owed, { cents: true })} owed minus ${formatUsd(owe, { cents: true })} you owe is ${formatUsd(owed - owe, { cents: true })}, not ${formatUsd(typedNet, { cents: true })} — adjust one so they match.`,
        );
        return;
      }
    } else if (netTouched) {
      // Only Net was actually changed — collapse into whichever single-
      // sided figure it implies, rather than leaving owed/owe stale.
      finalOwed = Math.max(typedNet, 0);
      finalOwe = Math.max(-typedNet, 0);
    }

    startTransition(async () => {
      try {
        await setManualSplitwiseBalance(finalOwed, finalOwe);
        setEditing(false);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to save");
      }
    });
  }

  if (!editing) {
    return (
      <div>
        <section className="grid grid-cols-2 gap-2 md:grid-cols-3 md:gap-3.5">
          <StatTile label="You're owed" value={formatUsd(owedToYou)} tone={owedToYou > 0 ? "good" : "neutral"} />
          {/* $0 owed isn't bad news: red only when there's something to pay. */}
          <StatTile label="You owe" value={formatUsd(youOwe)} tone={youOwe > 0 ? "critical" : "neutral"} />
          <StatTile
            label="Net with friends"
            value={net === 0 ? "Settled up" : formatUsd(net, { sign: true })}
            tone={net > 0 ? "good" : net < 0 ? "critical" : "neutral"}
            caption={net > 0 ? "you get this back, eventually" : net < 0 ? "you owe this, eventually" : "nothing outstanding"}
            className="col-span-2 md:col-span-1"
          />
        </section>
      </div>
    );
  }

  return (
    <Card>
      <div className="flex items-center justify-between mb-1">
        <h3 className="text-[15px] font-semibold">Edit IOUs</h3>
        <button onClick={() => setEditing(false)} className="text-2nd text-muted hover:text-ink">
          Cancel
        </button>
      </div>
      <p className="text-2nd text-muted mb-3">
        No live Splitwise connection, so these are tracked by hand. Edit either of the first two and Net follows
        automatically — or type Net directly if that&rsquo;s all you know.
      </p>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-[12px] text-ink-secondary">You&rsquo;re owed $</span>
          <NumberInput min={0} step={0.01} value={owedInput} onChange={handleOwedChange} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] text-ink-secondary">You owe $</span>
          <NumberInput min={0} step={0.01} value={oweInput} onChange={handleOweChange} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] text-ink-secondary">Net (+owed, −owe) $</span>
          <NumberInput step={0.01} value={netInput} onChange={handleNetChange} />
        </label>
      </div>

      {error && <div className="text-2nd text-critical mt-2.5">{error}</div>}

      <Button variant="primary" onClick={handleSave} disabled={pending} className="mt-3 w-fit">
        {pending ? "Saving…" : "Save"}
      </Button>
    </Card>
  );
}
