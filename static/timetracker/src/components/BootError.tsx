import { useState } from 'react';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import { describeError, type AppError } from '../lib/errors';

export interface BootErrorProps {
  error: AppError;
  onRetry(): void;
}

/** Shown when the page could not start (context, user, projects or users failed to load). */
export function BootError({ error, onRetry }: BootErrorProps) {
  const [showDetails, setShowDetails] = useState(false);
  const { title, description } = describeError(error, 'load');
  const details = error.details ?? [];
  const actions = [
    <SectionMessageAction key="retry" onClick={onRetry}>
      Retry
    </SectionMessageAction>,
  ];
  if (details.length > 0) {
    actions.push(
      <SectionMessageAction key="details" onClick={() => setShowDetails((v) => !v)}>
        {showDetails ? 'Hide details' : 'Show details'}
      </SectionMessageAction>,
    );
  }
  return (
    <div className="tr-page">
      <div className="tr-boot-error">
        <SectionMessage appearance="error" title={`Time Report couldn't start: ${title}`} actions={actions}>
          <p>{description}</p>
          {showDetails && (
            <ul className="tr-details">
              {details.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          )}
        </SectionMessage>
      </div>
    </div>
  );
}
