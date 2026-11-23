import Select from '@atlaskit/select';
import { DIMENSIONS } from '../lib/pivot';
import type { Dimension, PivotConfig, TimesheetConfig, TimesheetGroup, ViewMode } from '../types';

interface Option<V extends string> {
  label: string;
  value: V;
}

const GROUP_OPTIONS: Option<TimesheetGroup>[] = [
  { value: 'person', label: 'User' },
  { value: 'issue', label: 'Issue' },
];

const ALL_DIMENSIONS: Option<Dimension>[] = DIMENSIONS.map((d) => ({ value: d.value, label: d.label }));
const ROW_DIMENSIONS = ALL_DIMENSIONS.filter((d) => d.value !== 'none') as Option<Exclude<Dimension, 'none'>>[];

type Axis = keyof PivotConfig;
const AXES: Axis[] = ['rowsBy', 'subRowsBy', 'colsBy'];

/**
 * Set one pivot axis and keep the three axes distinct: when the new value is
 * already used on another axis, that axis takes the old value of the changed
 * axis (a swap) or, if that is not possible, falls back to None (rows: the
 * first unused dimension, because rows cannot be None).
 */
export function setPivotAxis(config: PivotConfig, axis: Axis, value: Dimension): PivotConfig {
  if (axis === 'rowsBy' && value === 'none') return config;
  const next = { ...config, [axis]: value } as PivotConfig;
  if (value === 'none') return next;
  const old = config[axis];
  for (const other of AXES) {
    if (other === axis || next[other] !== value) continue;
    if (other === 'rowsBy') {
      const used = new Set<Dimension>([next.subRowsBy, next.colsBy]);
      const fallback = ROW_DIMENSIONS.find((d) => !used.has(d.value))?.value ?? 'person';
      next.rowsBy = old !== 'none' ? (old as Exclude<Dimension, 'none'>) : fallback;
    } else {
      next[other] = old;
    }
  }
  return next;
}

function selectStyles() {
  return { menuPortal: (base: object) => ({ ...base, zIndex: 510 }) };
}

function DimensionSelect<V extends Dimension>({
  id,
  label,
  options,
  value,
  onChange,
  width = 'tr-select-md',
}: {
  id: string;
  label: string;
  options: Option<V>[];
  value: V;
  onChange(v: V): void;
  width?: string;
}) {
  return (
    <div className="tr-inline-field">
      <label className="tr-label" htmlFor={id}>
        {label}
      </label>
      <div className={width}>
        <Select<Option<V>>
          inputId={id}
          spacing="compact"
          options={options}
          value={options.find((o) => o.value === value) ?? null}
          onChange={(o) => o && onChange(o.value)}
          isSearchable={false}
          menuPortalTarget={document.body}
          styles={selectStyles()}
        />
      </div>
    </div>
  );
}

export interface GroupingControlsProps {
  view: ViewMode;
  timesheet: TimesheetConfig;
  pivot: PivotConfig;
  onTimesheetChange(config: TimesheetConfig): void;
  onPivotChange(config: PivotConfig): void;
}

export function GroupingControls({ view, timesheet, pivot, onTimesheetChange, onPivotChange }: GroupingControlsProps) {
  if (view === 'timesheet') {
    return (
      <div className="tr-toolbar-row" role="group" aria-label="Grouping">
        <DimensionSelect
          id="tr-group-by"
          label="Group by"
          options={GROUP_OPTIONS}
          value={timesheet.groupBy}
          onChange={(groupBy) => onTimesheetChange({ ...timesheet, groupBy })}
          width="tr-select-sm"
        />
      </div>
    );
  }
  return (
    <div className="tr-toolbar-row" role="group" aria-label="Grouping">
      <DimensionSelect
        id="tr-pivot-rows"
        label="Rows"
        options={ROW_DIMENSIONS}
        value={pivot.rowsBy}
        onChange={(v) => onPivotChange(setPivotAxis(pivot, 'rowsBy', v))}
      />
      <DimensionSelect
        id="tr-pivot-subrows"
        label="Then by"
        options={ALL_DIMENSIONS}
        value={pivot.subRowsBy}
        onChange={(v) => onPivotChange(setPivotAxis(pivot, 'subRowsBy', v))}
      />
      <DimensionSelect
        id="tr-pivot-cols"
        label="Columns"
        options={ALL_DIMENSIONS}
        value={pivot.colsBy}
        onChange={(v) => onPivotChange(setPivotAxis(pivot, 'colsBy', v))}
      />
    </div>
  );
}
