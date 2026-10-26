// Small Atlaskit confirmation modal (never window.confirm: it is blocked or
// ugly inside the Forge iframe). Used for "Delete worklog?" in the drill-down.
import type { ReactNode } from 'react';
import Button from '@atlaskit/button/new';
import Modal, { ModalBody, ModalFooter, ModalHeader, ModalTitle } from '@atlaskit/modal-dialog';

export interface ConfirmDialogProps {
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** 'danger' for destructive actions (red button and warning title icon). */
  appearance?: 'danger' | 'warning' | 'primary';
  /** Shows a spinner in the confirm button and disables both buttons. */
  isConfirming?: boolean;
  onConfirm(): void;
  onCancel(): void;
}

export function ConfirmDialog(props: ConfirmDialogProps): JSX.Element {
  const { title, children, confirmLabel, cancelLabel = 'Cancel', appearance = 'primary', isConfirming = false } = props;
  const titleAppearance = appearance === 'primary' ? undefined : appearance;
  return (
    <Modal
      width="small"
      label={title}
      onClose={() => {
        if (!isConfirming) props.onCancel();
      }}
      shouldCloseOnOverlayClick={!isConfirming}
      shouldCloseOnEscapePress={!isConfirming}
    >
      <ModalHeader>
        <ModalTitle appearance={titleAppearance}>{title}</ModalTitle>
      </ModalHeader>
      {children ? <ModalBody>{children}</ModalBody> : null}
      <ModalFooter>
        <Button appearance="subtle" onClick={props.onCancel} isDisabled={isConfirming} autoFocus>
          {cancelLabel}
        </Button>
        <Button appearance={appearance} onClick={props.onConfirm} isLoading={isConfirming}>
          {confirmLabel}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
