// The browser table against the original Python table: the same walls and actions must offer the same options and
// emit the same events, hand results and tenhou.net/6 log.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rules } from './lib/rules.mjs';
import { canonical, games } from './lib/fixtures.mjs';
import { LiveTable, playTable } from '../web/src/host/liveTable.ts';
import { handResults, tenhou6Log } from '../web/src/host/tenhou6.ts';
import type { Ev } from '../web/src/host/tiles.ts';

const same = (actual: unknown, expected: unknown, what: string) => assert.equal(canonical(actual), canonical(expected), what);

for (const game of games()) {
  test(`table replays ${game.name} (${game.length}, ${game.steps.length} steps)`, () => {
    const table = LiveTable.dealt(rules, game.walls[0], { firstDealer: game.first_dealer, length: game.length });
    const events: Ev[] = table.opening(game.names);
    same(events, game.opening, 'opening');
    for (const [index, step] of game.steps.entries()) {
      const at = `step ${index}`;
      const deciding = table.deciding();
      same(deciding, step.deciding, `${at}: deciding`);
      for (const seat of deciding) {
        same(table.options(seat), step.options[seat], `${at}: options of seat ${seat}`);
        same(table.actionIds(seat), step.ids[seat], `${at}: action ids of seat ${seat}`);
        same(table.riichiDiscards(seat), step.riichi_discards[seat], `${at}: riichi discards of seat ${seat}`);
        assert.equal(table.declaring(seat), step.declaring[seat], `${at}: declaring of seat ${seat}`);
      }
      const played = playTable(table, Object.fromEntries(Object.entries(step.actions).map(([seat, action]) => [Number(seat), action as number])));
      same(played.events, step.events, `${at}: events`);
      assert.equal(played.over, step.over, `${at}: over`);
      events.push(...played.events);
      assert.equal(table.dealing, step.deal !== null, `${at}: dealing`);
      if (step.deal !== null) {
        const dealt = table.deal(step.deal.wall);
        same(dealt, step.deal.events, `${at}: deal`);
        events.push(...dealt);
      }
    }
    assert.ok(table.over);
    same(events, game.events, 'events');
    same(handResults(events), game.results, 'hand results');
    same(tenhou6Log(events, game.names, game.length === 'east'), game.tenhou6, 'tenhou.net/6 log');
    table.free();
  });
}
