import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const directory = new URL('../fixtures/', import.meta.url);

/** The reference games the original Python stack played (tests/ref/gen_games.py). */
export function games() {
  return readdirSync(directory).filter(name => /^(game|chaos)\d+\.json\.gz$/.test(name)).sort()
    .map(name => ({ name, ...JSON.parse(gunzipSync(readFileSync(new URL(name, directory))).toString('utf8')) }));
}

/** Canonical JSON: object keys sorted, so two structurally equal values print the same. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** The reference reviews of those games (tests/ref/gen_reviews.py). */
export function reviews() {
  return readdirSync(directory).filter(name => /^review\d+_\d\w\.json\.gz$/.test(name)).sort()
    .map(name => ({ name, ...JSON.parse(gunzipSync(readFileSync(new URL(name, directory))).toString('utf8')) }));
}

export function game(name) {
  return JSON.parse(gunzipSync(readFileSync(new URL(name, directory))).toString('utf8'));
}
