// What the browser tests share: the built app behind its static server, and a browser page on it.
import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices, webkit } from '../../web/node_modules/playwright-core/index.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** The app at `url` (no slash at its end); `path` gives the app's own path in one of its addresses: without the
 *  folder the app is published in, where it is in one. */
function placed(url, stop) {
  const folder = new URL(url).pathname.replace(/\/+$/, '');
  const { origin } = new URL(url);
  return {
    url, stop,
    path: address => new URL(String(address)).pathname.slice(folder.length) || '/',
    /** Whether an address of this origin is one of the app's: in its folder, where it has one. */
    holds: address => {
      const asked = new URL(String(address));
      return asked.origin !== origin || folder === '' || asked.pathname.startsWith(`${folder}/`);
    },
  };
}

/** Start `scripts/serve.mjs` on a port of its own; `stop()` ends it (the app must then run from its own cache). */
export async function serve(port = 18000 + Math.floor(Math.random() * 2000)) {
  // MIAI_URL names a published copy to test instead (https://disoul.github.io/miai-local): there is no server of ours to stop
  // then, and the tests cut the browser's network alone.
  if (process.env.MIAI_URL) return placed(process.env.MIAI_URL.replace(/\/+$/, ''), async () => undefined);
  // MIAI_DIST names another build to test than the repository's dist/.
  const dist = path.resolve(root, process.env.MIAI_DIST ?? 'dist');
  if (!existsSync(path.join(dist, 'index.html'))) throw new Error(`No built app at ${dist}: run "npm run build" first.`);
  const child = spawn(process.execPath, [path.join(root, 'scripts/serve.mjs'), '--port', String(port), '--dir', dist], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => {
    child.stdout.once('data', resolve);
    child.once('exit', code => reject(new Error(`The static server exited with code ${code}.`)));
  });
  // The server never outlives the test, however the test ends.
  process.on('exit', () => child.kill());
  let stopped = null;
  const stop = () => {
    stopped ??= new Promise(resolve => {
      child.once('exit', resolve);
      child.kill();
    });
    return stopped;
  };
  // The app's addresses start where the build was made to stand: at the server's root, or in a folder of it.
  const folder = /(?:src|href)="(\/(?:[^"]*\/)?)assets\//.exec(readFileSync(path.join(dist, 'index.html'), 'utf8'))?.[1].replace(/\/$/, '') ?? '';
  return placed(`http://127.0.0.1:${port}${folder}`, stop);
}

function executable() {
  for (const candidate of [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium']) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return undefined; // Playwright's own download
}

/** Which engine the tests drive: Chrome by default; `MIAI_BROWSER=webkit` for the engine Safari is built on.
 *  `MIAI_DEVICE` names one of Playwright's devices to stand in for (`iPhone 15`: its screen, touch and user agent),
 *  and `MIAI_STANDALONE=1` tells the page it was opened from the Home Screen, as an installed app is. */
export const ENGINE = process.env.MIAI_BROWSER || 'chromium';
export const DEVICE = process.env.MIAI_DEVICE || null;

/** A page in a fresh browser profile (its storage, caches and service workers start empty). */
export async function openBrowser({ pace = 'instant', locale = 'zh-CN', width = 1280, height = 800 } = {}) {
  const profile = mkdtempSync(path.join(tmpdir(), 'miai-localweb-'));
  let screen = { viewport: { width, height } };
  if (DEVICE !== null) {
    if (!(DEVICE in devices)) throw new Error(`Playwright knows no device called ${DEVICE}.`);
    const { defaultBrowserType: _type, ...described } = devices[DEVICE];
    screen = described;
  }
  const context = ENGINE === 'webkit'
    ? await webkit.launchPersistentContext(profile, { ...screen, locale })
    : await chromium.launchPersistentContext(profile, { ...screen, locale, executablePath: executable(), args: ['--no-sandbox'] });
  if (process.env.MIAI_STANDALONE) {
    await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true }));
  }
  // The profile goes with the browser. Chrome may still be writing as it closes: the removal retries, and a
  // directory left behind in the system's temporary folder is no failure of the test.
  context.on('close', () => {
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch {
      // left for the system to clear
    }
  });
  const page = context.pages()[0] ?? await context.newPage();
  const problems = [];
  page.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
  page.on('pageerror', error => problems.push(String(error)));
  if (pace) await context.addInitScript(value => { try { localStorage.setItem('miai.localweb.pace', value); } catch { /* no storage */ } }, pace);
  return { context, page, problems };
}

/** Play the table on the page to the end of its game with the table's own switches: every draw is discarded, every
 *  win taken, every call passed. Returns how many hands ended on the way. */
export async function playThrough(page, { handTimeout = 240_000 } = {}) {
  // Each hand starts with the switches off, as the table resets them.
  const arm = async () => {
    for (const name of ['自动和牌', '自动摸切', '不吃碰杠']) {
      const toggle = page.locator('label.od-switch', { hasText: name });
      if (!await toggle.locator('input').isChecked()) await toggle.click();
    }
  };
  await arm();
  let hands = 0;
  for (;;) {
    const next = page.getByRole('button', { name: '下一局' });
    const review = page.getByRole('button', { name: '分析', exact: true });
    const which = await Promise.race([
      next.waitFor({ timeout: handTimeout }).then(() => 'next'),
      review.waitFor({ timeout: handTimeout }).then(() => 'final'),
    ]).catch(async error => {
      // A table that stopped: say where it stands before failing.
      console.error('The table did not go on. Page:', (await page.evaluate(() => document.body.innerText)).replace(/\n+/g, ' | ').slice(0, 600));
      console.error('Host:', JSON.stringify(await page.evaluate(async () => (await window.miaiLocalweb.hostReady).debug())));
      if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}-stuck.png` });
      throw error;
    });
    if (which === 'final') return hands;
    hands += 1;
    await next.click();
    // The frames of a hand's end are stepped through with the same button; the switches come back with the deal.
    await page.waitForTimeout(250);
    if (!await next.isVisible() && !await review.isVisible()) await arm();
  }
}

/** Wait until the review room has drawn its table. */
export async function reviewShown(page, timeout = 600_000) {
  await page.waitForURL(/\/r\/[0-9a-f]{20}/, { timeout: 60_000 });
  await page.getByRole('button', { name: '下一差异' }).waitFor({ timeout }).catch(async error => {
    // A review that did not come: say where the page and its host stand before failing.
    console.error('The review was not shown. Page:', (await page.evaluate(() => document.body.innerText)).replace(/\n+/g, ' | ').slice(0, 600));
    console.error('Host:', JSON.stringify(await page.evaluate(async () => (await window.miaiLocalweb.hostReady).debug())));
    throw error;
  });
}
