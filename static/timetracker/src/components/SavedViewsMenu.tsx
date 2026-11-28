import { useState } from 'react';
import Button, { IconButton } from '@atlaskit/button/new';
import { DropdownMenu } from '@atlaskit/dropdown-menu/dropdown-menu';
import { DropdownItem, DropdownItemGroup } from '@atlaskit/dropdown-menu';
import Modal, { ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition } from '@atlaskit/modal-dialog';
import Textfield from '@atlaskit/textfield';
import DeleteIcon from '@atlaskit/icon/core/delete';
import ErrorIcon from '@atlaskit/icon/core/status-error';
import { formatRangeLabel } from '../lib/dates';
import type { SavedView, SavedViewSettings } from '../types';

const MAX_NAME = 60;

const PRESET_LABELS: Record<SavedViewSettings['preset'], string> = {
  thisWeek: 'This week',
  lastWeek: 'Last week',
  thisMonth: 'This month',
  lastMonth: 'Last month',
  custom: 'Custom dates',
};

/** "Report · This month" / "Timesheet · 1 – 7 Dec 2026". */
export function describeSavedView(s: SavedViewSettings): string {
  const view = s.view === 'timesheet' ? 'Timesheet' : 'Report';
  const period = s.preset === 'custom' && s.range ? formatRangeLabel(s.range) : PRESET_LABELS[s.preset];
  return `${view} · ${period}`;
}

/** Comparable form of settings (order-insensitive filters, range only for custom). */
function settingsKey(s: SavedViewSettings): string {
  const sorted = (a: string[]) => [...a].sort();
  return JSON.stringify({
    view: s.view,
    preset: s.preset,
    range: s.preset === 'custom' ? s.range : undefined,
    filters: {
      projectKeys: sorted(s.filters.projectKeys),
      accountIds: sorted(s.filters.accountIds),
      issueKeys: sorted(s.filters.issueKeys),
      commentContains: s.filters.commentContains.trim(),
    },
    pivot: s.pivot,
    timesheet: s.timesheet,
  });
}

function newId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    // fall through
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface SavedViewsMenuProps {
  views: SavedView[];
  /** What "Save current view" stores (relative preset unless the range is custom). */
  currentSettings: SavedViewSettings;
  onApply(view: SavedView): void;
  /** The new list; the caller persists it (saveSavedViews). */
  onViewsChange(views: SavedView[]): void;
}

export function SavedViewsMenu({ views, currentSettings, onApply, onViewsChange }: SavedViewsMenuProps) {
  const [dialog, setDialog] = useState<'save' | 'manage' | null>(null);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);

  const currentKey = settingsKey(currentSettings);
  const sortedViews = [...views].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

  const openSave = () => {
    setName('');
    setNameError(null);
    setDialog('save');
  };

  const save = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError('Enter a name for this view.');
      return;
    }
    if (trimmed.length > MAX_NAME) {
      setNameError(`Use at most ${MAX_NAME} characters.`);
      return;
    }
    const existing = views.find((v) => v.name.trim().toLowerCase() === trimmed.toLowerCase());
    const settings: SavedViewSettings = JSON.parse(JSON.stringify(currentSettings));
    const next: SavedView[] = existing
      ? views.map((v) => (v.id === existing.id ? { ...v, name: trimmed, settings } : v))
      : [...views, { id: newId(), name: trimmed, createdAt: new Date().toISOString(), settings }];
    onViewsChange(next);
    setDialog(null);
  };

  const remove = (id: string) => {
    const next = views.filter((v) => v.id !== id);
    onViewsChange(next);
    if (next.length === 0) setDialog(null);
  };

  const nameExists = views.some((v) => v.name.trim().toLowerCase() === name.trim().toLowerCase() && name.trim() !== '');

  return (
    <>
      <DropdownMenu trigger="Saved views" placement="bottom-end">
        <DropdownItemGroup title="Saved views">
          {sortedViews.length === 0 ? (
            <DropdownItem isDisabled description="Save filters, dates and grouping to reuse them.">
              No saved views yet
            </DropdownItem>
          ) : (
            sortedViews.map((v) => (
              <DropdownItem
                key={v.id}
                description={describeSavedView(v.settings)}
                isSelected={settingsKey(v.settings) === currentKey}
                onClick={() => onApply(v)}
              >
                {v.name}
              </DropdownItem>
            ))
          )}
        </DropdownItemGroup>
        <DropdownItemGroup hasSeparator>
          <DropdownItem onClick={openSave}>Save current view…</DropdownItem>
          <DropdownItem isDisabled={views.length === 0} onClick={() => setDialog('manage')}>
            Manage saved views…
          </DropdownItem>
        </DropdownItemGroup>
      </DropdownMenu>

      <ModalTransition>
        {dialog === 'save' && (
          <Modal onClose={() => setDialog(null)} width="small" label="Save current view">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                save();
              }}
            >
              <ModalHeader hasCloseButton>
                <ModalTitle>Save current view</ModalTitle>
              </ModalHeader>
              <ModalBody>
                <div className="tr-field">
                  <label className="tr-label" htmlFor="tr-saved-view-name">
                    Name
                  </label>
                  <Textfield
                    id="tr-saved-view-name"
                    autoFocus
                    isCompact
                    maxLength={MAX_NAME}
                    value={name}
                    isInvalid={!!nameError}
                    placeholder="e.g. Team hours this month"
                    onChange={(e) => {
                      setName(e.currentTarget.value);
                      setNameError(null);
                    }}
                  />
                  {nameError ? (
                    <span className="tr-inline-error" role="alert">
                      <ErrorIcon label="Error" size="small" color="currentColor" />
                      {nameError}
                    </span>
                  ) : (
                    <span className="tr-field-help">
                      {nameExists ? 'A view with this name exists and will be replaced. ' : ''}
                      Saves {describeSavedView(currentSettings)}, filters and grouping. Relative periods such as “This
                      month” stay relative.
                    </span>
                  )}
                </div>
              </ModalBody>
              <ModalFooter>
                <Button appearance="subtle" onClick={() => setDialog(null)}>
                  Cancel
                </Button>
                <Button appearance="primary" type="submit">
                  {nameExists ? 'Replace' : 'Save'}
                </Button>
              </ModalFooter>
            </form>
          </Modal>
        )}
      </ModalTransition>

      <ModalTransition>
        {dialog === 'manage' && (
          <Modal onClose={() => setDialog(null)} width="small" label="Manage saved views">
            <ModalHeader hasCloseButton>
              <ModalTitle>Manage saved views</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <ul className="tr-saved-list">
                {sortedViews.map((v) => (
                  <li key={v.id} className="tr-saved-item">
                    <div className="tr-saved-name">
                      <span>{v.name}</span>
                      <span className="tr-secondary">{describeSavedView(v.settings)}</span>
                    </div>
                    <IconButton
                      icon={DeleteIcon}
                      label={`Delete saved view ${v.name}`}
                      appearance="subtle"
                      spacing="compact"
                      onClick={() => remove(v.id)}
                    />
                  </li>
                ))}
              </ul>
            </ModalBody>
            <ModalFooter>
              <Button appearance="primary" onClick={() => setDialog(null)}>
                Done
              </Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </>
  );
}
