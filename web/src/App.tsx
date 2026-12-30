import { navigate, type RouteTable } from '@miai/ui';
import { useLocalCheck } from '@viewer/localCheck';
import { takesOf } from '@viewer/sounds/host';
import type { SoundHost } from '@viewer/sounds/host';
import { createViewerApp } from '@viewer/ViewerApp';
import FavoritesPage from './pages/FavoritesPage';
import LocalHome from './pages/LocalHome';
import LocalRoom from './pages/LocalRoom';
import LocalSettings from './pages/LocalSettings';
import LogPage from './pages/LogPage';

const sounds: SoundHost = {
  // The site's compressed takes of the viewer's rendered sounds.
  takes: takesOf(import.meta.glob<string>('../../upstream/miai-riichi-viewer/miai/riichi/frontend/src/sounds/compressed/*.mp3',
    { eager: true, query: '?url', import: 'default' })),
  level: 30,
  read: () => Promise.reject(new Error('Sound packs are read from the network, which this offline app never uses.')),
};

// This app's own pages come before the viewer's shared routes, and take their addresses where both have one.
const pages: RouteTable['routes'] = [
  { pattern: '/settings', path: /^\/settings\/?$/, lazy: true, page: () => <LocalSettings sounds={sounds} navigate={navigate} /> },
  { pattern: '/favorites', path: /^\/favorites\/?$/, lazy: false, page: () => <FavoritesPage navigate={navigate} /> },
  { pattern: '/log/:id', path: /^\/log\/([0-9a-f]{20})\/?$/, lazy: false, page: ([id]) => <LogPage key={id} id={id} navigate={navigate} /> },
  { pattern: '/r/:review', path: /^\/r\/([0-9a-f]{20})\/?$/, lazy: false, page: ([id]) => <LocalRoom key={id} id={id} navigate={navigate} /> },
];

export default createViewerApp(pages, { Home: LocalHome, useRequestCheck: useLocalCheck, sounds });
