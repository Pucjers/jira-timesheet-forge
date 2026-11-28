import type { ReactNode } from 'react';
import Button from '@atlaskit/button/new';
import Heading from '@atlaskit/heading';
import AddIcon from '@atlaskit/icon/core/add';

export interface PageHeaderProps {
  /** Project page: shown after the title ("Time Report · Project name"). */
  projectName?: string;
  onLogTime(): void;
  /** <SavedViewsMenu/>, <ExportMenu/>, <SettingsPopup/> in that order. */
  actions: ReactNode;
}

export function PageHeader({ projectName, onLogTime, actions }: PageHeaderProps) {
  return (
    <header className="tr-header">
      <div className="tr-header-title">
        <Heading size="large" as="h1">
          {projectName ? `Time Report · ${projectName}` : 'Time Report'}
        </Heading>
      </div>
      <div className="tr-header-actions">
        <Button appearance="primary" iconBefore={AddIcon} onClick={onLogTime}>
          Log time
        </Button>
        {actions}
      </div>
    </header>
  );
}
