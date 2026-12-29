// Two tabs of one browser share its storage: a table is played by one of them at a time, and closing it from one
// closes it in the other.
import assert from 'node:assert/strict';
import { openBrowser, playThrough, serve } from './browser.mjs';

const server = await serve();
const { context, page: first, problems } = await openBrowser();
const stamp = () => new Date().toISOString().slice(11, 19);
const debug = page => page.evaluate(async () => (await window.miaiLocalweb.hostReady).debug());
try {
  await first.goto(server.url + '/play', { waitUntil: 'load' });
  await first.getByRole('button', { name: '东风战', exact: true }).click();
  await first.getByRole('button', { name: '开始对局' }).click();
  await first.waitForURL(/\/p\/[A-Z0-9]{6}/, { timeout: 60_000 });
  const code = new URL(first.url()).pathname.slice(3);
  await first.locator('label.od-switch', { hasText: '自动摸切' }).waitFor({ timeout: 60_000 });

  // The same table opened in a second tab: that tab waits, and the first goes on playing it alone.
  const second = await context.newPage();
  second.on('pageerror', error => problems.push(String(error)));
  await second.goto(`${server.url}/p/${code}`, { waitUntil: 'load' });
  await second.waitForTimeout(2500);
  const waiting = await debug(second);
  assert.deepEqual(waiting.held, [], 'the second tab does not hold the table');
  assert.ok(waiting.rooms[code]?.loading, 'it waits for the tab that plays it');
  assert.deepEqual((await debug(first)).held, [code]);
  console.log(`${stamp()} table ${code}: played by the first tab, the second waits`);

  // A new table opened from the second tab ends the first one, in both tabs.
  await second.goto(server.url + '/play', { waitUntil: 'load' });
  await second.getByRole('button', { name: '单局', exact: true }).click();
  await second.getByRole('button', { name: '开始对局' }).click();
  await second.waitForURL(/\/p\/[A-Z0-9]{6}/, { timeout: 60_000 });
  const next = new URL(second.url()).pathname.slice(3);
  assert.notEqual(next, code);
  await first.locator('button.action-btn', { hasText: '返回首页' }).waitFor({ timeout: 30_000 });
  assert.ok(!(code in (await debug(first)).rooms), 'the first tab let its table go');
  assert.equal(await second.evaluate(async id => (await window.miaiLocalweb.store.getRoom(id)) === null, code), true);
  console.log(`${stamp()} the second tab opened ${next}; the first tab's table is closed`);
  await playThrough(second);
  assert.equal((await second.evaluate(() => window.miaiDesktop.library())).length, 1);
  assert.deepEqual(problems, [], 'no errors on the pages');
  console.log(`${stamp()} two-tab run complete`);
} finally {
  await context.close();
  await server.stop();
}
