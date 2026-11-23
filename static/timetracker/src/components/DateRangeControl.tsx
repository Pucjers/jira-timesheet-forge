import { useState } from 'react';
import Button, { IconButton } from '@atlaskit/button/new';
import { DatePicker } from '@atlaskit/datetime-picker';
import Popup from '@atlaskit/popup';
import CalendarIcon from '@atlaskit/icon/core/calendar';
import ChevronLeftIcon from '@atlaskit/icon/core/chevron-left';
import ChevronRightIcon from '@atlaskit/icon/core/chevron-right';
import ErrorIcon from '@atlaskit/icon/core/status-error';
import {
  addDays,
  detectPreset,
  diffDays,
  formatRangeLabel,
  isValidIsoDate,
  monthEnd,
  monthStart,
  presetRange,
  shiftRange,
  weekEnd,
  weekStart,
} from '../lib/dates';
import type { DateRange, IsoDate, RangePreset } from '../types';

const MAX_RANGE_DAYS = 366;

const PRESETS: { value: Exclude<RangePreset, 'custom'>; label: string }[] = [
  { value: 'thisWeek', label: 'This week' },
  { value: 'lastWeek', label: 'Last week' },
  { value: 'thisMonth', label: 'This month' },
  { value: 'lastMonth', label: 'Last month' },
];

export interface DateRangeControlProps {
  range: DateRange;
  /** Today in the viewer's Jira time zone. */
  today: IsoDate;
  onChange(range: DateRange): void;
}

function isWholeMonths(r: DateRange): boolean {
  return r.startDate === monthStart(r.startDate) && r.endDate === monthEnd(r.endDate);
}

function isWholeWeeks(r: DateRange): boolean {
  return r.startDate === weekStart(r.startDate) && r.endDate === weekEnd(r.endDate);
}

/**
 * "Today": the current period of the same kind. Whole months -> this month,
 * whole weeks -> this week, anything else -> the same length ending today.
 * Months are checked first, matching shiftRange().
 */
function currentPeriod(range: DateRange, today: IsoDate): DateRange {
  if (isWholeMonths(range)) return presetRange('thisMonth', today);
  if (isWholeWeeks(range)) return presetRange('thisWeek', today);
  const length = diffDays(range.startDate, range.endDate) + 1;
  return { startDate: addDays(today, -(length - 1)), endDate: today };
}

function sameRange(a: DateRange, b: DateRange): boolean {
  return a.startDate === b.startDate && a.endDate === b.endDate;
}

export function DateRangeControl({ range, today, onChange }: DateRangeControlProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [draftStart, setDraftStart] = useState(range.startDate);
  const [draftEnd, setDraftEnd] = useState(range.endDate);
  const [error, setError] = useState<string | null>(null);

  const activePreset = detectPreset(range, today);
  const todayRange = currentPeriod(range, today);
  const label = formatRangeLabel(range);

  const open = () => {
    setDraftStart(range.startDate);
    setDraftEnd(range.endDate);
    setError(null);
    setIsOpen(true);
  };

  const choose = (r: DateRange) => {
    setIsOpen(false);
    if (!sameRange(r, range)) onChange(r);
  };

  const applyCustom = () => {
    if (!isValidIsoDate(draftStart) || !isValidIsoDate(draftEnd)) {
      setError('Choose both a start and an end date.');
      return;
    }
    if (draftEnd < draftStart) {
      setError('The end date must be on or after the start date.');
      return;
    }
    if (diffDays(draftStart, draftEnd) + 1 > MAX_RANGE_DAYS) {
      setError(`Choose a period of at most ${MAX_RANGE_DAYS} days.`);
      return;
    }
    choose({ startDate: draftStart, endDate: draftEnd });
  };

  return (
    <div className="tr-date-range" role="group" aria-label="Date range">
      <IconButton
        icon={ChevronLeftIcon}
        label="Previous period"
        appearance="subtle"
        onClick={() => onChange(shiftRange(range, -1))}
      />
      <Popup
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        placement="bottom-start"
        role="dialog"
        label="Choose a date range"
        content={() => (
          <div className="tr-popup">
            <div className="tr-popup-section">
              <h3 className="tr-popup-section-title">Quick ranges</h3>
              <div className="tr-preset-list">
                {PRESETS.map((p) => {
                  const selected = activePreset === p.value;
                  return (
                    <Button
                      key={p.value}
                      appearance="subtle"
                      shouldFitContainer
                      isSelected={selected}
                      aria-pressed={selected}
                      onClick={() => choose(presetRange(p.value, today))}
                    >
                      {p.label}
                    </Button>
                  );
                })}
              </div>
            </div>
            <div className="tr-popup-section">
              <h3 className="tr-popup-section-title">Custom range</h3>
              <div className="tr-form-row">
                <div className="tr-field">
                  <label className="tr-label" htmlFor="tr-range-start">
                    Start date
                  </label>
                  <DatePicker
                    id="tr-range-start"
                    value={draftStart}
                    onChange={(v) => {
                      setDraftStart(v);
                      setError(null);
                    }}
                    dateFormat="D MMM YYYY"
                    placeholder="Start date"
                    weekStartDay={1}
                    spacing="compact"
                    isInvalid={!!error}
                  />
                </div>
                <div className="tr-field">
                  <label className="tr-label" htmlFor="tr-range-end">
                    End date
                  </label>
                  <DatePicker
                    id="tr-range-end"
                    value={draftEnd}
                    onChange={(v) => {
                      setDraftEnd(v);
                      setError(null);
                    }}
                    dateFormat="D MMM YYYY"
                    placeholder="End date"
                    weekStartDay={1}
                    spacing="compact"
                    isInvalid={!!error}
                  />
                </div>
              </div>
              {error && (
                <div className="tr-inline-error" role="alert">
                  <ErrorIcon label="Error" size="small" color="currentColor" />
                  {error}
                </div>
              )}
              <div className="tr-popup-actions">
                <Button appearance="subtle" onClick={() => setIsOpen(false)}>
                  Cancel
                </Button>
                <Button appearance="primary" onClick={applyCustom}>
                  Apply
                </Button>
              </div>
            </div>
          </div>
        )}
        trigger={(triggerProps) => (
          <Button
            {...triggerProps}
            iconBefore={CalendarIcon}
            isSelected={isOpen}
            onClick={() => (isOpen ? setIsOpen(false) : open())}
          >
            <span className="tr-date-label">{label}</span>
          </Button>
        )}
      />
      <IconButton
        icon={ChevronRightIcon}
        label="Next period"
        appearance="subtle"
        onClick={() => onChange(shiftRange(range, 1))}
      />
      <Button isDisabled={sameRange(todayRange, range)} onClick={() => onChange(todayRange)}>
        Today
      </Button>
    </div>
  );
}
