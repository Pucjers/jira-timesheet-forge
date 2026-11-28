import { useState } from 'react';
import { IconButton } from '@atlaskit/button/new';
import Popup from '@atlaskit/popup';
import Textfield from '@atlaskit/textfield';
import Toggle from '@atlaskit/toggle';
import SettingsIcon from '@atlaskit/icon/core/settings';
import ErrorIcon from '@atlaskit/icon/core/status-error';
import { formatDuration, parseTargetHours } from '../lib/duration';

export interface SettingsValues {
  /** Expected hours per working day; 0 turns off under/over colouring. */
  targetHoursPerDay: number;
  showEmptyPeople: boolean;
  hideWeekends: boolean;
}

export interface SettingsPopupProps {
  values: SettingsValues;
  onChange(values: SettingsValues): void;
}

/** Stored hours as shown in the field: at most 2 decimals (7.333… -> "7.33"). */
function hoursText(hours: number): string {
  return String(Number(hours.toFixed(2)));
}

export function SettingsPopup({ values, onChange }: SettingsPopupProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [hoursDraft, setHoursDraft] = useState(hoursText(values.targetHoursPerDay));
  const [hoursError, setHoursError] = useState<string | null>(null);

  const open = () => {
    setHoursDraft(hoursText(values.targetHoursPerDay));
    setHoursError(null);
    setIsOpen(true);
  };

  const onHoursChange = (text: string) => {
    setHoursDraft(text);
    const n = parseTargetHours(text);
    if (n === null) {
      setHoursError('Enter a number of hours from 0 to 24.');
      return;
    }
    setHoursError(null);
    if (n !== values.targetHoursPerDay) onChange({ ...values, targetHoursPerDay: n });
  };

  return (
    <Popup
      isOpen={isOpen}
      onClose={() => setIsOpen(false)}
      placement="bottom-end"
      role="dialog"
      label="Report settings"
      content={() => (
        <div className="tr-popup">
          <h3 className="tr-popup-section-title">Report settings</h3>
          <div className="tr-field">
            <label className="tr-label" htmlFor="tr-settings-target">
              Expected hours per working day
            </label>
            <Textfield
              id="tr-settings-target"
              type="number"
              min={0}
              max={24}
              step="any"
              isCompact
              width="xsmall"
              value={hoursDraft}
              isInvalid={!!hoursError}
              aria-describedby="tr-settings-target-help"
              onChange={(e) => onHoursChange(e.currentTarget.value)}
              onBlur={() => {
                if (hoursError) {
                  setHoursDraft(hoursText(values.targetHoursPerDay));
                  setHoursError(null);
                }
              }}
            />
            {hoursError ? (
              <span className="tr-inline-error" role="alert">
                <ErrorIcon label="Error" size="small" color="currentColor" />
                {hoursError}
              </span>
            ) : (
              <span className="tr-field-help" id="tr-settings-target-help">
                {values.targetHoursPerDay > 0 ? `= ${formatDuration(values.targetHoursPerDay * 3600, 'hm')} a day. ` : ''}
                Monday to Friday. Set 0 to turn off under/over highlighting.
              </span>
            )}
          </div>
          <div className="tr-toggle-row">
            <label htmlFor="tr-settings-empty-people">
              Show people with no time logged
            </label>
            <Toggle
              id="tr-settings-empty-people"
              isChecked={values.showEmptyPeople}
              onChange={() => onChange({ ...values, showEmptyPeople: !values.showEmptyPeople })}
            />
          </div>
          <div className="tr-toggle-row">
            <label htmlFor="tr-settings-hide-weekends">
              Hide weekends
            </label>
            <Toggle
              id="tr-settings-hide-weekends"
              isChecked={values.hideWeekends}
              onChange={() => onChange({ ...values, hideWeekends: !values.hideWeekends })}
            />
          </div>
          <span className="tr-field-help">
            Settings are saved in this browser. People with no time are listed in the timesheet grouped by user.
          </span>
        </div>
      )}
      trigger={(triggerProps) => (
        <IconButton
          {...triggerProps}
          icon={SettingsIcon}
          label="Report settings"
          isSelected={isOpen}
          onClick={() => (isOpen ? setIsOpen(false) : open())}
        />
      )}
    />
  );
}
