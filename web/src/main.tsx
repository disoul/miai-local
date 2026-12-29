// The in-browser host installs first: the viewer's modules read `window.miaiDesktop` as they load.
import './host/install';
import { mountPage } from '@miai/ui';
import App from './App';
import { preloadTiles } from '@viewer/board/Tile';
import '@miai/ui/tokens.css';
import '@miai/ui/chrome.css';
import '@viewer/styles.css';
import './localweb.css';
import { startOffline } from './offline';

// Opened at its root, the app starts on the play form (the viewer's own home opens on the review form, which here
// is one click away and where the library leads). An entry the app itself made (it carries a state) is left alone.
if (window.location.pathname === '/' && window.history.state === null) {
  window.history.replaceState(null, '', `/play${window.location.search}${window.location.hash}`);
}

// Every tile face, fetched and decoded before a room needs it (the room also waits for them).
void preloadTiles();

mountPage(<App />);

// The built app keeps itself whole in the browser; the dev server always answers from source.
if (import.meta.env.PROD) startOffline();
