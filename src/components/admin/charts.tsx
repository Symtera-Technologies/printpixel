/**
 * The two chart shapes the reports need, hand-drawn.
 *
 * No chart library: both of these are a path and some divs, and Recharts would
 * be ~100KB and a `'use client'` boundary in an admin that currently ships
 * almost no JavaScript. They render in a server component and theme off the
 * `.viz` custom properties in globals.css.
 *
 * Interaction is a native `<title>` per mark -- a real tooltip, and one a
 * screen reader reads out -- plus the fact that every number worth having is
 * also printed as text. There is no crosshair or drill-down.
 */

/** A chart with nothing in it still has to say so, in the space it would fill. */
function Empty({ height }: { height: string }) {
  return (
    <div
      className={`flex ${height} items-center justify-center rounded-lg border border-dashed border-zinc-200 text-sm text-zinc-500 dark:border-zinc-800 dark:text-zinc-400`}
    >
      Nothing in this period
    </div>
  );
}

export type TrendDatum = {
  /** `yyyy-mm-dd`, the start of the bucket. */
  bucket: string;
  value: number;
  /** Already formatted -- the chart does not know about currency. */
  label: string;
};

/**
 * One series over time.
 *
 * No legend, because there is one line and the heading above it names what the
 * line is. Labels are deliberately selective -- first, last and peak -- since
 * a number on every point is noise at 30 points and illegible at 90.
 */
export function TrendLine({
  points,
  caption,
}: {
  points: TrendDatum[];
  caption?: string;
}) {
  if (points.length === 0) return <Empty height="h-44" />;

  const width = 600;
  const height = 160;
  const padTop = 12;
  const padBottom = 22;
  const plot = height - padTop - padBottom;

  const max = Math.max(...points.map((point) => point.value), 1);
  // Inset by the marker radius: at x=0 and x=width the end dots, and half the
  // stroke, fall outside the viewBox and get sliced down the middle.
  const inset = 6;
  const span = width - inset * 2;
  // A single bucket has no line to draw, so it sits in the middle instead of
  // dividing by zero.
  const step = points.length > 1 ? span / (points.length - 1) : 0;
  const x = (index: number) =>
    inset + (points.length > 1 ? index * step : span / 2);
  const y = (value: number) => padTop + plot - (value / max) * plot;

  const path = points
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"}${x(index)},${y(point.value)}`,
    )
    .join(" ");

  const peak = points.reduce(
    (best, point, index) => (point.value > points[best].value ? index : best),
    0,
  );
  const marked = new Set([0, points.length - 1, peak]);

  return (
    <figure className="viz">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={caption ?? "Trend"}
        className="h-44 w-full"
      >
        {/* Recessive grid: three lines, no axis box, no ticks. */}
        {[0, 0.5, 1].map((fraction) => (
          <line
            key={fraction}
            x1={0}
            x2={width}
            y1={padTop + plot * fraction}
            y2={padTop + plot * fraction}
            stroke="var(--viz-grid)"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        ))}

        <path
          d={path}
          fill="none"
          stroke="var(--viz-series)"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />

        {points.map((point, index) => (
          <g key={point.bucket}>
            {marked.has(index) ? (
              <circle
                cx={x(index)}
                cy={y(point.value)}
                r={4}
                fill="var(--viz-series)"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {/*
             * An invisible target far wider than the 2px line, so the tooltip
             * is reachable with a mouse. preserveAspectRatio="none" stretches
             * x, which is why this is a rect and not a circle.
             */}
            <rect
              x={x(index) - Math.max(step / 2, 4)}
              y={0}
              width={Math.max(step, 8)}
              height={height}
              fill="transparent"
            >
              <title>{`${point.bucket}: ${point.label}`}</title>
            </rect>
          </g>
        ))}
      </svg>

      {/* The axis, as text: the SVG is stretched on x, so type inside it would
          be stretched with it. */}
      <figcaption className="mt-1 flex justify-between text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
        <span>{points[0].bucket}</span>
        <span className="font-medium text-zinc-700 dark:text-zinc-300">
          peak {points[peak].label}
        </span>
        <span>{points[points.length - 1].bucket}</span>
      </figcaption>
    </figure>
  );
}

export type BarDatum = {
  label: string;
  value: number;
  /** Already formatted for display. */
  display: string;
  /** Second line under the label, e.g. "3 cancelled". */
  note?: string;
  tone?: "series" | "good" | "warning" | "critical" | "muted";
};

const TONE: Record<NonNullable<BarDatum["tone"]>, string> = {
  series: "var(--viz-series)",
  good: "var(--viz-good)",
  warning: "var(--viz-warning)",
  critical: "var(--viz-critical)",
  muted: "var(--viz-muted)",
};

/**
 * A ranked list with a bar behind each row.
 *
 * Divs rather than SVG: it is a list that happens to be measured, the text has
 * to wrap and align like text, and the bar is one more element. Every row is
 * direct-labelled with its name and value, so colour never carries meaning --
 * which is what lets the status tones be used here at all.
 */
export function BarList({ items }: { items: BarDatum[] }) {
  if (items.length === 0) return <Empty height="h-24" />;

  const max = Math.max(...items.map((item) => item.value), 1);

  return (
    <ul className="viz space-y-2.5">
      {/*
       * Keyed by position, not label: two variants of the same product share a
       * name, and the dead-stock list shows them as separate rows.
       */}
      {items.map((item, index) => (
        <li key={index} className="space-y-1">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate text-zinc-700 dark:text-zinc-300">
              {item.label}
            </span>
            <span className="shrink-0 font-medium text-zinc-900 tabular-nums dark:text-zinc-100">
              {item.display}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
            <div
              className="h-full rounded-full"
              style={{
                width: `${Math.max((item.value / max) * 100, item.value > 0 ? 2 : 0)}%`,
                backgroundColor: TONE[item.tone ?? "series"],
              }}
            />
          </div>
          {item.note ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {item.note}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
