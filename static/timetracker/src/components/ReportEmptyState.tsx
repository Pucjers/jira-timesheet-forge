import Button from '@atlaskit/button/new';
import EmptyState from '@atlaskit/empty-state';

export interface ReportEmptyStateProps {
  /** Some filter besides the date range is set. */
  hasFilters: boolean;
  onLogTime(): void;
  onClearFilters?(): void;
}

export function ReportEmptyState({ hasFilters, onLogTime, onClearFilters }: ReportEmptyStateProps) {
  return (
    <div className="tr-empty">
      <EmptyState
        header="No time logged in this period"
        headingLevel={2}
        headingSize="xsmall"
        description={
          hasFilters
            ? 'Nothing matches the current filters. Try another period or remove some filters.'
            : 'Try another period, or log time to see it here.'
        }
        primaryAction={
          <Button appearance="primary" onClick={onLogTime}>
            Log time
          </Button>
        }
        secondaryAction={
          hasFilters && onClearFilters ? <Button onClick={onClearFilters}>Clear filters</Button> : undefined
        }
      />
    </div>
  );
}
