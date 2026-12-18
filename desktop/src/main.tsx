import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './sources.css'
import './styles/profiles.css'
import './styles/ui.css'
import './styles/theme.css'
import './styles/playerChrome.css'
import App from './App.tsx'
import { ExperienceModeProvider } from './utils/ExperienceModeContext'
import { AppearanceProvider, initAppearanceBeforePaint } from './theme/AppearanceContext'
import { ProfileRoot } from './components/profiles/ProfileRoot'
import { FloatingPlayerWindow } from './components/player/FloatingPlayerWindow'

initAppearanceBeforePaint();

const isFloatingPlayerWindow =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('floatingPlayer') === '1';

window.addEventListener('error', (event) => {
  const stack = event.error instanceof Error
    ? event.error.stack
    : event.filename ? `    at ${event.filename}:${event.lineno}:${event.colno}` : undefined;
  if (event.error instanceof Error || event.filename) {
    void window.cloudstream?.reportRendererError('renderer_exception', stack?.slice(0, 12_000)).catch(() => undefined);
  }
});
window.addEventListener('unhandledrejection', (event) => {
  const stack = event.reason instanceof Error ? event.reason.stack : undefined;
  void window.cloudstream?.reportRendererError('renderer_rejection', stack?.slice(0, 12_000)).catch(() => undefined);
});

/**
 * The experience mode wraps everything, including `App` itself.
 *
 * It decides what the player, the source list and every error say, so a tree
 * mounted outside it would fall back to the context default and quietly show a
 * viewer the internals. Wrapping at the root is the only placement where that
 * cannot happen.
 *
 * Inside it, `ProfileRoot` mounts `App` once per viewer profile — see there.
 */
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppearanceProvider>
      {isFloatingPlayerWindow ? (
        <FloatingPlayerWindow />
      ) : (
        <ExperienceModeProvider>
          <ProfileRoot>
            <App />
          </ProfileRoot>
        </ExperienceModeProvider>
      )}
    </AppearanceProvider>
  </StrictMode>,
)
