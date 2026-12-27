/** The 6-digit code from an authenticator app. */
export function CodeInput({
  id,
  value,
  onChange,
  autoFocus,
  className = "",
}: {
  id: string;
  value: string;
  onChange: (code: string) => void;
  autoFocus?: boolean;
  className?: string;
}) {
  return (
    <input
      id={id}
      inputMode="numeric"
      autoComplete="one-time-code"
      required
      autoFocus={autoFocus}
      value={value}
      // Apps show it as "123 456".
      onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
      className={`block rounded-lg border border-line bg-paper px-3 py-2 text-[16px] tracking-[0.3em] tabular-nums outline-none focus:border-accent ${className}`}
    />
  );
}
