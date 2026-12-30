// The promise the app makes, checked in a real browser: after one visit it needs no server and no network.
//
//   1. Visit the app once and wait until it says it is kept for offline use.
//   2. Stop the server and cut the browser's network.
//   3. Open the app again, play a whole game against Miai, find it in the library, and review it.
import assert from 'node:assert/strict';
import { DEVICE, ENGINE, openBrowser, playThrough, reviewShown, serve } from './browser.mjs';

const length = process.argv[2] ?? '单局';
const server = await serve();
const { context, page, problems } = await openBrowser();
// Published in a folder of a site, the app asks its origin for nothing outside that folder.
const astray = [];
context.on('request', request => { if (/^https?:/.test(request.url()) && !server.holds(request.url())) astray.push(request.url()); });
const stamp = () => new Date().toISOString().slice(11, 19);
console.log(`${stamp()} ${ENGINE}${DEVICE === null ? '' : ` as ${DEVICE}`}`);
try {
  await page.goto(server.url + '/play', { waitUntil: 'load' });
  const began = Date.now();
  await page.locator('.localweb-offline[data-kind="ready"]').waitFor({ timeout: 300_000 });
  console.log(`${stamp()} kept for offline use after ${((Date.now() - began) / 1000).toFixed(1)} s`);
  const cached = await page.evaluate(async () => {
    const [name] = (await caches.keys()).filter(each => each.startsWith('miai-localweb'));
    return (await (await caches.open(name)).keys()).length;
  });
  assert.ok(cached > 300, `the cache holds the whole app (${cached} files)`);

  assert.deepEqual(problems, [], 'no errors on the first visit');
  await server.stop();
  await context.setOffline(true);
  const reachable = await page.evaluate(() => fetch(`/not-kept-${Date.now()}.txt`, { cache: 'no-store' }).then(() => true, () => false));
  assert.equal(reachable, false, 'nothing outside the cache answers any more');
  problems.length = 0; // the probe's own failed request
  console.log(`${stamp()} server stopped, network off`);

  await page.reload({ waitUntil: 'load' });
  await page.getByRole('button', { name: length, exact: true }).click();
  await page.getByRole('button', { name: '开始对局' }).click();
  await page.waitForURL(/\/p\/[A-Z0-9]{6}/, { timeout: 60_000 });
  const started = Date.now();
  const hands = await playThrough(page);
  console.log(`${stamp()} game over offline: ${hands} hands in ${((Date.now() - started) / 1000).toFixed(1)} s`);

  // The game's log from the end of the table: a tab of its own on a desktop, the same window in a Home Screen app.
  const log = page.getByRole('button', { name: '牌谱', exact: true });
  await log.waitFor({ timeout: 30_000 });
  const [popup] = await Promise.all([page.waitForEvent('popup', { timeout: 4000 }).catch(() => null), log.click()]);
  if (popup !== null) {
    await popup.waitForURL(url => server.holds(url) && /^\/log\/[0-9a-f]{20}$/.test(server.path(url)), { timeout: 30_000 });
    await popup.getByRole('button', { name: '下载' }).waitFor({ timeout: 30_000 });
    await popup.close();
  } else {
    await page.waitForURL(/\/log\/[0-9a-f]{20}/, { timeout: 30_000 });
    await page.getByRole('button', { name: '下载' }).waitFor({ timeout: 30_000 });
    await page.goBack();
    await page.getByRole('button', { name: '分析', exact: true }).waitFor({ timeout: 60_000 });
  }
  console.log(`${stamp()} the game's log opened ${popup !== null ? 'in a tab of its own' : 'in the same window'}`);

  const reviewing = Date.now();
  await page.getByRole('button', { name: '分析', exact: true }).click();
  await reviewShown(page);
  console.log(`${stamp()} review shown after ${((Date.now() - reviewing) / 1000).toFixed(1)} s at ${server.path(page.url())}`);

  // A frame of the review is kept as a position, found again in the saved positions, and opened: the room asks
  // before it tells (the marks on the tiles are off and it cannot be stepped), then shows the answer.
  await page.getByRole('button', { name: '下一差异' }).click();
  await page.getByRole('button', { name: '☆ 收藏局面' }).click();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByRole('button', { name: '★ 已收藏' }).waitFor({ timeout: 20_000 });
  await page.locator('.viewer-tools [data-tool="home"]').click();
  await page.getByRole('link', { name: /收藏夹/ }).click();
  await page.locator('.localweb-position-open').first().click();
  await page.locator('.localweb-asking-card').waitFor({ timeout: 60_000 });
  const asked = page.url();
  await page.keyboard.press('ArrowRight');
  assert.equal(page.url(), asked, 'a position that asks is not stepped');
  assert.equal(await page.locator('.self .model-bars, .self .choice.pick, .self .choice.played').count(), 0, 'and shows nothing of the answer');
  await page.getByRole('button', { name: '显示答案' }).click();
  await page.locator('.self .choice.played, .self .choice.pick, .calls .odds.played, .calls .odds.pick').first().waitFor({ timeout: 20_000 });
  assert.equal((await page.evaluate(() => window.miaiLocalweb.favorites.list())).positions.length, 1);
  console.log(`${stamp()} a position kept, opened covered, and answered`);
  await page.goto(`${server.url}/r/${server.path(asked).slice(3)}`, { waitUntil: 'load' });
  await reviewShown(page, 60_000);

  // A deep link opened with no network: the entry comes from the cache and the review from the browser's storage.
  await page.reload({ waitUntil: 'load' });
  await reviewShown(page, 60_000);

  // The hand played on from a frame of the review, as the room's Simulate and Take over buttons open it.
  const review = server.path(page.url()).slice(3);
  const frame = await page.evaluate(async id => {
    const status = await (await fetch(`/api/reviews/${id}`, { headers: { 'x-miai-protocol': document.querySelector('meta[name="miai-protocol"]').content } })).json();
    return status.review.decisions[Math.min(4, status.review.decisions.length - 1)].at + 1;
  }, review);
  const simulating = Date.now();
  await page.goto(`${server.url}/r/${review}/simulate/${frame}/recorded-draws`, { waitUntil: 'load' });
  await page.waitForURL(url => /^\/r\/[0-9a-f]{20}$/.test(server.path(url)) && !url.pathname.endsWith(review), { timeout: 120_000 });
  await reviewShown(page);
  console.log(`${stamp()} simulation from frame ${frame} reviewed after ${((Date.now() - simulating) / 1000).toFixed(1)} s at ${server.path(page.url())}`);
  await page.goto(`${server.url}/r/${review}/take-over/${frame}/recorded-draws`, { waitUntil: 'load' });
  await page.waitForURL(/\/p\/[A-Z0-9]{6}/, { timeout: 120_000 });
  await playThrough(page);
  console.log(`${stamp()} taken over from frame ${frame} and played to the end`);
  // The app's own check before a flight, run with the network already gone: files, both models, storage.
  await page.goto(server.url + '/settings', { waitUntil: 'load' });
  await page.getByRole('button', { name: '开始自检' }).click();
  const verdict = page.locator('.localweb-verdict');
  await verdict.waitFor({ timeout: 180_000 });
  const rows = await page.locator('.settings-row:has(.localweb-check)').allInnerTexts();
  console.log(`${stamp()} self-check offline: ${rows.map(row => row.replace(/\s+/g, ' ')).join(' | ')}`);
  assert.equal(await verdict.getAttribute('data-ready'), 'true', 'the check passes with no network');

  await page.goto(server.url + '/library', { waitUntil: 'load' });
  await page.getByText('Miai C').first().waitFor({ timeout: 30_000 });
  const games = await page.evaluate(async () => (await window.miaiDesktop.library()).length);
  assert.ok(games >= 1 && games <= 2, `the games are in the library (${games})`);
  assert.deepEqual(problems, [], 'no errors on the page, and nothing it asked for went unanswered');
  assert.deepEqual(astray, [], 'nothing was asked of the origin outside the app\'s folder');
  console.log(`${stamp()} offline run complete: library holds ${games} game(s)`);
} catch (error) {
  // What the page itself complained of on the way is the first thing to read.
  if (problems.length > 0) console.error('The page reported:', problems.slice(0, 20));
  throw error;
} finally {
  await context.close();
  await server.stop();
}
