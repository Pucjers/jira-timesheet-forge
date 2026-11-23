import type { ReactNode } from 'react';
import Button, { IconButton } from '@atlaskit/button/new';
import Tooltip from '@atlaskit/tooltip';
import RefreshIcon from '@atlaskit/icon/core/refresh';
import type { DurationFormat, ViewMode } from '../types';

export interface ToolbarProps {
  view: ViewMode;
  onViewChange(view: ViewMode): void;
  durationFormat: DurationFormat;
  onDurationFormatChange(format: DurationFormat): void;
  onRefresh(): void;
  isLoading: boolean;
  /** <DateRangeControl/> */
  dateControl: ReactNode;
  /** <FilterBar/> */
  filters: ReactNode;
  /** <GroupingControls/> */
  grouping: ReactNode;
}

const VIEWS: { value: ViewMode; label: string; hint: string }[] = [
  { value: 'timesheet', label: 'Timesheet', hint: 'Day-by-day grid per user or issue' },
  { value: 'pivot', label: 'Report', hint: 'Totals grouped by any two dimensions' },
];

const FORMATS: { value: DurationFormat; label: string; hint: string }[] = [
  { value: 'hm', label: '1h 30m', hint: 'Show hours and minutes' },
  { value: 'decimal', label: '1.5h', hint: 'Show decimal hours' },
];

/** A row of mutually exclusive compact buttons (pressed state via aria-pressed). */
function Segmented<V extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: V;
  options: { value: V; label: string; hint: string }[];
  onChange(v: V): void;
}) {
  return (
    <div className="tr-toggle-group" role="group" aria-label={label}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Tooltip key={o.value} content={o.hint} position="bottom">
            {(tooltipProps) => (
              <Button
                {...tooltipProps}
                appearance="subtle"
                isSelected={selected}
                aria-pressed={selected}
                onClick={() => !selected && onChange(o.value)}
              >
                {o.label}
              </Button>
            )}
          </Tooltip>
        );
      })}
    </div>
  );
}

export function Toolbar({
  view,
  onViewChange,
  durationFormat,
  onDurationFormatChange,
  onRefresh,
  isLoading,
  dateControl,
  filters,
  grouping,
}: ToolbarProps) {
  return (
    <div className="tr-toolbar">
      <div className="tr-toolbar-row">
        <Segmented label="View" value={view} options={VIEWS} onChange={onViewChange} />
        {dateControl}
        <div className="tr-toolbar-spacer" />
        <Segmented label="Duration format" value={durationFormat} options={FORMATS} onChange={onDurationFormatChange} />
        <IconButton
          icon={RefreshIcon}
          label={isLoading ? 'Refreshing…' : 'Reload data from Jira'}
          appearance="subtle"
          onClick={onRefresh}
        />
      </div>
      <div className="tr-toolbar-row">
        {filters}
        <div className="tr-toolbar-spacer" />
        {grouping}
      </div>
    </div>
  );
}
