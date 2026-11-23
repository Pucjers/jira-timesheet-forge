import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Button from '@atlaskit/button/new';
import Lozenge from '@atlaskit/lozenge';
import Popup from '@atlaskit/popup';
import Select from '@atlaskit/select';
import Textfield from '@atlaskit/textfield';
import FilterIcon from '@atlaskit/icon/core/filter';
import PersonIcon from '@atlaskit/icon/core/person';
import { parseIssueKeys } from '../lib/filters';
import type { ProjectRef, ScopeFilters, UserRef } from '../types';

/** How long multi-select changes wait before they change the scope (and start a load). */
const DEBOUNCE_MS = 500;

interface Option {
  label: string;
  value: string;
}

export interface FilterBarProps {
  /** Effective filters (on the project page projectKeys is always [projectKey]). */
  filters: ScopeFilters;
  projects: ProjectRef[];
  users: UserRef[];
  myAccountId: string;
  myDisplayName: string;
  /** Project page: show a fixed "Project: NAME" tag instead of the project picker. */
  lockedProject?: { key: string; name: string };
  onChange(filters: ScopeFilters): void;
}

type MultiField = 'projectKeys' | 'accountIds';
type Pending = Partial<Pick<ScopeFilters, MultiField>>;

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export function hasActiveFilters(filters: ScopeFilters, lockedProject: boolean): boolean {
  return (
    (!lockedProject && filters.projectKeys.length > 0) ||
    filters.accountIds.length > 0 ||
    filters.issueKeys.length > 0 ||
    filters.commentContains.trim() !== ''
  );
}

export function FilterBar({ filters, projects, users, myAccountId, myDisplayName, lockedProject, onChange }: FilterBarProps) {
  // Multi-selects show the user's picks immediately but commit them to the
  // scope only after a pause, so picking several users starts one load.
  const [pending, setPending] = useState<Pending | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ filters, pending, onChange });
  latest.current = { filters, pending, onChange };

  const clearTimer = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };

  /** Commit pending multi-select picks plus `extra` right away. */
  const commit = useCallback((extra: Partial<ScopeFilters> = {}) => {
    clearTimer();
    const { filters: f, pending: p, onChange: emit } = latest.current;
    setPending(null);
    emit({ ...f, ...(p ?? {}), ...extra });
  }, []);

  useEffect(() => clearTimer, []);

  // Filters replaced from outside (saved view, clear): drop stale picks.
  const lastFilters = useRef(filters);
  useEffect(() => {
    if (lastFilters.current !== filters) {
      lastFilters.current = filters;
      if (latest.current.pending) {
        clearTimer();
        setPending(null);
      }
    }
  }, [filters]);

  const setMulti = (field: MultiField, values: string[]) => {
    const next = { ...(latest.current.pending ?? {}), [field]: values };
    setPending(next);
    latest.current.pending = next;
    clearTimer();
    timer.current = setTimeout(() => commit(), DEBOUNCE_MS);
  };

  const projectKeys = pending?.projectKeys ?? filters.projectKeys;
  const accountIds = pending?.accountIds ?? filters.accountIds;

  const projectOptions = useMemo<Option[]>(
    () => projects.map((p) => ({ value: p.key, label: p.name && p.name !== p.key ? `${p.name} (${p.key})` : p.key })),
    [projects],
  );
  const userOptions = useMemo<Option[]>(() => {
    const list = users.some((u) => u.accountId === myAccountId)
      ? users
      : [{ accountId: myAccountId, displayName: myDisplayName }, ...users];
    return list.map((u) => ({ value: u.accountId, label: u.displayName || u.accountId }));
  }, [users, myAccountId, myDisplayName]);

  const pick = (options: Option[], values: string[]): Option[] => {
    const byValue = new Map(options.map((o) => [o.value, o]));
    return values.map((v) => byValue.get(v) ?? { value: v, label: v });
  };

  const onlyMe = accountIds.length === 1 && accountIds[0] === myAccountId;

  // ---- More filters popup ----
  const [moreOpen, setMoreOpen] = useState(false);
  const [issueKeysDraft, setIssueKeysDraft] = useState('');
  const [commentDraft, setCommentDraft] = useState('');
  const moreCount = (filters.issueKeys.length > 0 ? 1 : 0) + (filters.commentContains.trim() ? 1 : 0);

  const openMore = () => {
    setIssueKeysDraft(filters.issueKeys.join(', '));
    setCommentDraft(filters.commentContains);
    setMoreOpen(true);
  };
  const applyMore = () => {
    setMoreOpen(false);
    const issueKeys = parseIssueKeys(issueKeysDraft);
    const commentContains = commentDraft.trim();
    if (!sameList(issueKeys, filters.issueKeys) || commentContains !== filters.commentContains || latest.current.pending) {
      commit({ issueKeys, commentContains });
    }
  };
  const clearMore = () => {
    setIssueKeysDraft('');
    setCommentDraft('');
    setMoreOpen(false);
    if (moreCount > 0) commit({ issueKeys: [], commentContains: '' });
  };

  const active = hasActiveFilters({ ...filters, projectKeys, accountIds }, !!lockedProject);

  return (
    <div className="tr-toolbar-row" role="group" aria-label="Filters">
      {lockedProject ? (
        <span className="tr-scope-tag" title="This page always shows this project">
          <Lozenge appearance="inprogress">Project: {lockedProject.name || lockedProject.key}</Lozenge>
        </span>
      ) : (
        <div className="tr-select-multi">
          <Select<Option, true>
            inputId="tr-filter-projects"
            aria-label="Projects"
            isMulti
            spacing="compact"
            placeholder="All projects"
            options={projectOptions}
            value={pick(projectOptions, projectKeys)}
            onChange={(v) => setMulti('projectKeys', (v ?? []).map((o) => o.value))}
            menuPortalTarget={document.body}
            styles={{ menuPortal: (base) => ({ ...base, zIndex: 510 }) }}
            noOptionsMessage={() => 'No matching projects'}
          />
        </div>
      )}
      <div className="tr-select-multi">
        <Select<Option, true>
          inputId="tr-filter-users"
          aria-label="Users"
          isMulti
          spacing="compact"
          placeholder="All users"
          options={userOptions}
          value={pick(userOptions, accountIds)}
          onChange={(v) => setMulti('accountIds', (v ?? []).map((o) => o.value))}
          menuPortalTarget={document.body}
          styles={{ menuPortal: (base) => ({ ...base, zIndex: 510 }) }}
          noOptionsMessage={() => 'No matching users'}
        />
      </div>
      <Button
        iconBefore={PersonIcon}
        isSelected={onlyMe}
        aria-pressed={onlyMe}
        onClick={() => commit({ accountIds: onlyMe ? [] : [myAccountId] })}
      >
        Only me
      </Button>
      <Popup
        isOpen={moreOpen}
        onClose={() => setMoreOpen(false)}
        placement="bottom-start"
        role="dialog"
        label="More filters"
        content={() => (
          <form
            className="tr-popup"
            onSubmit={(e) => {
              e.preventDefault();
              applyMore();
            }}
          >
            <div className="tr-field">
              <label className="tr-label" htmlFor="tr-filter-issue-keys">
                Issue keys
              </label>
              <Textfield
                id="tr-filter-issue-keys"
                isCompact
                autoFocus
                placeholder="e.g. ABC-12, ABC-44"
                value={issueKeysDraft}
                onChange={(e) => setIssueKeysDraft(e.currentTarget.value)}
              />
              <span className="tr-field-help">Separate keys with commas or spaces.</span>
            </div>
            <div className="tr-field">
              <label className="tr-label" htmlFor="tr-filter-comment">
                Comment contains
              </label>
              <Textfield
                id="tr-filter-comment"
                isCompact
                placeholder="Any text in the worklog comment"
                value={commentDraft}
                onChange={(e) => setCommentDraft(e.currentTarget.value)}
              />
            </div>
            <div className="tr-popup-actions">
              <Button appearance="subtle" onClick={clearMore}>
                Clear
              </Button>
              <Button appearance="primary" type="submit">
                Apply
              </Button>
            </div>
          </form>
        )}
        trigger={(triggerProps) => (
          <Button
            {...triggerProps}
            iconBefore={FilterIcon}
            isSelected={moreOpen || moreCount > 0}
            onClick={() => (moreOpen ? setMoreOpen(false) : openMore())}
            aria-label={moreCount > 0 ? `More filters, ${moreCount} active` : 'More filters'}
          >
            More filters
            {moreCount > 0 && (
              <span className="tr-badge" aria-hidden="true">
                {moreCount}
              </span>
            )}
          </Button>
        )}
      />
      {active && (
        <Button
          appearance="subtle"
          onClick={() =>
            commit({
              projectKeys: lockedProject ? filters.projectKeys : [],
              accountIds: [],
              issueKeys: [],
              commentContains: '',
            })
          }
        >
          Clear filters
        </Button>
      )}
    </div>
  );
}
