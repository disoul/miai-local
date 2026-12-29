// A table survives its page: reloaded in the middle of a hand, it is rebuilt from its journal and played to the end;
// and a table left unfinished is closed when the player opens another.
import assert from 'node:assert/strict';
import { openBrowser, playThrough, serve } from './browser.mjs';

const server = await serve();
const { context, page, problems } = await openBrowser();
const stamp = () => new Date().toISOString().slice(11, 19);
const debug = () => page.evaluate(async () => (await window.miaiLocalweb.hostReady).debug());
const start = async length => {
  await page.goto(server.url + '/play', { waitUntil: 'load' });
  await page.getByRole('button', { name: length, exact: true }).click();
  await page.getByRole('button', { name: '开始对局' }).click();
  await page.waitForURL(/\/p\/[A-Z0-9]{6}/, { timeout: 60_000 });
  return server.path(page.url()).slice(3);
};
try {
  const first = await start('东风战');
  // Let the table play a few turns: every draw discarded, every call passed, a win taken should one come.
  for (const name of ['自动和牌', '自动摸切', '不吃碰杠']) await page.locator('label.od-switch', { hasText: name }).click();
  let before = (await debug()).rooms[first].session;
  // (An early win ends the hand before that: the page is then reloaded at the hand's end instead.)
  for (const until = Date.now() + 120_000; before.steps < 25 && !before.waiting; before = (await debug()).rooms[first].session) {
    assert.ok(Date.now() < until, 'the table plays on by itself');
    await page.waitForTimeout(200);
  }
  console.log(`${stamp()} table ${first}: ${before.steps} steps, ${before.events} events; reloading the page`);

  await page.reload({ waitUntil: 'load' });
  await page.locator('label.od-switch', { hasText: '自动摸切' }).waitFor({ timeout: 60_000 });
  const after = (await debug()).rooms[first].session;
  assert.ok(after.steps >= before.steps, 'the rebuilt table has every step of the journal');
  assert.ok(after.events >= before.events, 'and every event');
  console.log(`${stamp()} rebuilt at ${after.steps} steps; playing on`);
  const hands = await playThrough(page);
  console.log(`${stamp()} game over after ${hands} hand ends`);
  let library = await page.evaluate(() => window.miaiDesktop.library());
  assert.equal(library.length, 1);
  assert.equal(library[0].length, 'east');

  // A table left in the middle: opened again on its home page, the app asks first whether to go on with it.
  const left = await start('单局');
  await page.waitForTimeout(1500);
  const offer = page.locator('.localweb-resume');
  await page.goto(server.url + '/play', { waitUntil: 'load' });
  await offer.getByRole('button', { name: '继续对局' }).click();
  await page.waitForURL(url => server.path(url) === `/p/${left}`, { timeout: 30_000 });
  await page.locator('label.od-switch', { hasText: '自动摸切' }).waitFor({ timeout: 60_000 });
  assert.ok(left in (await debug()).rooms, 'the table that was left is played again');
  console.log(`${stamp()} table ${left}: left, offered, gone back to`);
  // (Leaving a table the moment it shows would break off the loading of its sounds: a complaint of the page, not a fault.)
  await page.waitForTimeout(1500);
  // Turned down for the moment, the offer waits in a corner of the page; taken from there and given up (in two
  // taps), the table is closed and gone.
  await page.goto(server.url + '/play', { waitUntil: 'load' });
  await offer.getByRole('button', { name: '稍后再说' }).click();
  await page.getByRole('button', { name: '继续上次对局' }).click();
  await offer.getByRole('button', { name: '放弃这一局' }).click();
  await offer.getByRole('button', { name: /确认放弃/ }).click();
  await offer.waitFor({ state: 'detached', timeout: 30_000 });
  assert.equal(await page.evaluate(async code => (await window.miaiLocalweb.store.getRoom(code)) === null, left), true, 'the table given up is gone from storage');
  assert.equal(await page.evaluate(() => window.miaiLocalweb.unfinished()), null);
  // With nothing left unfinished, nothing is asked.
  const next = await start('单局');
  assert.notEqual(left, next);
  await playThrough(page);
  assert.ok(!(left in (await debug()).rooms), 'the table that was given up stays closed');
  library = await page.evaluate(() => window.miaiDesktop.library());
  assert.equal(library.length, 2, 'only finished games are kept');

  // Around the app by its toolbar, without a page load: settings (where the table's speed is chosen), the library,
  // and from a game of the library to the review form.
  await page.locator('.viewer-tools [data-tool="settings"]').click();
  await page.getByRole('button', { name: '快速', exact: true }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('miai.localweb.pace')), 'fast');
  await page.getByRole('button', { name: '无停顿', exact: true }).click();
  await page.getByText('已保存的分析').waitFor({ timeout: 30_000 });
  await page.locator('.viewer-tools [data-tool="library"]').click();
  await page.locator('table tbody tr').first().click();
  await page.locator('section:not([hidden]) textarea').waitFor({ timeout: 30_000 });
  await page.waitForFunction(() => document.querySelector('section:not([hidden]) textarea')?.value.includes('"log"'), null, { timeout: 30_000 });
  assert.equal(server.path(page.url()), '/');
  await page.locator('.viewer-tools [data-tool="back"]').click();
  await page.waitForURL(/\/library/, { timeout: 30_000 });

  // A kept game's own page, and its removal.
  const id = library[0].id;
  await page.goto(`${server.url}/log/${id}`, { waitUntil: 'load' });
  await page.getByRole('button', { name: '下载' }).waitFor({ timeout: 30_000 });
  page.once('dialog', dialog => void dialog.accept());
  await page.getByRole('button', { name: '删除' }).click();
  await page.waitForURL(/\/library/, { timeout: 30_000 });
  assert.equal((await page.evaluate(() => window.miaiDesktop.library())).length, 1);
  assert.deepEqual(problems, [], 'no errors on the page');
  console.log(`${stamp()} resume run complete`);
} finally {
  await context.close();
  await server.stop();
}
