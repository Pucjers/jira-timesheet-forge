// In-app success/error/info flags, rendered by an Atlaskit FlagGroup in the
// bottom-left corner like Jira's own notifications. Success and info flags
// dismiss themselves; errors stay until the user closes them.
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import Flag, { AutoDismissFlag, FlagGroup } from '@atlaskit/flag';
import CheckMarkIcon from '@atlaskit/icon/core/check-mark';
import ErrorIcon from '@atlaskit/icon/core/error';
import InformationIcon from '@atlaskit/icon/core/information';
import { token } from '@atlaskit/tokens';

type FlagKind = 'success' | 'error' | 'info';

interface FlagItem {
  id: number;
  kind: FlagKind;
  title: string;
  description?: string;
}

export interface FlagsApi {
  success(title: string, description?: string): void;
  error(title: string, description?: string): void;
  info(title: string, description?: string): void;
}

/** Seconds before success/info flags disappear (hovering or focusing a flag pauses the timer). */
const AUTO_DISMISS_SECONDS = 5;
/** Keep the stack short: older flags are dropped when more pile up. */
const MAX_FLAGS = 5;

const FlagsContext = createContext<FlagsApi | null>(null);

function FlagIcon({ kind }: { kind: FlagKind }): JSX.Element {
  switch (kind) {
    case 'success':
      return <CheckMarkIcon label="Success" color={token('color.icon.success')} />;
    case 'error':
      return <ErrorIcon label="Error" color={token('color.icon.danger')} />;
    case 'info':
    default:
      return <InformationIcon label="Information" color={token('color.icon.information')} />;
  }
}

export function FlagsProvider(props: { children: ReactNode }): JSX.Element {
  const [flags, setFlags] = useState<FlagItem[]>([]);
  const nextId = useRef(1);

  const add = useCallback((kind: FlagKind, title: string, description?: string) => {
    const id = nextId.current++;
    // Newest first: FlagGroup shows its first child on top of the stack.
    setFlags((prev) => [{ id, kind, title, description }, ...prev].slice(0, MAX_FLAGS));
  }, []);

  const dismiss = useCallback((id: number | string) => {
    setFlags((prev) => prev.filter((f) => f.id !== id));
  }, []);

  const api = useMemo<FlagsApi>(
    () => ({
      success: (title, description) => add('success', title, description),
      error: (title, description) => add('error', title, description),
      info: (title, description) => add('info', title, description),
    }),
    [add],
  );

  return (
    <FlagsContext.Provider value={api}>
      {props.children}
      <FlagGroup onDismissed={dismiss} label="Notifications">
        {flags.map((f) =>
          f.kind === 'error' ? (
            <Flag
              key={f.id}
              id={f.id}
              title={f.title}
              description={f.description}
              icon={<FlagIcon kind={f.kind} />}
              onDismissed={dismiss}
            />
          ) : (
            <AutoDismissFlag
              key={f.id}
              id={f.id}
              title={f.title}
              description={f.description}
              icon={<FlagIcon kind={f.kind} />}
              autoDismissSeconds={AUTO_DISMISS_SECONDS}
              onDismissed={dismiss}
            />
          ),
        )}
      </FlagGroup>
    </FlagsContext.Provider>
  );
}

/** success/error/info flags. Must be used inside <FlagsProvider>. */
export function useFlags(): FlagsApi {
  const ctx = useContext(FlagsContext);
  if (!ctx) throw new Error('useFlags() must be used inside <FlagsProvider>.');
  return ctx;
}
