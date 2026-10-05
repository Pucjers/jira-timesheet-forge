// "Log time" / "Edit worklog" dialog. Fields follow the core set used by
// Tempo, Clockwork and Worklogs: issue, date, (optional) start time, time
// spent, comment. The worklog's `started` is built in the viewer's Jira time
// zone, so a worklog logged at 23:30 lands on the day the user picked.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import Button from '@atlaskit/button/new';
import { DatePicker } from '@atlaskit/datetime-picker';
import { ErrorMessage, HelperMessage, Label, RequiredAsterisk } from '@atlaskit/form';
import Modal, { ModalBody, ModalFooter, ModalHeader, ModalTitle } from '@atlaskit/modal-dialog';
import SectionMessage from '@atlaskit/section-message';
import TextArea from '@atlaskit/textarea';
import Textfield from '@atlaskit/textfield';
import { api, issueUrl, openIssue } from '../bridge';
import { isValidIsoDate } from '../lib/dates';
import { formatDuration, formatDurationInput, parseDuration, parseEditedDuration } from '../lib/duration';
import { AppError, describeError, toAppError } from '../lib/errors';
import { formatJiraStarted, isValidTime, parseJiraTimestamp, timeInZone, todayInZone } from '../lib/timezone';
import type { AddWorklogPayload, DurationFormat, IsoDate, IssuePick, Worklog, WorklogChange } from '../types';
import { IssuePicker, type IssuePickerHandle } from './IssuePicker';
import './dialogs.css';

export interface LogTimeModalProps {
  mode: 'create' | 'edit';
  /** Required in edit mode. */
  worklog?: Worklog;
  prefill?: { date: IsoDate; issueKey?: string; issueSummary?: string };
  timeZone: string;
  /** Restrict issue suggestions to these projects (project page). */
  projectKeys?: string[];
  /** The current user's recently used issues from loaded data, shown before typing. */
  recentIssues: IssuePick[];
  durationFormat: DurationFormat;
  /** Called after a successful add/update (the component calls api.addWorklog/updateWorklog itself). */
  onSaved(change: WorklogChange): void;
  onClose(): void;
}

const DEFAULT_START = '09:00';

/** "9:30", "930", "0930", "9.30", "9" -> "09:30" / "09:00"; anything else is returned trimmed. */
function normalizeTime(input: string): string {
  const s = input.trim();
  let m = /^(\d{1,2})[:.](\d{2})$/.exec(s) ?? /^(\d{1,2})(\d{2})$/.exec(s);
  if (m) return `${m[1].padStart(2, '0')}:${m[2]}`;
  m = /^(\d{1,2})$/.exec(s);
  if (m) return `${m[1].padStart(2, '0')}:00`;
  return s;
}

/** Accept ISO dates typed into the date picker as well as the display format. */
function parseDateInput(text: string): Date {
  const s = text.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  const dmy = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(s);
  if (dmy) return new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
  const t = Date.parse(s);
  return new Date(Number.isNaN(t) ? NaN : t);
}

function startTimeOf(worklog: Worklog, timeZone: string): string {
  const ms = parseJiraTimestamp(worklog.started);
  if (!Number.isFinite(ms)) return DEFAULT_START;
  try {
    return timeInZone(ms, timeZone);
  } catch {
    return DEFAULT_START;
  }
}

function safeToday(timeZone: string): IsoDate {
  try {
    return todayInZone(timeZone);
  } catch {
    return '';
  }
}

type FieldName = 'issue' | 'date' | 'time' | 'duration';

export function LogTimeModal(props: LogTimeModalProps): JSX.Element {
  const { mode, worklog, prefill, timeZone, projectKeys, recentIssues, durationFormat } = props;
  const isEdit = mode === 'edit' && !!worklog;
  const uid = useId();
  const ids = {
    issue: `${uid}-issue`,
    issueMsg: `${uid}-issue-msg`,
    date: `${uid}-date`,
    dateMsg: `${uid}-date-msg`,
    time: `${uid}-time`,
    timeMsg: `${uid}-time-msg`,
    duration: `${uid}-duration`,
    durationMsg: `${uid}-duration-msg`,
    comment: `${uid}-comment`,
  };

  const [issue, setIssue] = useState<IssuePick | null>(() => {
    if (worklog) return { key: worklog.issueKey, summary: worklog.issue?.summary ?? '' };
    if (prefill?.issueKey) return { key: prefill.issueKey, summary: prefill.issueSummary ?? '' };
    return null;
  });
  const [date, setDate] = useState<string>(() => worklog?.day || prefill?.date || safeToday(timeZone));
  const [time, setTime] = useState<string>(() => (worklog ? startTimeOf(worklog, timeZone) : DEFAULT_START));
  const [durationText, setDurationText] = useState<string>(() =>
    worklog ? formatDurationInput(worklog.timeSpentSeconds) : '',
  );
  const [comment, setComment] = useState<string>(() => worklog?.comment ?? '');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<AppError | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState<Partial<Record<FieldName, boolean>>>({});

  const issuePickerRef = useRef<IssuePickerHandle>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  // Initial focus: the issue picker when no issue is chosen yet, otherwise "Time spent".
  const durationInputRef = useRef<HTMLInputElement>(null);
  const issueEmptyOnOpen = useRef(!issue && !isEdit);
  const initialFocus = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current(): HTMLElement | null {
        return issueEmptyOnOpen.current ? document.getElementById(ids.issue) : durationInputRef.current;
      },
    }),
    [],
  );

  // Editing: an untouched duration is re-sent exactly as stored (no minute
  // rounding, no 24-hour limit), see parseEditedDuration.
  const originalSeconds = isEdit && worklog ? worklog.timeSpentSeconds : undefined;
  const parsedDuration = useMemo(
    () => (originalSeconds !== undefined ? parseEditedDuration(durationText, originalSeconds) : parseDuration(durationText)),
    [durationText, originalSeconds],
  );
  const normalizedTime = time.trim() === '' ? DEFAULT_START : normalizeTime(time);
  const today = safeToday(timeZone);

  const errors: Partial<Record<FieldName, string>> = {};
  if (!issue) errors.issue = 'Choose an issue.';
  if (!date) errors.date = 'Choose a date.';
  else if (!isValidIsoDate(date)) errors.date = 'Enter a valid date.';
  if (!isValidTime(normalizedTime)) errors.time = 'Enter a time as HH:mm, for example 09:30.';
  if (!parsedDuration.ok) errors.duration = durationText.trim() ? parsedDuration.error : 'Enter the time spent.';

  const show = (f: FieldName): string | undefined => (submitted || touched[f] ? errors[f] : undefined);
  // The duration is validated live as soon as something is typed.
  const durationError = durationText.trim() || submitted ? errors.duration : undefined;
  const isFuture = !errors.date && !!today && date > today;

  const touch = (f: FieldName) => setTouched((t) => (t[f] ? t : { ...t, [f]: true }));

  const focusField = (f: FieldName) => {
    if (f === 'issue') {
      issuePickerRef.current?.focus();
      return;
    }
    const el = document.getElementById(ids[f]);
    if (el) el.focus();
  };

  const submit = async () => {
    if (saving) return;
    setSubmitted(true);
    const order: FieldName[] = isEdit ? ['date', 'time', 'duration'] : ['issue', 'date', 'time', 'duration'];
    const firstInvalid = order.find((f) => errors[f]);
    if (firstInvalid || !issue || !parsedDuration.ok) {
      if (firstInvalid) focusField(firstInvalid);
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const payload: AddWorklogPayload = {
        issueKey: issue.key,
        started: formatJiraStarted(date, normalizedTime, timeZone),
        timeSpentSeconds: parsedDuration.seconds,
      };
      // The edit field shows the comment as plain text (mentions, links and
      // media are flattened). Send it only when the user changed it; otherwise
      // the backend leaves Jira's (possibly rich) comment untouched.
      if (!isEdit || comment.trim() !== (worklog?.comment ?? '').trim()) payload.comment = comment.trim();
      const res =
        isEdit && worklog
          ? await api.updateWorklog({ ...payload, worklogId: worklog.id })
          : await api.addWorklog(payload);
      props.onSaved({ kind: 'upsert', worklog: res.worklog, issue: res.issue });
      props.onClose();
    } catch (e) {
      if (!mounted.current) return;
      setSaveError(toAppError(e));
      setSaving(false);
      // Bring the message into view; the user's input is kept as it was.
      window.setTimeout(() => errorRef.current?.scrollIntoView?.({ block: 'nearest' }), 0);
    }
  };

  const onFieldEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };

  const onFormKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    }
  };

  const described = saveError ? describeError(saveError, 'save') : null;
  const validationDetails = saveError?.code === 'VALIDATION' && saveError.details?.length ? saveError.details : null;
  const title = isEdit ? 'Edit worklog' : 'Log time';

  return (
    <Modal
      width="medium"
      label={title}
      autoFocus={initialFocus}
      onClose={() => {
        if (!saving) props.onClose();
      }}
      shouldCloseOnOverlayClick={!saving}
      shouldCloseOnEscapePress={!saving}
    >
      <form
        className="tt-dlg-form"
        noValidate
        onKeyDown={onFormKeyDown}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <ModalHeader hasCloseButton>
          <ModalTitle>{title}</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <div className="tt-dlg-fields">
            {described ? (
              <div ref={errorRef} role="alert">
                <SectionMessage appearance="error" title={described.title}>
                  {validationDetails ? (
                    <>
                      <p>{saveError?.message && saveError.message !== described.title ? saveError.message : 'Jira returned:'}</p>
                      <ul className="tt-dlg-error-list">
                        {validationDetails.map((d, i) => (
                          <li key={i}>{d}</li>
                        ))}
                      </ul>
                    </>
                  ) : (
                    <p>{described.description}</p>
                  )}
                </SectionMessage>
              </div>
            ) : null}

            {/* 1. Issue */}
            <div className="tt-dlg-field">
              {isEdit && worklog ? (
                <>
                  <span className="tt-dlg-label" id={ids.issue}>
                    Issue
                  </span>
                  <div className="tt-dlg-readonly" aria-labelledby={ids.issue} role="group">
                    <a
                      className="tt-dlg-issue-key"
                      href={issueUrl(worklog.issueKey)}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => {
                        e.preventDefault();
                        openIssue(worklog.issueKey);
                      }}
                    >
                      {worklog.issueKey}
                    </a>
                    <span className="tt-dlg-secondary tt-dlg-truncate">{worklog.issue?.summary}</span>
                  </div>
                  <div id={ids.issueMsg}>
                    <HelperMessage>A worklog can't be moved to another issue.</HelperMessage>
                  </div>
                </>
              ) : (
                <>
                  <Label htmlFor={ids.issue}>
                    Issue
                    <RequiredAsterisk />
                  </Label>
                  <IssuePicker
                    ref={issuePickerRef}
                    inputId={ids.issue}
                    value={issue}
                    onChange={(v) => {
                      setIssue(v);
                      touch('issue');
                    }}
                    recentIssues={recentIssues}
                    projectKeys={projectKeys}
                    isDisabled={saving}
                    isInvalid={!!show('issue')}
                    descriptionId={show('issue') ? ids.issueMsg : undefined}
                  />
                  {show('issue') ? (
                    <div id={ids.issueMsg}>
                      <ErrorMessage>{show('issue')}</ErrorMessage>
                    </div>
                  ) : null}
                </>
              )}
            </div>

            {/* 2. Date + 3. Start time */}
            <div className="tt-dlg-field-row">
              <div className="tt-dlg-field tt-dlg-field--grow">
                <Label htmlFor={ids.date}>
                  Date
                  <RequiredAsterisk />
                </Label>
                <DatePicker
                  id={ids.date}
                  value={date}
                  onChange={(v) => {
                    setDate(v);
                    touch('date');
                  }}
                  dateFormat="ddd, D MMM YYYY"
                  placeholder="e.g. Tue, 3 Dec 2026"
                  parseInputValue={parseDateInput}
                  weekStartDay={1}
                  isDisabled={saving}
                  isInvalid={!!show('date')}
                  isRequired
                  aria-describedby={show('date') || isFuture ? ids.dateMsg : undefined}
                  shouldShowCalendarButton
                  inputLabel="Date"
                  openCalendarLabel="open calendar"
                />
                {show('date') ? (
                  <div id={ids.dateMsg}>
                    <ErrorMessage>{show('date')}</ErrorMessage>
                  </div>
                ) : isFuture ? (
                  <div id={ids.dateMsg}>
                    <HelperMessage>This date is in the future.</HelperMessage>
                  </div>
                ) : null}
              </div>
              <div className="tt-dlg-field tt-dlg-field--time">
                <Label htmlFor={ids.time}>Start time (optional)</Label>
                <Textfield
                  id={ids.time}
                  value={time}
                  onChange={(e) => setTime(e.currentTarget.value)}
                  onBlur={() => {
                    touch('time');
                    if (time.trim()) setTime(normalizeTime(time));
                  }}
                  onKeyDown={onFieldEnter}
                  placeholder="HH:mm"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={5}
                  isDisabled={saving}
                  isInvalid={!!show('time')}
                  aria-describedby={ids.timeMsg}
                />
                <div id={ids.timeMsg}>
                  {show('time') ? (
                    <ErrorMessage>{show('time')}</ErrorMessage>
                  ) : (
                    <HelperMessage>Defaults to 09:00 · {timeZone}</HelperMessage>
                  )}
                </div>
              </div>
            </div>

            {/* 4. Time spent */}
            <div className="tt-dlg-field">
              <Label htmlFor={ids.duration}>
                Time spent
                <RequiredAsterisk />
              </Label>
              <Textfield
                id={ids.duration}
                ref={durationInputRef}
                value={durationText}
                onChange={(e) => setDurationText(e.currentTarget.value)}
                onBlur={() => touch('duration')}
                onKeyDown={onFieldEnter}
                placeholder="e.g. 1h 30m, 1.5h, 90m"
                autoComplete="off"
                isDisabled={saving}
                isInvalid={!!durationError}
                isRequired
                aria-describedby={ids.durationMsg}
              />
              <div id={ids.durationMsg} aria-live="polite">
                {durationError ? (
                  <ErrorMessage>{durationError}</ErrorMessage>
                ) : parsedDuration.ok ? (
                  <HelperMessage>= {formatDuration(parsedDuration.seconds, durationFormat)}</HelperMessage>
                ) : (
                  <HelperMessage>Hours and minutes, for example 2h 30m. A bare number means hours.</HelperMessage>
                )}
              </div>
            </div>

            {/* 5. Comment */}
            <div className="tt-dlg-field">
              <Label htmlFor={ids.comment}>Comment</Label>
              <TextArea
                id={ids.comment}
                value={comment}
                onChange={(e) => setComment(e.currentTarget.value)}
                minimumRows={3}
                resize="vertical"
                isDisabled={saving}
                placeholder="What did you work on?"
              />
            </div>
          </div>
        </ModalBody>
        <ModalFooter>
          <span className="tt-dlg-footer-hint" aria-hidden="true">
            Ctrl+Enter to save
          </span>
          <Button appearance="subtle" onClick={props.onClose} isDisabled={saving}>
            Cancel
          </Button>
          <Button appearance="primary" onClick={() => void submit()} isLoading={saving}>
            {isEdit ? 'Save' : 'Log time'}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}
