import { useId, useState } from "react";

export interface Bar { key: string; label: string; value: number; note?: string }

/**
 * One-series column chart. Single hue (no legend), value labels only on the
 * highest bar and the last bar, hover/focus tooltip on every bar, and a
 * table view for screen readers and anyone who wants the numbers.
 */
export function BarChart({ title, bars, unit, format = (v) => String(v), tickStep }: { title: string; bars: Bar[]; unit: string; format?: (v: number) => string; tickStep?: (max: number) => number }) {
  const id = useId();
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...bars.map((b) => b.value));
  const top = bars.reduce((m, b, i) => (b.value > (bars[m]?.value ?? -1) ? i : m), 0);
  const ticks = niceTicks(max, tickStep?.(max));
  const scale = ticks[ticks.length - 1]!;
  const total = bars.reduce((n, b) => n + b.value, 0);

  return (
    <figure className="chart" aria-labelledby={`${id}-t`}>
      <figcaption className="chart__head">
        <h3 className="h4" id={`${id}-t`}>{title}</h3>
        <button className="btn btn--ghost chart__toggle" aria-pressed={table} onClick={() => setTable((t) => !t)}>{table ? "Show chart" : "Show table"}</button>
      </figcaption>
      {table ? (
        <table className="chart__table">
          <thead><tr><th scope="col">Day</th><th scope="col">{unit}</th></tr></thead>
          <tbody>{bars.map((b) => <tr key={b.key}><th scope="row">{b.note ?? b.label}</th><td>{format(b.value)}</td></tr>)}</tbody>
          <tfoot><tr><th scope="row">Total</th><td>{format(total)}</td></tr></tfoot>
        </table>
      ) : (
        <div className="chart__plot" onMouseLeave={() => setHover(null)}>
          <div className="chart__grid" aria-hidden>
            {ticks.map((t) => <span key={t} style={{ bottom: `${(t / scale) * 100}%` }}><i>{format(t)}</i></span>)}
          </div>
          <ol className="chart__bars" style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }}>
            {bars.map((b, i) => {
              const showVal = b.value > 0 && (i === top || i === bars.length - 1);
              return (
                <li key={b.key}>
                  <button
                    className={`chart__hit ${hover === i ? "is-hover" : ""}`}
                    aria-label={`${b.note ?? b.label}: ${format(b.value)} ${unit}`}
                    onMouseEnter={() => setHover(i)}
                    onFocus={() => setHover(i)}
                    onBlur={() => setHover(null)}
                  >
                    <span className="chart__col" style={{ height: `${(b.value / scale) * 100}%` }}>
                      {showVal && <b className="chart__val">{format(b.value)}</b>}
                    </span>
                  </button>
                  <span className="chart__x" aria-hidden>{b.label}</span>
                  {hover === i && (
                    <span className="chart__tip" role="presentation" style={i > bars.length / 2 ? { right: 0 } : { left: 0 }}>
                      <b>{format(b.value)}</b> <span>{unit}</span><br /><span className="muted">{b.note ?? b.label}</span>
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </figure>
  );
}

function niceTicks(max: number, fixed?: number): number[] {
  const raw = max / 3;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = fixed ?? [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  const st = Math.max(1, step);
  const out: number[] = [];
  for (let v = 0; v < max + st; v += st) { out.push(v); if (v >= max) break; }
  return out;
}
