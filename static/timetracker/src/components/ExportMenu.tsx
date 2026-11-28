import Button from '@atlaskit/button/new';
import { DropdownMenu } from '@atlaskit/dropdown-menu/dropdown-menu';
import { DropdownItem, DropdownItemGroup } from '@atlaskit/dropdown-menu';
import ChevronDownIcon from '@atlaskit/icon/core/chevron-down';
import Tooltip from '@atlaskit/tooltip';
import { csvFileName, downloadCsv, incompleteNoteRows, pivotToCsv, timesheetToCsv, worklogsToCsv, type CsvCell } from '../lib/csv';
import { parseJiraTimestamp, timeInZone } from '../lib/timezone';
import type { PivotResult } from '../lib/pivot';
import type { TimesheetResult } from '../lib/timesheet';
import type { DateRange, DurationFormat, ViewMode, Worklog } from '../types';

export interface ExportMenuProps {
  view: ViewMode;
  range: DateRange;
  durationFormat: DurationFormat;
  timeZone: string;
  timesheet: TimesheetResult;
  pivot: PivotResult;
  worklogs: Worklog[];
  /** Nothing loaded yet: the menu is disabled. */
  isDisabled: boolean;
  /** Some chunk is still loading: the menu is disabled until the data is complete. */
  isLoading: boolean;
  /** Date ranges that failed to load: the files get a note saying they are incomplete. */
  failedRanges: DateRange[];
}

export function ExportMenu(props: ExportMenuProps) {
  const { view, range, durationFormat, timeZone, timesheet, pivot, worklogs, isDisabled, isLoading, failedRanges } = props;
  if (isDisabled || isLoading) {
    const button = (
      <Button iconAfter={ChevronDownIcon} isDisabled>
        Export
      </Button>
    );
    if (!isLoading) return button;
    return (
      <Tooltip content="Export is available when loading has finished" position="bottom">
        {(tooltipProps) => (
          <span {...tooltipProps} tabIndex={0}>
            {button}
          </span>
        )}
      </Tooltip>
    );
  }

  const note = incompleteNoteRows(failedRanges);
  const download = (kind: string, rows: CsvCell[][]) =>
    downloadCsv(csvFileName(kind, range.startDate, range.endDate), [...note, ...rows]);

  const exportCurrent = () => {
    if (view === 'timesheet') download('timesheet', timesheetToCsv(timesheet, durationFormat));
    else download('report', pivotToCsv(pivot, durationFormat));
  };

  const exportWorklogs = () => {
    const rows = worklogsToCsv(worklogs, (w) => {
      const ms = parseJiraTimestamp(w.started);
      return Number.isNaN(ms) ? '' : timeInZone(ms, timeZone);
    });
    download('worklogs', rows);
  };

  return (
    <DropdownMenu trigger="Export" placement="bottom-end">
      <DropdownItemGroup
        title={failedRanges.length ? 'Download CSV (incomplete: some dates failed to load)' : 'Download CSV'}
      >
        <DropdownItem
          description={view === 'timesheet' ? 'The timesheet grid as shown' : 'The report table as shown'}
          onClick={exportCurrent}
        >
          Current view (CSV)
        </DropdownItem>
        <DropdownItem description="One row per worklog, with comments" onClick={exportWorklogs}>
          All worklogs (CSV)
        </DropdownItem>
      </DropdownItemGroup>
    </DropdownMenu>
  );
}
