// The desktop app, driven as a player would use it: no server is started and no network is reachable from the page,
// and a game is played, kept, reviewed, and still there when the app is opened again.
//
//   node tests/e2e/desktop.mjs                 the repository's desktop/ run with its own Electron
//   MIAI_DESKTOP=release/.../miai-localweb node tests/e2e/desktop.mjs      a packaged build
//
// Needs a display: on a headless machine run it under `xvfb-run -a`.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from '../../web/node_modules/playwright-core/index.mjs';
import { playThrough, reviewShown } from './browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const packaged = process.env.MIAI_DESKTOP;
const profile = mkdtempSync(path.join(tmpdir(), 'miai-desktop-'));
const stamp = () => new Date().toISOString().slice(11, 19);

async function launch() {
  // The test reads the page in Chinese, as the browser tests do.
  const flags = ['--no-sandbox', '--lang=zh-CN', `--user-data-dir=${profile}`];
  const options = packaged
    ? { executablePath: path.resolve(root, packaged), args: flags }
    : { executablePath: path.join(root, 'desktop/node_modules/electron/dist/electron'), args: [path.join(root, 'desktop'), ...flags] };
  const app = await electron.launch(options);
  const page = await app.firstWindow();
  const problems = [];
  page.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
  page.on('pageerror', error => problems.push(String(error)));
  await page.waitForLoadState('load');
  return { app, page, problems };
}

let app;
try {
  let page;
  let problems;
  ({ app, page, problems } = await launch());
  const facts = await page.evaluate(async () => ({
    origin: window.location.origin,
    path: window.location.pathname,
    secure: window.isSecureContext,
    shell: window.miaiLocalwebShell?.kind,
    workers: (await navigator.serviceWorker?.getRegistrations?.() ?? []).length,
    // Anything but the app's own files is refused before it reaches a network.
    outside: await fetch('https://example.com/').then(response => response.status, () => 'failed'),
    elsewhere: await fetch('http://127.0.0.1:8642/').then(response => response.status, () => 'failed'),
  }));
  assert.deepEqual(facts, { origin: 'http://miai.localhost', path: '/play', secure: true, shell: 'desktop', workers: 0, outside: 502, elsewhere: 502 });
  problems.length = 0; // the two refused probes
  console.log(`${stamp()} window open at ${facts.origin}${facts.path}: no service worker, the network refused`);

  // The table without its pauses, as the settings page would set it.
  await page.evaluate(() => localStorage.setItem('miai.localweb.pace', 'instant'));
  await page.reload({ waitUntil: 'load' });
  await page.getByRole('button', { name: '单局', exact: true }).click();
  await page.getByRole('button', { name: '开始对局' }).click();
  await page.waitForURL(/\/p\/[A-Z0-9]{6}/, { timeout: 60_000 });
  const started = Date.now();
  const hands = await playThrough(page);
  console.log(`${stamp()} game over: ${hands} hand in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  const reviewing = Date.now();
  await page.getByRole('button', { name: '分析', exact: true }).click();
  await reviewShown(page);
  console.log(`${stamp()} review shown after ${((Date.now() - reviewing) / 1000).toFixed(1)} s`);
  assert.equal(await page.evaluate(async () => (await window.miaiDesktop.library()).length), 1);
  // The settings page says where the app's files are.
  await page.locator('.viewer-tools [data-tool="settings"]').click();
  await page.getByText('桌面版：全部内容都在本机，不需要网络').waitFor({ timeout: 30_000 });
  assert.deepEqual(problems, [], 'no errors on the page');
  await app.close();

  // Opened again, the app has kept its library and its reviews.
  ({ app, page, problems } = await launch());
  const kept = await page.evaluate(async () => ({
    games: (await window.miaiDesktop.library()).length,
    reviews: (await (await window.miaiLocalweb.hostReady).counts()).reviews,
    pace: localStorage.getItem('miai.localweb.pace'),
  }));
  assert.deepEqual(kept, { games: 1, reviews: 1, pace: 'instant' });
  assert.deepEqual(problems, []);
  console.log(`${stamp()} opened again: ${kept.games} game and ${kept.reviews} review kept`);
  console.log(`${stamp()} desktop run complete`);
} finally {
  await app?.close().catch(() => undefined);
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  } catch {
    // left for the system to clear
  }
}
