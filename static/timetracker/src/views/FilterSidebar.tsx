import type { Dimension, ProjectRef, UserRef } from '../types';
import { MultiSelect } from './MultiSelect';

export const DIMENSIONS: { value: Dimension; label: string }[] = [
  { value: 'none', label: '— none —' },
  { value: 'person', label: 'User' },
  { value: 'project', label: 'Project' },
  { value: 'issue', label: 'Issue' },
  { value: 'issuetype', label: 'Issue type' },
  { value: 'parent', label: 'Parent / Epic' },
  { value: 'label', label: 'Label' },
  { value: 'component', label: 'Component' },
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
];

export interface Filters {
  projectKeys: string[];
  accountIds: string[];
  allUsers: boolean;
  issueKeysText: string;
  commentContains: string;
  startDate: string;
  endDate: string;
  rowsBy: Dimension;
  colsBy: Dimension;
}

export function FilterSidebar({
  filters,
  setFilters,
  projects,
  users,
  lockedProject,
  onApply,
  loading,
}: {
  filters: Filters;
  setFilters: (f: Filters) => void;
  projects: ProjectRef[];
  users: UserRef[];
  lockedProject?: string;
  onApply: () => void;
  loading: boolean;
}) {
  const up = (patch: Partial<Filters>) => setFilters({ ...filters, ...patch });

  return (
    <aside className="sidebar">
      <div className="field">
        <label>Group By Field (rows)</label>
        <select value={filters.rowsBy} onChange={(e) => up({ rowsBy: e.target.value as Dimension })}>
          {DIMENSIONS.filter((d) => d.value !== 'none').map((d) => (
            <option key={d.value} value={d.value}>{d.label}</option>
          ))}
        </select>
      </div>

      <div className="field">
        <label>Categorize By Field (columns)</label>
        <select value={filters.colsBy} onChange={(e) => up({ colsBy: e.target.value as Dimension })}>
          {DIMENSIONS.map((d) => (
            <option key={d.value} value={d.value}>{d.label}</option>
          ))}
        </select>
      </div>

      <hr />

      <div className="field">
        <label>Project</label>
        {lockedProject ? (
          <div className="locked">{lockedProject}</div>
        ) : (
          <MultiSelect
            options={projects.map((p) => ({ value: p.key, label: `${p.name} (${p.key})` }))}
            selected={filters.projectKeys}
            onChange={(projectKeys) => up({ projectKeys })}
            placeholder="All projects"
          />
        )}
      </div>

      <div className="field">
        <label>Users</label>
        <MultiSelect
          options={users.map((u) => ({ value: u.accountId, label: u.displayName }))}
          selected={filters.accountIds}
          onChange={(accountIds) => up({ accountIds })}
          placeholder="Pick users"
          disabled={filters.allUsers}
        />
        <label className="row" style={{ gap: 6, marginTop: 6, fontWeight: 400 }}>
          <input
            type="checkbox"
            checked={filters.allUsers}
            onChange={(e) => up({ allUsers: e.target.checked })}
          />
          All users
        </label>
      </div>

      <div className="field">
        <label>Issue key(s)</label>
        <input
          value={filters.issueKeysText}
          onChange={(e) => up({ issueKeysText: e.target.value })}
          placeholder="e.g. SWAP-12, SWAP-44"
        />
      </div>

      <div className="field">
        <label>Comment contains</label>
        <input
          value={filters.commentContains}
          onChange={(e) => up({ commentContains: e.target.value })}
          placeholder="text or #label"
        />
      </div>

      <hr />

      <div className="field">
        <label>Start Date</label>
        <input type="date" value={filters.startDate} onChange={(e) => up({ startDate: e.target.value })} />
      </div>
      <div className="field">
        <label>End Date</label>
        <input type="date" value={filters.endDate} onChange={(e) => up({ endDate: e.target.value })} />
      </div>

      <button className="btn primary block" onClick={onApply} disabled={loading}>
        {loading ? 'Loading…' : 'Apply filters'}
      </button>
    </aside>
  );
}
