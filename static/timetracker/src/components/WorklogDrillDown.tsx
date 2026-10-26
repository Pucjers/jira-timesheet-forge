// Drill-down from a report cell to its worklogs (Clockwork / Worklogs style):
// a compact table with edit/delete on the viewer's own worklogs and a
// "Log time" shortcut prefilled for the cell.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import Button, { IconButton } from '@atlaskit/button/new';
import DeleteIcon from '@atlaskit/icon/core/delete';
import EditIcon from '@atlaskit/icon/core/edit';
import Modal, { ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition } from '@atlaskit/modal-dialog';
import SectionMessage from '@atlaskit/section-message';
import { api, issueUrl, openIssue } from '../bridge';
import { formatDayMonth, formatLongDate, weekdayShort } from '../lib/dates';
import { formatDuration } from '../lib/duration';
import { describeError, toAppError } from '../lib/errors';
import { parseJiraTimestamp, timeInZone } from '../lib/timezone';
import type { DurationFormat, IsoDate, Worklog, WorklogChange } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import './dialogs.css';

export interface WorklogDrillDownProps {
  /** e.g. "Anna Smith · Tue, 3 Dec 2026" */
  title: string;
  /** Re-selected by App from live data every render, so it updates after edits. */
  worklogs: Worklog[];
  durationFormat: DurationFormat;
  /** Viewer's Jira zone, for start times. */
  timeZone: string;
  siteUrl?: string;
  myAccountId: string;
  /** When set, show a "Log time" button that opens the log dialog with this prefill. */
  logPrefill?: { date: IsoDate; issueKey?: string; issueSummary?: string };
  onLogTime(prefill: { date: IsoDate; issueKey?: string; issueSummary?: string }): void;
  onEdit(worklog: Worklog): void;
  /** Called after a successful delete (the component calls api.deleteWorklog itself, after a confirmation). */
  onChanged(change: WorklogChange): void;
  onClose(): void;
}

const PAGE_SIZE = 200;

/** "Tue, 3 Dec" */
function shortDate(day: IsoDate): string {
  if (!day) return '—';
  try {
    return `${weekdayShort(day)}, ${formatDayMonth(day)}`;
  } catch {
    return day;
  }
}

/** "Tue, 3 Dec 2026" */
function safeLongDate(day: IsoDate): string {
  try {
    return formatLongDate(day);
  } catch {
    return day;
  }
}

function epochOf(w: Worklog): number {
  const ms = parseJiraTimestamp(w.started);
  return Number.isFinite(ms) ? ms : 0;
}

function startTime(w: Worklog, timeZone: string): string {
  const ms = parseJiraTimestamp(w.started);
  if (!Number.isFinite(ms)) return '—';
  try {
    return timeInZone(ms, timeZone);
  } catch {
    return '—';
  }
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Comment clamped to 3 lines with a "Show more" toggle when it overflows. */
function CommentCell({ text }: { text: string }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, expanded]);

  if (!text.trim()) return <span className="tt-dlg-secondary">—</span>;
  return (
    <div>
      <div ref={ref} className={expanded ? 'tt-dlg-comment' : 'tt-dlg-comment tt-dlg-comment--clamped'}>
        {text}
      </div>
      {overflows || expanded ? (
        <button type="button" className="tt-dlg-link-button" aria-expanded={expanded} onClick={() => setExpanded((x) => !x)}>
          {expanded ? 'Show less' : 'Show more'}
        </button>
      ) : null}
    </div>
  );
}

export function WorklogDrillDown(props: WorklogDrillDownProps): JSX.Element {
  const { title, worklogs, durationFormat, timeZone, siteUrl, myAccountId, logPrefill } = props;

  const [limit, setLimit] = useState(PAGE_SIZE);
  const [confirmTarget, setConfirmTarget] = useState<Worklog | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<{ title: string; description: string } | null>(null);
  const hadWorklogs = useRef(worklogs.length > 0);
  if (worklogs.length > 0) hadWorklogs.current = true;

  const sorted = useMemo(
    () =>
      [...worklogs].sort((a, b) => {
        if (a.day !== b.day) return a.day < b.day ? -1 : 1;
        const d = epochOf(a) - epochOf(b);
        if (d !== 0) return d;
        return a.issueKey.localeCompare(b.issueKey, undefined, { numeric: true });
      }),
    [worklogs],
  );
  const total = useMemo(() => worklogs.reduce((s, w) => s + (w.timeSpentSeconds || 0), 0), [worklogs]);
  const visible = sorted.length > limit ? sorted.slice(0, limit) : sorted;

  const confirmDelete = async () => {
    const w = confirmTarget;
    if (!w || deletingId) return;
    setDeletingId(w.id);
    setDeleteError(null);
    try {
      await api.deleteWorklog({ issueKey: w.issueKey, worklogId: w.id });
      setConfirmTarget(null);
      setDeletingId(null);
      props.onChanged({ kind: 'delete', worklogId: w.id, issueKey: w.issueKey });
    } catch (e) {
      setConfirmTarget(null);
      setDeletingId(null);
      setDeleteError(describeError(toAppError(e), 'delete'));
    }
  };

  return (
    <Modal width="x-large" label={title} onClose={() => props.onClose()}>
      <ModalHeader hasCloseButton>
        <div className="tt-dlg-header">
          <ModalTitle>{title}</ModalTitle>
          <div className="tt-dlg-summary">
            {plural(worklogs.length, 'worklog', 'worklogs')} · <span className="tt-dlg-strong">{formatDuration(total, durationFormat)}</span>
            <span className="tt-dlg-secondary"> · Start times in {timeZone}</span>
          </div>
        </div>
      </ModalHeader>
      <ModalBody>
        {deleteError ? (
          <div className="tt-dlg-block" role="alert">
            <SectionMessage appearance="error" title={deleteError.title}>
              <p>{deleteError.description}</p>
            </SectionMessage>
          </div>
        ) : null}

        {sorted.length === 0 ? (
          <div className="tt-dlg-empty">
            <p>{hadWorklogs.current ? 'No worklogs left in this cell.' : 'No worklogs in this cell.'}</p>
            {logPrefill ? (
              <Button appearance="primary" onClick={() => props.onLogTime(logPrefill)}>
                Log time
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="tt-dlg-table-wrap">
            <table className="tt-dlg-table">
              <caption className="tt-dlg-visually-hidden">
                {title}: {plural(worklogs.length, 'worklog', 'worklogs')}, {formatDuration(total, durationFormat)} in total
              </caption>
              <colgroup>
                <col className="tt-dlg-col-date" />
                <col className="tt-dlg-col-start" />
                <col className="tt-dlg-col-issue" />
                <col className="tt-dlg-col-author" />
                <col className="tt-dlg-col-duration" />
                <col />
                <col className="tt-dlg-col-actions" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Start</th>
                  <th scope="col">Issue</th>
                  <th scope="col">Author</th>
                  <th scope="col" className="tt-dlg-num">
                    Duration
                  </th>
                  <th scope="col">Comment</th>
                  <th scope="col">
                    <span className="tt-dlg-visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((w) => {
                  const own = w.authorAccountId === myAccountId;
                  const busy = deletingId === w.id;
                  return (
                    <tr key={`${w.issueKey}:${w.id}`} className={busy ? 'tt-dlg-row--busy' : undefined} aria-busy={busy || undefined}>
                      <td className="tt-dlg-nowrap">{shortDate(w.day)}</td>
                      <td className="tt-dlg-nowrap tt-dlg-tabular">{startTime(w, timeZone)}</td>
                      <td>
                        <div className="tt-dlg-issue-cell">
                          <a
                            className="tt-dlg-issue-key"
                            href={issueUrl(w.issueKey, siteUrl)}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => {
                              e.preventDefault();
                              openIssue(w.issueKey);
                            }}
                          >
                            {w.issueKey}
                          </a>
                          {w.issue?.summary ? (
                            <span className="tt-dlg-secondary tt-dlg-truncate" title={w.issue.summary}>
                              {w.issue.summary}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="tt-dlg-truncate" title={w.authorName}>
                        {w.authorName}
                        {own ? <span className="tt-dlg-secondary"> (you)</span> : null}
                      </td>
                      <td className="tt-dlg-num tt-dlg-nowrap tt-dlg-tabular">{formatDuration(w.timeSpentSeconds, durationFormat)}</td>
                      <td>
                        <CommentCell text={w.comment ?? ''} />
                      </td>
                      <td className="tt-dlg-actions">
                        {own ? (
                          <div className="tt-dlg-actions-inner">
                            <IconButton
                              icon={EditIcon}
                              label="Edit worklog"
                              appearance="subtle"
                              spacing="compact"
                              isDisabled={!!deletingId}
                              onClick={() => props.onEdit(w)}
                            />
                            <IconButton
                              icon={DeleteIcon}
                              label="Delete worklog"
                              appearance="subtle"
                              spacing="compact"
                              isDisabled={!!deletingId}
                              onClick={() => {
                                setDeleteError(null);
                                setConfirmTarget(w);
                              }}
                            />
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {sorted.length > visible.length ? (
              <div className="tt-dlg-more">
                <span className="tt-dlg-secondary">
                  Showing {visible.length} of {sorted.length}
                </span>
                <Button appearance="subtle" onClick={() => setLimit((l) => l + PAGE_SIZE)}>
                  Show more
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </ModalBody>
      <ModalFooter>
        {logPrefill && sorted.length > 0 ? (
          <Button appearance="primary" onClick={() => props.onLogTime(logPrefill)}>
            Log time
          </Button>
        ) : null}
        <Button appearance={logPrefill && sorted.length > 0 ? 'subtle' : 'primary'} onClick={() => props.onClose()}>
          Close
        </Button>
      </ModalFooter>

      <ModalTransition>
        {confirmTarget ? (
          <ConfirmDialog
            title="Delete worklog?"
            appearance="danger"
            confirmLabel="Delete"
            isConfirming={deletingId === confirmTarget.id}
            onConfirm={() => void confirmDelete()}
            onCancel={() => setConfirmTarget(null)}
          >
            <p>
              The worklog of <strong>{formatDuration(confirmTarget.timeSpentSeconds, durationFormat)}</strong> on{' '}
              <strong>{confirmTarget.issueKey}</strong>
              {confirmTarget.day ? <> on {safeLongDate(confirmTarget.day)}</> : null} will be deleted from Jira. This can't be
              undone.
            </p>
          </ConfirmDialog>
        ) : null}
      </ModalTransition>
    </Modal>
  );
}
