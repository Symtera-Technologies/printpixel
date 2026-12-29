/**
 * A star rating. Drawn as a clipped overlay rather than five separate glyphs,
 * so a 4.3 shows as four and a bit instead of being rounded to something the
 * reviews do not say.
 *
 * The number is the accessible value; the stars themselves are decorative.
 */
export function Stars({
  value,
  size = "sm",
  className,
}: {
  value: number;
  size?: "sm" | "md";
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(5, value));
  const px = size === "md" ? 18 : 14;

  return (
    <span
      className={className}
      style={{ display: "inline-flex", alignItems: "center" }}
    >
      <span
        aria-hidden="true"
        style={{
          position: "relative",
          display: "inline-block",
          lineHeight: 1,
          fontSize: px,
          letterSpacing: "0.1em",
        }}
      >
        <span style={{ color: "var(--border-subtle)" }}>★★★★★</span>
        <span
          style={{
            position: "absolute",
            inset: 0,
            width: `${(clamped / 5) * 100}%`,
            overflow: "hidden",
            whiteSpace: "nowrap",
            // Process yellow: the one ink that reads as a star on black.
            color: "#ffed00",
          }}
        >
          ★★★★★
        </span>
      </span>
    </span>
  );
}

export function RatingSummary({
  average,
  count,
  size = "sm",
}: {
  average: number | null;
  count: number;
  size?: "sm" | "md";
}) {
  if (average === null || count === 0) return null;

  return (
    <span className="inline-flex items-center gap-1.5">
      <Stars value={average} size={size} />
      <span className="text-sm text-ink-soft">
        {average.toFixed(1)} ({count})
      </span>
    </span>
  );
}
