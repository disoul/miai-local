// What the app keeps in the browser: open tables and their journals, the library of finished games, and reviews.
// IndexedDB holds it in the browser; the tests keep it in memory.

import type { Ev } from './tiles.ts';
import type { GameLength } from './rules.ts';
import type { StoredReview } from './review.ts';
import type { JournalRecord, LiveView, TableHeader } from './tableSession.ts';
import type { TenhouLog } from './tenhou6.ts';

export interface RoomRecord {
  code: string;
  header: TableHeader;
  /** `active` while it plays, `over` once its game has ended (the table stays for its end, log and review). */
  state: 'active' | 'over';
  created: number;
  updated: number;
  /** The finish bonuses its page shows. */
  scoring: { placePoints: number[]; pointsPerPt: number } | null;
  /** A finished table: the view it ended on, the game it was kept as, and what a review of it is asked with. */
  view?: LiveView;
  gameId?: string;
  review?: { seat: number; mode: string };
}

/** A game of the library, without its record. */
export interface GameEntry {
  id: string;
  /** When it was kept, in milliseconds since the epoch (as the viewer's library page reads it). */
  savedAt: number;
  /** By seat of the log (the first dealer first). */
  names: string[];
  /** The scores the game ends on, by seat. */
  scores: number[] | null;
  length: GameLength;
  /** Whether its seats play it as an East-only game: a single hand taken from a game keeps that game's length. */
  east?: boolean;
  /** How the game came here: played at a table of this app, imported from a file, or a hand Miai played out from a
   *  review's frame (kept for its review, never listed in the library). */
  source: 'table' | 'import' | 'simulation';
  /** Taken out of the library by its player while a saved position is of it: kept for that position, listed nowhere. */
  hidden?: boolean;
  /** A table's game: the player's seat and place, Miai's seats and mode. */
  table?: { seat: number; place: number; miaiSeats: number[]; mode: string; bot: string };
}

/** What a game was dealt and played with, hand by hand, in the log's seats: enough to play any of its hands again
 *  on the rules core, up to any point. */
export interface GameReplay {
  hands: { wall: number[]; steps: Record<number, number>[] }[];
}

export interface GameRecord extends GameEntry {
  /** The game's tenhou.net/6 log. */
  log: TenhouLog;
  /** Its complete MJAI events, in the log's seats. */
  events: Ev[];
  replay?: GameReplay;
}

/** Whether a game's seats play East only. */
export function gameEast(game: Pick<GameEntry, 'east' | 'length'>): boolean {
  return game.east ?? game.length === 'east';
}

export interface ReviewRecord {
  id: string;
  gameId: string;
  seat: number;
  mode: string;
  bot: string;
  /** The model release that made (or makes) it. */
  release: string;
  status: 'running' | 'done' | 'failed';
  created: number;
  finished?: number;
  seconds?: number;
  /** A failed review's refusal code. */
  error?: string;
  payload?: StoredReview;
  /** A simulation's review: the review and frame Miai played on from. Its game is kept once it is played. */
  simulation?: { review: string; at: number; belief: string };
}

export interface Usage {
  library: number;
  reviews: number;
  tables: number;
}

export interface Store {
  getRoom(code: string): Promise<RoomRecord | null>;
  putRoom(room: RoomRecord): Promise<void>;
  deleteRoom(code: string): Promise<void>;
  listRooms(): Promise<RoomRecord[]>;
  appendJournal(code: string, record: JournalRecord): Promise<void>;
  journal(code: string): Promise<JournalRecord[]>;

  getGame(id: string): Promise<GameRecord | null>;
  /** Keep a game; false when the library already has it (the same game is one entry, written once). */
  addGame(game: GameRecord): Promise<boolean>;
  deleteGame(id: string): Promise<void>;
  /** Keep a game out of the library's list, or put it back. */
  setGameHidden(id: string, hidden: boolean): Promise<void>;
  /** The library's games, newest first. */
  listGames(): Promise<GameEntry[]>;

  getReview(id: string): Promise<ReviewRecord | null>;
  putReview(review: ReviewRecord): Promise<void>;
  listReviews(): Promise<Omit<ReviewRecord, 'payload'>[]>;
  deleteReview(id: string): Promise<void>;
  clearReviews(): Promise<void>;

  getValue<T>(key: string): Promise<T | null>;
  setValue(key: string, value: unknown): Promise<void>;
  usage(): Promise<Usage>;
}

function entryOf(game: GameRecord): GameEntry {
  const { log: _log, events: _events, replay: _replay, ...entry } = game;
  return entry;
}

const sizeOf = (value: unknown): number => JSON.stringify(value).length;

/** Everything in memory: for tests, and for a browser that refuses the page any storage. */
export class MemoryStore implements Store {
  private readonly rooms = new Map<string, RoomRecord>();
  private readonly journals = new Map<string, JournalRecord[]>();
  private readonly games = new Map<string, GameRecord>();
  private readonly reviews = new Map<string, ReviewRecord>();
  private readonly values = new Map<string, unknown>();

  async getRoom(code: string) { return this.rooms.get(code) ?? null; }
  async putRoom(room: RoomRecord) { this.rooms.set(room.code, structuredClone(room)); }
  async deleteRoom(code: string) { this.rooms.delete(code); this.journals.delete(code); }
  async listRooms() { return [...this.rooms.values()]; }
  async appendJournal(code: string, record: JournalRecord) {
    if (!this.journals.has(code)) this.journals.set(code, []);
    this.journals.get(code)!.push(structuredClone(record));
  }
  async journal(code: string) { return [...(this.journals.get(code) ?? [])]; }

  async getGame(id: string) { return this.games.get(id) ?? null; }
  async addGame(game: GameRecord) {
    if (this.games.has(game.id)) return false;
    this.games.set(game.id, structuredClone(game));
    return true;
  }
  async deleteGame(id: string) { this.games.delete(id); }
  async setGameHidden(id: string, hidden: boolean) {
    const game = this.games.get(id);
    if (game !== undefined) this.games.set(id, { ...game, hidden });
  }
  async listGames() { return [...this.games.values()].map(entryOf).sort((a, b) => b.savedAt - a.savedAt); }

  async getReview(id: string) { return this.reviews.get(id) ?? null; }
  async putReview(review: ReviewRecord) { this.reviews.set(review.id, review); }
  async listReviews() { return [...this.reviews.values()].map(({ payload: _payload, ...rest }) => rest); }
  async deleteReview(id: string) { this.reviews.delete(id); }
  async clearReviews() {
    this.reviews.clear();
    for (const key of [...this.values.keys()]) if (key.startsWith('review.hand.')) this.values.delete(key);
  }

  async getValue<T>(key: string) { return (this.values.get(key) as T | undefined) ?? null; }
  async setValue(key: string, value: unknown) { this.values.set(key, value); }
  async usage() {
    return {
      library: [...this.games.values()].reduce((sum, game) => sum + sizeOf(game), 0),
      reviews: [...this.reviews.values()].reduce((sum, review) => sum + sizeOf(review), 0),
      tables: [...this.journals.values()].reduce((sum, journal) => sum + sizeOf(journal), 0),
    };
  }
}

// ----- IndexedDB -----

const DATABASE = 'miai-localweb';
const VERSION = 1;

function request<T>(source: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    source.onsuccess = () => resolve(source.result);
    source.onerror = () => reject(source.error ?? new Error('The browser refused a storage request.'));
  });
}

function done(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('The browser refused a storage transaction.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('A storage transaction was aborted.'));
  });
}

export class BrowserStore implements Store {
  private readonly database: Promise<IDBDatabase>;

  constructor(name = DATABASE) {
    this.database = new Promise((resolve, reject) => {
      const opening = indexedDB.open(name, VERSION);
      opening.onupgradeneeded = () => {
        const db = opening.result;
        db.createObjectStore('rooms', { keyPath: 'code' });
        db.createObjectStore('journal', { autoIncrement: true }).createIndex('code', 'code');
        // A game's entry (what the library lists) apart from its record (what a review reads).
        db.createObjectStore('games', { keyPath: 'id' }).createIndex('savedAt', 'savedAt');
        db.createObjectStore('gameData', { keyPath: 'id' });
        db.createObjectStore('reviews', { keyPath: 'id' });
        db.createObjectStore('reviewData', { keyPath: 'id' });
        db.createObjectStore('values');
      };
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error ?? new Error('The browser gives this page no storage.'));
      opening.onblocked = () => reject(new Error('Another tab holds an older version of the storage open.'));
    });
  }

  private async run<T>(stores: string[], mode: IDBTransactionMode, work: (transaction: IDBTransaction) => Promise<T> | T): Promise<T> {
    const transaction = (await this.database).transaction(stores, mode);
    const finished = done(transaction);
    const result = await work(transaction);
    await finished;
    return result;
  }

  async getRoom(code: string) {
    return this.run(['rooms'], 'readonly', async tx => (await request(tx.objectStore('rooms').get(code)) as RoomRecord | undefined) ?? null);
  }

  async putRoom(room: RoomRecord) {
    await this.run(['rooms'], 'readwrite', tx => { tx.objectStore('rooms').put(room); });
  }

  async deleteRoom(code: string) {
    await this.run(['rooms', 'journal'], 'readwrite', async tx => {
      tx.objectStore('rooms').delete(code);
      const keys = await request(tx.objectStore('journal').index('code').getAllKeys(code));
      for (const key of keys) tx.objectStore('journal').delete(key);
    });
  }

  async listRooms() {
    return this.run(['rooms'], 'readonly', tx => request(tx.objectStore('rooms').getAll()) as Promise<RoomRecord[]>);
  }

  async appendJournal(code: string, record: JournalRecord) {
    await this.run(['journal'], 'readwrite', tx => { tx.objectStore('journal').add({ code, record }); });
  }

  async journal(code: string) {
    // An index returns its entries in primary-key order: the order they were appended in.
    const rows = await this.run(['journal'], 'readonly', tx => request(tx.objectStore('journal').index('code').getAll(code)) as Promise<{ record: JournalRecord }[]>);
    return rows.map(row => row.record);
  }

  async getGame(id: string) {
    return this.run(['games', 'gameData'], 'readonly', async tx => {
      const entry = await request(tx.objectStore('games').get(id)) as GameEntry | undefined;
      const data = await request(tx.objectStore('gameData').get(id)) as { log: TenhouLog; events: Ev[]; replay?: GameReplay } | undefined;
      if (entry === undefined || data === undefined) return null;
      return { ...entry, log: data.log, events: data.events, ...(data.replay === undefined ? {} : { replay: data.replay }) };
    });
  }

  async addGame(game: GameRecord) {
    return this.run(['games', 'gameData'], 'readwrite', async tx => {
      if (await request(tx.objectStore('games').getKey(game.id)) !== undefined) return false;
      tx.objectStore('games').put(entryOf(game));
      tx.objectStore('gameData').put({ id: game.id, log: game.log, events: game.events, ...(game.replay === undefined ? {} : { replay: game.replay }) });
      return true;
    });
  }

  async deleteGame(id: string) {
    await this.run(['games', 'gameData'], 'readwrite', tx => {
      tx.objectStore('games').delete(id);
      tx.objectStore('gameData').delete(id);
    });
  }

  async setGameHidden(id: string, hidden: boolean) {
    await this.run(['games'], 'readwrite', async tx => {
      const entry = await request(tx.objectStore('games').get(id)) as GameEntry | undefined;
      if (entry !== undefined) tx.objectStore('games').put({ ...entry, hidden });
    });
  }

  async listGames() {
    const games = await this.run(['games'], 'readonly', tx => request(tx.objectStore('games').getAll()) as Promise<GameEntry[]>);
    return games.sort((a, b) => b.savedAt - a.savedAt);
  }

  async getReview(id: string) {
    return this.run(['reviews', 'reviewData'], 'readonly', async tx => {
      const review = await request(tx.objectStore('reviews').get(id)) as ReviewRecord | undefined;
      if (review === undefined) return null;
      const data = await request(tx.objectStore('reviewData').get(id)) as { payload: StoredReview } | undefined;
      return data === undefined ? review : { ...review, payload: data.payload };
    });
  }

  async putReview(review: ReviewRecord) {
    const { payload, ...rest } = review;
    await this.run(['reviews', 'reviewData'], 'readwrite', tx => {
      tx.objectStore('reviews').put(rest);
      if (payload !== undefined) tx.objectStore('reviewData').put({ id: review.id, payload });
    });
  }

  async listReviews() {
    return this.run(['reviews'], 'readonly', tx => request(tx.objectStore('reviews').getAll()) as Promise<Omit<ReviewRecord, 'payload'>[]>);
  }

  async deleteReview(id: string) {
    await this.run(['reviews', 'reviewData'], 'readwrite', tx => {
      tx.objectStore('reviews').delete(id);
      tx.objectStore('reviewData').delete(id);
    });
  }

  async clearReviews() {
    await this.run(['reviews', 'reviewData', 'values'], 'readwrite', tx => {
      tx.objectStore('reviews').clear();
      tx.objectStore('reviewData').clear();
      // The hands an unfinished review kept on its way.
      tx.objectStore('values').delete(IDBKeyRange.bound('review.hand.', 'review.hand.\uffff'));
    });
  }

  async getValue<T>(key: string) {
    return this.run(['values'], 'readonly', async tx => (await request(tx.objectStore('values').get(key)) as T | undefined) ?? null);
  }

  async setValue(key: string, value: unknown) {
    await this.run(['values'], 'readwrite', tx => { tx.objectStore('values').put(value, key); });
  }

  async usage() {
    const measure = (store: string) => this.run([store], 'readonly', async tx => {
      let total = 0;
      for (const value of await request(tx.objectStore(store).getAll())) total += sizeOf(value);
      return total;
    });
    const [library, reviews, tables] = await Promise.all([measure('gameData'), measure('reviewData'), measure('journal')]);
    return { library, reviews, tables };
  }
}
