import { useState } from 'react';
import Button from '@atlaskit/button/new';
import ProgressBar from '@atlaskit/progress-bar';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import { formatRangeLabel } from '../lib/dates';
import { describeError } from '../lib/errors';
import type { ChunkState, LoadSnapshot } from '../data/worklogCache';

export interface LoadStatusProps {
  snapshot: LoadSnapshot | null;
  loading: boolean;
  onRetryChunk(chunkId: string): void;
  onRetryAll(): void;
}

function plural(n: number, one: string, many: string = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function chunkLabel(c: ChunkState): string {
  return formatRangeLabel({ startDate: c.startDate, endDate: c.endDate });
}

export function LoadStatus({ snapshot, loading, onRetryChunk, onRetryAll }: LoadStatusProps) {
  const [showDetails, setShowDetails] = useState(false);

  if (loading) {
    const chunks = snapshot?.chunks ?? [];
    const finished = chunks.filter((c) => c.phase === 'done' || c.phase === 'error').length;
    const issues = chunks.reduce((sum, c) => sum + (c.issuesFound || 0), 0);
    const text =
      chunks.length > 0
        ? `Loading ${finished} of ${plural(chunks.length, 'week')} · ${plural(issues, 'issue')} found`
        : 'Loading worklogs…';
    return (
      <div className="tr-load-progress">
        <ProgressBar
          ariaLabel="Loading worklogs"
          value={snapshot ? snapshot.progress : undefined}
          isIndeterminate={!snapshot}
        />
        <span className="tr-secondary" role="status" aria-live="polite">
          {text}
        </span>
      </div>
    );
  }

  if (!snapshot || !snapshot.settled || snapshot.failedChunks === 0) return null;

  const failed = snapshot.chunks.filter((c) => c.phase === 'error');
  const detailItems = failed.flatMap((c) => {
    const e = c.error;
    if (!e) return [];
    const { description } = describeError(e, 'load');
    return [{ id: c.id, label: chunkLabel(c), description, details: e.details ?? [] }];
  });
  const detailsToggle = (
    <SectionMessageAction key="details" onClick={() => setShowDetails((v) => !v)}>
      {showDetails ? 'Hide details' : 'Show details'}
    </SectionMessageAction>
  );
  const details = showDetails && (
    <ul className="tr-details">
      {detailItems.map((d) => (
        <li key={d.id}>
          {d.label}: {d.description}
          {d.details.length > 0 && ` (${d.details.join(' ')})`}
        </li>
      ))}
    </ul>
  );

  if (failed.length === snapshot.chunks.length) {
    const first = failed.find((c) => c.error)?.error;
    const described = first
      ? describeError(first, 'load')
      : { title: "Data couldn't be loaded", description: 'Retry in a moment.' };
    return (
      <SectionMessage
        appearance="error"
        title={described.title}
        actions={[
          <SectionMessageAction key="retry" onClick={onRetryAll}>
            Retry
          </SectionMessageAction>,
          detailsToggle,
        ]}
      >
        <p>{described.description}</p>
        {details}
      </SectionMessage>
    );
  }

  return (
    <SectionMessage
      appearance="warning"
      title="Some data could not be loaded. Totals below are incomplete."
      actions={[
        <SectionMessageAction key="retry-all" onClick={onRetryAll}>
          Retry all
        </SectionMessageAction>,
        detailsToggle,
      ]}
    >
      <ul className="tr-failed-list">
        {failed.map((c) => {
          const title = c.error ? describeError(c.error, 'load').title : 'Not loaded';
          const label = chunkLabel(c);
          return (
            <li key={c.id} className="tr-failed-item">
              <span>
                {label}: {title}
              </span>
              <Button spacing="compact" appearance="subtle" aria-label={`Retry ${label}`} onClick={() => onRetryChunk(c.id)}>
                Retry
              </Button>
            </li>
          );
        })}
      </ul>
      {details}
    </SectionMessage>
  );
}
