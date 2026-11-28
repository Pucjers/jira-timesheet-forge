import type { ReactNode } from 'react';
import InformationIcon from '@atlaskit/icon/core/status-information';
import { formatDuration } from '../lib/duration';
import type { DurationFormat } from '../types';

export interface SummaryStats {
  totalSeconds: number;
  worklogs: number;
  issues: number;
  people: number;
}

export interface SummaryBarProps {
  stats: SummaryStats;
  durationFormat: DurationFormat;
  /** The pivot uses labels/components, so cells can add up to more than the total. */
  inflated: boolean;
  /** <StatusLegend/> when the timesheet with a target is shown. */
  legend?: ReactNode;
}

function plural(n: number, one: string, many: string = `${one}s`): string {
  return `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
}

export function SummaryBar({ stats, durationFormat, inflated, legend }: SummaryBarProps) {
  return (
    <div className="tr-summary">
      <div className="tr-summary-stats" aria-label="Summary">
        <span>
          Total <span className="tr-summary-total">{formatDuration(stats.totalSeconds, durationFormat)}</span>
        </span>
        <span aria-hidden="true">·</span>
        <span>{plural(stats.worklogs, 'worklog')}</span>
        <span aria-hidden="true">·</span>
        <span>{plural(stats.issues, 'issue')}</span>
        <span aria-hidden="true">·</span>
        <span>{plural(stats.people, 'person', 'people')}</span>
      </div>
      {inflated && (
        <div className="tr-summary-note">
          <InformationIcon label="Note" size="small" color="currentColor" />
          Hours are counted under each label/component, so columns can add up to more than the total.
        </div>
      )}
      {legend}
    </div>
  );
}
