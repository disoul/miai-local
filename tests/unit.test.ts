// Small pieces of the host, each against a known answer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { games } from './lib/fixtures.mjs';
import { canonicalJson, digest20, gameId, hex, randomCode, sha256 } from '../web/src/host/digest.ts';
import { physicalWall, tileKind, wallIndices, SeatRotation } from '../web/src/host/adapter.ts';
import { dora, inventory, sortedWall } from '../web/src/host/rules.ts';
import { answerAt, privateEvent, roundHalfEven } from '../web/src/host/review.ts';
import { MemoryStore } from '../web/src/host/storage.ts';
import { botAction, shuffledWall } from '../web/src/host/tableSession.ts';
import { finalScores } from '../web/src/host/tenhou6.ts';
import { Action, callAction, rulesAction, sameEvent, sameJson, tileId } from '../web/src/host/tiles.ts';

test('sha256 and the ids made from it', () => {
  const text = (value: string) => hex(sha256(new TextEncoder().encode(value)));
  assert.equal(text(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(text('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(text('a'.repeat(1000)), '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3');
  assert.equal(canonicalJson({ b: [1, { d: null, c: '東' }], a: 'x"y' }), '{"a":"x\\"y","b":[1,{"c":"東","d":null}]}');
  assert.equal(digest20({ a: 1 }).length, 20);
  assert.match(randomCode(), /^[A-Z0-9]{6}$/);
});

test('a game has the id the viewer gives its log, whatever its title', () => {
  const expected = JSON.parse(readFileSync(new URL('./fixtures/game_ids.json', import.meta.url), 'utf8'));
  for (const game of games().filter(each => each.name in expected)) {
    assert.equal(gameId(game.tenhou6), expected[game.name].game_id, game.name);
    assert.equal(gameId({ title: ['a', 'b'], ...game.tenhou6 }), expected[game.name].titled, game.name);
  }
});

test('tiles, calls and rules actions', () => {
  assert.equal(tileId('1m'), 0);
  assert.equal(tileId('C'), 33);
  assert.equal(tileId('5sr'), 36);
  assert.throws(() => tileId('?'));
  assert.equal(tileKind(16), 34);
  assert.equal(tileKind(17), 4);
  assert.equal(tileKind(135), 33);
  assert.equal(callAction('chi', tileId('4m'), [tileId('5mr'), tileId('6m')]), Action.CHI_L_RED);
  assert.equal(callAction('chi', tileId('5mr'), [tileId('4m'), tileId('6m')]), Action.CHI_M);
  assert.equal(callAction('chi', tileId('6m'), [tileId('4m'), tileId('5m')]), Action.CHI_R);
  assert.equal(callAction('pon', tileId('5p'), [tileId('5pr'), tileId('5p')]), Action.PON_RED);
  assert.equal(callAction('daiminkan', tileId('E'), [tileId('E'), tileId('E'), tileId('E')]), Action.OPEN_KAN);
  assert.throws(() => callAction('chi', tileId('9m'), [tileId('1p'), tileId('2p')]));
  assert.equal(rulesAction({ type: 'dahai', actor: 0, pai: '5mr', tsumogiri: false }), 34);
  assert.equal(rulesAction({ type: 'dahai', actor: 0, pai: '5mr', tsumogiri: true }), Action.TSUMOGIRI);
  assert.equal(rulesAction({ type: 'hora', actor: 1, target: 1 }), Action.TSUMO);
  assert.equal(rulesAction({ type: 'hora', actor: 1, target: 2 }), Action.RON);
  assert.equal(rulesAction({ type: 'ankan', actor: 1, consumed: ['5p', '5p', '5p', '5pr'] }), 37 + 13);
  assert.equal(rulesAction({ type: 'none' }), Action.PASS);
  assert.ok(sameEvent({ type: 'pon', actor: 1, target: 0, pai: 'E', consumed: ['E', 'E'] }, { type: 'pon', actor: 1, target: 0, pai: 'E', consumed: ['E', 'E'], extra: 1 }));
  assert.ok(!sameEvent({ type: 'dahai', actor: 1, pai: 'E', tsumogiri: true }, { type: 'dahai', actor: 1, pai: 'E', tsumogiri: false }));
  assert.ok(sameJson({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 }));
  assert.ok(!sameJson({ a: 1 }, { a: 1, b: 2 }));
});

test('walls: the inventory, the dora cycle and the physical layout', () => {
  assert.equal(inventory().reduce((sum, count) => sum + count, 0), 136);
  assert.deepEqual([inventory()[4], inventory()[34], inventory()[13], inventory()[35]], [3, 1, 3, 1]);
  assert.deepEqual([dora(0), dora(8), dora(17), dora(26), dora(27), dora(30), dora(31), dora(33)], [1, 0, 9, 18, 28, 27, 32, 31]);
  let state = 7;
  const random = () => { state = (state * 16807) % 2147483647; return state / 2147483647; };
  for (const dealer of [0, 1, 2, 3]) {
    const wall = shuffledWall(random);
    assert.deepEqual([...wall].sort((a, b) => a - b), sortedWall());
    const indices = wallIndices(dealer);
    assert.deepEqual([...indices].sort((a, b) => a - b), Array.from({ length: 136 }, (_, index) => index));
    const physical = physicalWall(wall, dealer);
    assert.deepEqual([...physical].sort((a, b) => a - b), Array.from({ length: 136 }, (_, index) => index));
    // Each physical tile is a copy of the kind the wall names at its source index.
    const internal = [...physical].reverse();
    internal.forEach((identity, position) => assert.equal(tileKind(identity), wall[indices[position]]));
  }
  assert.throws(() => physicalWall(sortedWall().slice(1), 0));
});

test('seats rotate there and back', () => {
  const rotation = new SeatRotation(3);
  const event = { type: 'hora', actor: 0, target: 2, pao: null, deltas: [1, 2, 3, 4], scores: [10, 20, 30, 40] };
  const native = rotation.nativeEvent(event);
  assert.deepEqual([native.actor, native.target, native.pao], [1, 3, null]);
  assert.deepEqual(native.deltas, [4, 1, 2, 3]);
  assert.deepEqual(rotation.publicEvent(native), event);
});

test('a seat sees only its own hand and draws', () => {
  const start = { type: 'start_kyoku', tehais: [['1m', '2m'], ['3m', '4m'], ['5m', '6m'], ['7m', '8m']] };
  assert.deepEqual(privateEvent(start, 2).tehais, [['?', '?'], ['?', '?'], ['5m', '6m'], ['?', '?']]);
  assert.equal(privateEvent({ type: 'tsumo', actor: 1, pai: 'E' }, 2).pai, '?');
  assert.equal(privateEvent({ type: 'tsumo', actor: 2, pai: 'E' }, 2).pai, 'E');
  assert.equal(privateEvent({ type: 'start_game', names: [] }, 2).id, 2);
});

test('what answers a decision, and how figures round', () => {
  const events = [{ type: 'dahai', actor: 0 }, { type: 'dora' }, { type: 'hora', actor: 1 }, { type: 'hora', actor: 2 }, { type: 'end_kyoku' }];
  assert.equal(answerAt(events, 0, 2), 3);
  assert.equal(answerAt(events, 0, 3), 2);
  assert.equal(answerAt(events, 4, 0), null);
  assert.deepEqual([0.5, 1.5, 2.5, -0.5, 2.4, 2.6].map(roundHalfEven), [0, 2, 2, 0, 2, 3]);
  assert.deepEqual(finalScores([30000, 30000, 20000, 20000], 2), [32000, 30000, 20000, 20000]);
  const top = (type: string, pai: string) => ({ action_id: 1, prob: 1, logit: 0, label: '', mjai: { type, actor: 0, pai, tsumogiri: false } });
  assert.equal(botAction({ acted: true, frames_consumed: 1, chosen_action: 0, reply: { type: 'reach', actor: 0 }, top_k: [top('reach_dahai', '3m')] }, false), Action.RIICHI);
  assert.equal(botAction({ acted: true, frames_consumed: 1, chosen_action: 0, reply: { type: 'reach', actor: 0 }, top_k: [top('reach_dahai', '3m')] }, true), 2);
  assert.throws(() => botAction({ acted: false, frames_consumed: 0, chosen_action: -1, reply: null, top_k: [] }, false));
});

test('the store keeps a game once and a journal in order', async () => {
  const store = new MemoryStore();
  const game = { id: 'g1', savedAt: 5, names: ['a', 'b', 'c', 'd'], scores: [1, 2, 3, 4], length: 'east' as const, source: 'table' as const,
    log: { name: [], rule: { disp: '', aka: 1 }, log: [] }, events: [] };
  assert.equal(await store.addGame(game), true);
  assert.equal(await store.addGame({ ...game, savedAt: 9 }), false);
  await store.addGame({ ...game, id: 'g2', savedAt: 7 });
  assert.deepEqual((await store.listGames()).map(each => each.id), ['g2', 'g1']);
  assert.ok(!('events' in (await store.listGames())[0]));
  await store.appendJournal('ROOM01', { kind: 'step', actions: { 0: 71 } });
  await store.appendJournal('ROOM01', { kind: 'next' });
  assert.deepEqual((await store.journal('ROOM01')).map(record => record.kind), ['step', 'next']);
  await store.deleteRoom('ROOM01');
  assert.deepEqual(await store.journal('ROOM01'), []);
});
