/**
 * The account's numbers as one ruled strip rather than three boxes: they are
 * a single statement, read left to right, and on a phone top to bottom.
 */
export function Figures({
  figures,
}: {
  figures: { label: string; value: string; note: string }[];
}) {
  return (
    <dl className="grid border-y border-border-subtle sm:grid-cols-3">
      {figures.map((figure) => (
        <div
          key={figure.label}
          className="border-border-subtle py-4 not-first:border-t sm:px-6 sm:py-5 sm:not-first:border-t-0 sm:not-first:border-l sm:first:pl-0"
        >
          <dt className="text-sm text-ink-soft">{figure.label}</dt>
          <dd className="font-display mt-2 text-4xl">{figure.value}</dd>
          <dd className="mt-1.5 text-sm text-ink-soft">{figure.note}</dd>
        </div>
      ))}
    </dl>
  );
}
