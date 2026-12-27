"use client";

import { useEffect, useState } from "react";
import { computeSplitShare, type SplitMode, type SplitModeInputs } from "@/lib/split-amount";
import { NumberInput } from "@/components/ui/number-input";

const MODES: { value: SplitMode; label: string }[] = [
  { value: "fixed", label: "I know my share" },
  { value: "equal", label: "Equal" },
  { value: "percent", label: "Percentage" },
];

/**
 * The three-mode (fixed / equal / percent) share calculator, shared
 * between the "mark an existing row as split" editor and the "add
 * transaction — split a total" form. `totalAmount` is a controlled prop
 * rather than owned here, since one caller already knows it (the original
 * charge) and the other derives it live from a sibling input.
 */
export function SplitAmountFields({
  totalAmount,
  onShareChange,
}: {
  totalAmount: number;
  onShareChange: (share: number | null) => void;
}) {
  const [mode, setMode] = useState<SplitMode>("fixed");
  const [inputs, setInputs] = useState<SplitModeInputs>({});

  const share = computeSplitShare(totalAmount, mode, inputs);
  // computeSplitShare already refuses a fixed share bigger than a known
  // total (returns null, same as any other invalid input) — this just
  // recovers the specific reason so the message says what actually went
  // wrong instead of the generic "enter a value."
  const fixedInput = Number(inputs.fixed);
  const overShare = mode === "fixed" && totalAmount > 0 && Number.isFinite(fixedInput) && fixedInput > totalAmount;

  useEffect(() => {
    onShareChange(share);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [share]);

  function setField(field: keyof SplitModeInputs, value: string) {
    setInputs((prev) => ({ ...prev, [field]: value }));
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1 bg-paper border border-line rounded-xl p-0.5 w-fit">
        {MODES.map((m) => (
          <button
            key={m.value}
            type="button"
            onClick={() => setMode(m.value)}
            className={`px-2.5 py-1 rounded-lg text-2nd font-semibold transition-colors ${
              m.value === mode ? "bg-[var(--accent-soft)] text-accent" : "text-ink-secondary hover:text-ink"
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        {mode === "equal" && (
          <label className="flex items-center gap-1.5 text-2nd text-ink-secondary">
            Split among
            <NumberInput min={1} step={1} placeholder="3" value={inputs.people ?? ""} onChange={(v) => setField("people", v)} className="w-24" />
            people (including you)
          </label>
        )}
        {mode === "percent" && (
          <label className="flex items-center gap-1.5 text-2nd text-ink-secondary">
            Your share is
            <NumberInput
              min={0}
              max={100}
              step={0.1}
              placeholder="33"
              value={inputs.percent ?? ""}
              onChange={(v) => setField("percent", v)}
              className="w-24"
            />
            %
          </label>
        )}
        {mode === "fixed" && (
          <label className="flex items-center gap-1.5 text-2nd text-ink-secondary">
            Your share is $
            <NumberInput min={0} step={0.01} placeholder="30.00" value={inputs.fixed ?? ""} onChange={(v) => setField("fixed", v)} className="w-28" />
          </label>
        )}

        <span className={`text-2nd ${overShare ? "text-critical" : "text-ink-secondary"}`}>
          {share != null ? (
            <>
              Your share: <span className="font-semibold text-ink">${share.toFixed(2)}</span>
              {totalAmount > 0 && <> of ${totalAmount.toFixed(2)}</>}
            </>
          ) : overShare ? (
            `Your share can't be more than the $${totalAmount.toFixed(2)} total`
          ) : totalAmount <= 0 && mode !== "fixed" ? (
            "Enter a total amount above"
          ) : (
            "Enter a value"
          )}
        </span>
      </div>
    </div>
  );
}
