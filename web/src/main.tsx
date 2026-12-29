// Where the app stands on its origin comes first of all, then the in-browser host: the viewer's modules read
// `window.miaiDesktop` as they load.
import { appLocation } from './base';
import './host/install';
import { mountPage } from '@miai/ui';
import App from './App';
import { preloadTiles } from '@viewer/board/Tile';
import '@miai/ui/tokens.css';
import '@miai/ui/chrome.css';
import '@viewer/styles.css';
import './localweb.css';
import { startOffline } from './offline';
import { startSideways } from './sideways';

// Opened at its root, the app starts on the play form (the viewer's own home opens on the review form, which here
// is one click away and where the library leads). An entry the app itself made (it carries a state) is left alone.
if (appLocation.pathname === '/' && window.history.state === null) {
  window.history.replaceState(null, '', `/play${appLocation.search}${appLocation.hash}`);
} else if (appLocation.pathname.length > 1 && appLocation.pathname.endsWith('/')) {
  // A static host may add a slash to an address that names a folder of its files: the app's addresses have none.
  window.history.replaceState(window.history.state, '', `${appLocation.pathname.replace(/\/+$/, '')}${appLocation.search}${appLocation.hash}`);
}

// Every tile face, fetched and decoded before a room needs it (the room also waits for them).
void preloadTiles();

mountPage(<App />);
startSideways();

// The built app keeps itself whole in the browser; the dev server always answers from source.
if (import.meta.env.PROD) startOffline();
