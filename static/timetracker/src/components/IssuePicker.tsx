// Single-issue picker for the log-time dialog. Before typing it offers the
// user's recently used issues ("Recent"); typing searches Jira's issue picker
// (free text or a key such as ABC-123), debounced, ignoring stale answers.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { AsyncSelect } from '@atlaskit/select';
import { api } from '../bridge';
import { describeError, toAppError } from '../lib/errors';
import type { IssuePick } from '../types';
import './dialogs.css';

const DEBOUNCE_MS = 250;

interface IssueGroup {
  label: string;
  options: readonly IssuePick[];
}

export interface IssuePickerProps {
  /** id of the underlying <input>, for <label htmlFor>. */
  inputId?: string;
  value: IssuePick | null;
  onChange(value: IssuePick | null): void;
  /** Shown under "Recent" before the user types. */
  recentIssues: IssuePick[];
  /** Restrict suggestions to these projects. */
  projectKeys?: string[];
  isDisabled?: boolean;
  isInvalid?: boolean;
  autoFocus?: boolean;
  /** id of the helper/error message element (aria-describedby). */
  descriptionId?: string;
  placeholder?: string;
}

export interface IssuePickerHandle {
  focus(): void;
}

function dedupe(issues: IssuePick[]): IssuePick[] {
  const seen = new Set<string>();
  const out: IssuePick[] = [];
  for (const i of issues) {
    if (!i || !i.key || seen.has(i.key)) continue;
    seen.add(i.key);
    out.push(i);
  }
  return out;
}

function IssueOptionLabel({ issue }: { issue: IssuePick }): JSX.Element {
  return (
    <span className="tt-dlg-issue-option">
      <span className="tt-dlg-issue-option__key">{issue.key}</span>
      {issue.summary ? <span className="tt-dlg-issue-option__summary">{issue.summary}</span> : null}
    </span>
  );
}

export const IssuePicker = forwardRef<IssuePickerHandle, IssuePickerProps>(function IssuePicker(props, ref) {
  const { value, onChange, recentIssues, projectKeys, isDisabled, isInvalid, autoFocus, descriptionId, inputId } = props;

  const selectRef = useRef<{ focus(): void } | null>(null);
  useImperativeHandle(ref, () => ({ focus: () => selectRef.current?.focus() }), []);

  const [searchError, setSearchError] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const supersede = useRef<(() => void) | null>(null);
  const seq = useRef(0);
  // Read through a ref so a new array identity from the parent does not recreate loadOptions.
  const projectKeysRef = useRef(projectKeys);
  projectKeysRef.current = projectKeys;

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      seq.current++;
    },
    [],
  );

  const defaultOptions = useMemo<IssueGroup[]>(() => {
    const recent = dedupe(recentIssues);
    return recent.length ? [{ label: 'Recent', options: recent }] : [];
  }, [recentIssues]);

  const loadOptions = useCallback((input: string): Promise<IssuePick[]> => {
    const query = input.trim();
    window.clearTimeout(timer.current);
    // Settle the previous (debounced or in-flight) request: AsyncSelect ignores it anyway.
    supersede.current?.();
    supersede.current = null;
    const mine = ++seq.current;
    if (!query) return Promise.resolve([]);
    return new Promise<IssuePick[]>((resolve) => {
      supersede.current = () => resolve([]);
      timer.current = window.setTimeout(() => {
        const keys = projectKeysRef.current;
        api.pickIssues({ query, projectKeys: keys && keys.length ? keys : undefined }).then(
          (res) => {
            if (mine !== seq.current) return resolve([]);
            supersede.current = null;
            setSearchError(null);
            resolve(dedupe(Array.isArray(res) ? res : []));
          },
          (e: unknown) => {
            if (mine !== seq.current) return resolve([]);
            supersede.current = null;
            setSearchError(`Couldn't search issues: ${describeError(toAppError(e), 'search').title}`);
            resolve([]);
          },
        );
      }, DEBOUNCE_MS);
    });
  }, []);

  return (
    <AsyncSelect<IssuePick>
      ref={(r: { focus(): void } | null) => {
        selectRef.current = r;
      }}
      inputId={inputId}
      value={value}
      onChange={(v: IssuePick | null) => onChange(v ?? null)}
      loadOptions={loadOptions}
      defaultOptions={defaultOptions}
      getOptionValue={(o: IssuePick) => o.key}
      getOptionLabel={(o: IssuePick) => (o.summary ? `${o.key} ${o.summary}` : o.key)}
      formatOptionLabel={(o: IssuePick) => <IssueOptionLabel issue={o} />}
      // Search results are already filtered by Jira; do not filter them again on the client.
      filterOption={null}
      onInputChange={(_v: string, meta: { action: string }) => {
        if (meta.action === 'input-change') setSearchError(null);
      }}
      noOptionsMessage={({ inputValue }: { inputValue: string }) =>
        searchError ?? (inputValue.trim() ? 'No matching issues' : 'Type to search by key or summary')
      }
      loadingMessage={() => 'Searching issues…'}
      placeholder={props.placeholder ?? 'Search by issue key or summary'}
      isClearable
      isDisabled={isDisabled}
      isInvalid={isInvalid}
      autoFocus={autoFocus}
      descriptionId={descriptionId}
      menuPortalTarget={typeof document !== 'undefined' ? document.body : undefined}
      styles={{ menuPortal: (base: Record<string, unknown>) => ({ ...base, zIndex: 9999 }) }}
    />
  );
});
