import '@atlaskit/css-reset';
import { createRoot } from 'react-dom/client';
import App from './App';
import { enableTheming } from './bridge';
import { FlagsProvider } from './components/flags';
import './styles.css';

async function start(): Promise<void> {
  // Forge: enable Jira theming before the first render so design tokens
  // (light/dark) are defined when components mount. Never throws.
  await enableTheming();
  // No <React.StrictMode>: its development-only double mount leaves the
  // Atlaskit modal portal empty (dialogs never appear in `vite dev`).
  // Production builds are not affected either way.
  createRoot(document.getElementById('root')!).render(
    <FlagsProvider>
      <App />
    </FlagsProvider>,
  );
}

void start();
