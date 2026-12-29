// Tells the page it runs inside the packaged desktop app: its files come from the app itself, so it keeps no
// offline copy of its own (no service worker) and says so in its settings.
const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('miaiLocalwebShell', { kind: 'desktop', platform: process.platform });
