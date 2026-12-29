// The browser review against the original Python review of the same games: the same decisions, plays and judgments,
// and the model's figures within the float tolerance of two builds of one engine (native AVX and WebAssembly SIMD).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lib, modelFor } from './lib/mikiri.mjs';
import { canonical, game as readGame, reviews } from './lib/fixtures.mjs';
import { handSpans, reviewHand, reviewPayload, reviewRefusal, shownReview, type StoredOption } from '../web/src/host/review.ts';

const P_TOLERANCE = 2e-3;       // probabilities
const CLASS_TOLERANCE = 30;     // of 10000
const REWARD_TOLERANCE = 3;     // hundredths of a pt
const only = process.env.REVIEW_ONLY;

function compareOptions(actual: StoredOption[], expected: StoredOption[], where: string, stats: Record<string, number>): void {
  assert.equal(actual.length, expected.length, `${where}: option count`);
  // Near-equal logits may swap neighbours between the two builds: match options by event.
  const pool = [...actual];
  expected.forEach((want, index) => {
    let at = canonical(pool[index]?.event) === canonical(want.event) ? index : pool.findIndex(option => canonical(option.event) === canonical(want.event));
    assert.ok(at >= 0, `${where}: option ${canonical(want.event)} missing`);
    if (at !== index) stats.reordered += 1;
    const got = pool[at];
    stats.p = Math.max(stats.p, Math.abs(got.p - want.p));
    assert.ok(Math.abs(got.p - want.p) <= P_TOLERANCE, `${where}: p ${got.p} vs ${want.p}`);
    assert.equal(got.classes.length, want.classes.length, `${where}: classes`);
    got.classes.forEach((value, column) => {
      stats.classes = Math.max(stats.classes, Math.abs(value - want.classes[column]));
      assert.ok(Math.abs(value - want.classes[column]) <= CLASS_TOLERANCE, `${where}: class ${column}: ${value} vs ${want.classes[column]}`);
    });
    assert.equal(got.reward === null, want.reward === null, `${where}: reward presence`);
    if (got.reward !== null && want.reward !== null) {
      stats.reward = Math.max(stats.reward, Math.abs(got.reward - want.reward));
      assert.ok(Math.abs(got.reward - want.reward) <= REWARD_TOLERANCE, `${where}: reward ${got.reward} vs ${want.reward}`);
    }
  });
}

for (const reference of reviews()) {
  if (only && !reference.name.includes(only)) continue;
  test(`review agrees with the reference ${reference.name}`, () => {
    const record = readGame(reference.game);
    const { seat, bot, mode } = reference;
    const east = record.length === 'east';
    const model = modelFor(bot);
    const began = performance.now();
    const hands = handSpans(record.events).map(([start, stop]) => reviewHand(lib, model, record.events, { seat, east, bot, start, stop }));
    const seconds = (performance.now() - began) / 1000;
    assert.equal(reviewRefusal(hands), null, 'every decision is judged');
    const payload = reviewPayload({ names: record.names, east, events: record.events, results: record.results }, seat, mode, hands,
      { botName: `Miai ${bot}`, scoring: lib.scoring(4, bot), miaiSeats: [0, 1, 2, 3] });
    const expected = reference.payload;
    for (const key of ['format', 'bot_name', 'place_points', 'points_per_pt', 'names', 'seat', 'miai_seats', 'mode', 'east', 'events', 'results']) {
      assert.equal(canonical(payload[key]), canonical(expected[key]), key);
    }
    const stats = { p: 0, classes: 0, reward: 0, tiles: 0, reordered: 0, judged: 0 };
    assert.equal(payload.decisions.length, expected.decisions.length, 'decision count');
    payload.decisions.forEach((decision, index) => {
      const want = expected.decisions[index];
      const where = `decision ${index} at ${want.at}`;
      assert.equal(decision.at, want.at, `${where}: at`);
      compareOptions(decision.options, want.options, where, stats);
      compareOptions(decision.speculative_discards, want.speculative_discards, `${where} (speculative)`, stats);
      // The played option is the same move, wherever near-ties put it in the order.
      assert.equal(decision.played === null, want.played === null, `${where}: played`);
      if (decision.played !== null) {
        assert.equal(canonical(decision.options[decision.played].event), canonical(want.options[want.played].event), `${where}: played move`);
      }
      if (decision.matched !== want.matched || decision.bad !== want.bad) stats.judged += 1;
    });
    assert.equal(payload.tiles.length, expected.tiles.length, 'held-tile frames');
    payload.tiles.forEach((frame, index) => {
      const want = expected.tiles[index];
      assert.equal(frame.at, want.at, `tiles ${index}: at`);
      assert.equal(canonical(frame.tiles.map(tile => tile.pai)), canonical(want.tiles.map((tile: { pai: string }) => tile.pai)), `tiles ${index}: held`);
      frame.tiles.forEach((tile, t) => tile.seats.forEach((values, s) => values.forEach((value, c) => {
        stats.tiles = Math.max(stats.tiles, Math.abs(value - want.tiles[t].seats[s][c]));
      })));
    });
    assert.ok(stats.tiles <= CLASS_TOLERANCE, `held-tile danger differs by ${stats.tiles}`);
    // A judgment may flip only where two options are within the builds' float difference of each other.
    assert.ok(stats.judged <= 1, `${stats.judged} judgments differ`);
    for (const key of ['decisions', 'matched', 'bad'] as const) {
      assert.ok(Math.abs(payload.summary[key] - expected.summary[key]) <= stats.judged, `summary ${key}: ${payload.summary[key]} vs ${expected.summary[key]}`);
    }
    const shown = shownReview(payload);
    assert.ok(Math.abs(shown.summary.agreement! - reference.shown.summary.agreement) < 0.05, 'agreement');
    assert.equal(shown.decisions[0].options[0].classes.length, reference.shown.decisions[0].options[0].classes.length, 'shown classes');
    const frames = hands.reduce((sum, hand) => sum + hand.frames, 0);
    console.log(`  ${reference.name}: ${frames} frames in ${seconds.toFixed(1)} s (${(1000 * seconds / frames).toFixed(0)} ms/frame); max diff p ${stats.p.toExponential(1)}, classes ${stats.classes}, reward ${stats.reward}, tiles ${stats.tiles}; reordered ${stats.reordered}, judgments differing ${stats.judged}`);
  });
}
