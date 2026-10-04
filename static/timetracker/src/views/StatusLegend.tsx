// Inline legend for the timesheet's daily status colours. Colour is never the
// only signal: each swatch has a text label and cells carry tooltips/aria text.
import { formatDuration } from '../lib/duration';
import type { DurationFormat } from '../types';
import './tables.css';

export interface StatusLegendProps {
  /** Expected seconds per working day; <= 0 hides the legend. */
  targetSeconds: number;
  /** "1h 30m" vs decimal hours, as everywhere else in the report. */
  durationFormat: DurationFormat;
}

export function StatusLegend({ targetSeconds, durationFormat }: StatusLegendProps): JSX.Element | null {
  if (!(targetSeconds > 0)) return null;
  const t = formatDuration(targetSeconds, durationFormat);
  const items: { status: string; label: string; title: string }[] = [
    { status: 'missing', label: 'Missing', title: 'Past working day with nothing logged' },
    { status: 'under', label: `Under ${t}`, title: `Working day with less than ${t} logged` },
    { status: 'met', label: t, title: `Working day with exactly ${t} logged` },
    { status: 'over', label: `Over ${t}`, title: `Working day with more than ${t} logged` },
    { status: 'weekend-logged', label: 'Weekend', title: 'Time logged on a Saturday or Sunday' },
  ];
  return (
    <ul className="tt-legend" aria-label="Daily status legend">
      {items.map((it) => (
        <li key={it.status} className="tt-legend-item" title={it.title}>
          <span className={`tt-legend-swatch st-${it.status}`} aria-hidden="true" />
          <span>{it.label}</span>
        </li>
      ))}
    </ul>
  );
}
