// Loads the Mikiri WebAssembly engine and the model packages in Node, as the browser's engine worker does.
import { readFileSync } from 'node:fs';
import factory from '../../engine/dist/mikiri.mjs';
import { Mikiri } from '../../web/src/engine/mikiri.ts';

export const lib = new Mikiri(await factory());

const loaded = new Map();
/** The model a bot plays and reviews with: H has its own weights. */
export function modelFor(bot) {
  const key = bot === 'H' ? 'riichi-4p-H-2613' : 'riichi-4p-2613';
  if (!loaded.has(key)) loaded.set(key, lib.loadModel(readFileSync(new URL(`../../models/${key}.safetensors`, import.meta.url))));
  return loaded.get(key);
}
