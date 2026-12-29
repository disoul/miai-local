// Loads the rules WebAssembly module in Node, as the browser host does through its bundler.
import { readFileSync } from 'node:fs';
import init, { Table } from '../../rules/dist/miai_rules.js';

await init({ module_or_path: readFileSync(new URL('../../rules/dist/miai_rules_bg.wasm', import.meta.url)) });

/** @type {import('../../web/src/host/adapter.ts').RulesModule} */
export const rules = {
  newTable: (gameMode, seed) => new Table(gameMode, seed),
  actionMjai: action => Table.action_mjai(action),
};
