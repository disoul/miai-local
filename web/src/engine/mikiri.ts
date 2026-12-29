// The Mikiri inference engine's C ABI (WebAssembly build, engine/build.sh), as typed objects.
//
// One loaded module serves any number of models, play sessions, projectors and temporal rings. Everything here is
// synchronous and has no DOM dependency: the browser runs it inside a Web Worker, the tests run it in Node.

import type { Ev } from '../host/tiles.ts';

/** The Emscripten module's exports this wrapper calls. */
export interface MikiriWasm {
  _malloc(bytes: number): number;
  _free(ptr: number): void;
  _mikiri_last_error(): number;
  _mikiri_model_load_bytes(ptr: number, len: number): number;
  _mikiri_model_destroy(model: number): void;
  _mikiri_model_info(model: number, out: number): number;
  _mikiri_model_ring_info(model: number, out: number): number;
  _mikiri_ring_create(model: number): number;
  _mikiri_ring_reset(ring: number): void;
  _mikiri_ring_destroy(ring: number): void;
  _mikiri_workspace_create(): number;
  _mikiri_workspace_destroy(ws: number): void;
  _mikiri_advance_v2(model: number, ring: number, ws: number, cells: number, masks: number, frames: number, withOutcome: number,
    logits: number, probs: number, outcomeActions: number, outcomeTiles: number, valueProbs: number, temperature: number): number;
  _mikiri_probe_v2(model: number, ring: number, ws: number, cells: number, masks: number, frames: number, withOutcome: number,
    logits: number, probs: number, outcomeActions: number, outcomeTiles: number, valueProbs: number, temperature: number): number;
  _mikiri_load_bots(): number;
  _mikiri_bot_id(players: number, index: number): number;
  _mikiri_bot_scoring_v2(players: number, bot: number, places: number, pointsPerPt: number, ptPerUnit: number): number;
  _mikiri_projector_create_v2(players: number, seat: number, eastOnly: number, bot: number, shape: number): number;
  _mikiri_projector_destroy(projector: number): void;
  _mikiri_projector_step(projector: number, event: number, probe: number, cells: number, mask: number): number;
  _mikiri_session_create_v2(model: number, seat: number, eastOnly: number, bot: number, topK: number): number;
  _mikiri_session_destroy(session: number): void;
  _mikiri_session_reset_hand(session: number): void;
  _mikiri_session_feed_json(session: number, json: number, withOutcome: number): number;
  _mikiri_session_probe_json(session: number, json: number, withOutcome: number): number;
  UTF8ToString(ptr: number): string;
  stringToUTF8(text: string, ptr: number, maxBytes: number): void;
  lengthBytesUTF8(text: string): number;
  HEAPU8: Uint8Array;
  HEAP16: Int16Array;
  HEAP32: Int32Array;
  HEAPF32: Float32Array;
  HEAPF64: Float64Array;
}

export interface ModelInfo {
  layers: number;
  width: number;
  keys: number;
  tileKeys: number;
  slots: number;
  cellVocab: number;
  tileFamilies: number;
  globalActions: number;
  actions: number;
  window: number;
  players: number;
  physicalTiles: number;
  hasOutcome: boolean;
  endingClasses: number;
  opponents: number;
  tileDangerClasses: number;
  valueBins: number;
  valueMin: number;
  valueMax: number;
  temperatureUnit: number;
  sha256: string;
}

/** Finish bonuses in raw points and the conversion of an option value to pt. */
export interface BotScoring {
  placePoints: number[];
  pointsPerPt: number;
  ptPerUnit: number;
}

/** One observation of a private stream: the model's input, the tiles held and the legal actions. */
export interface ProjectedFrame {
  cells: Int16Array;
  mask: Uint8Array;
  /** The held tiles' 37-kind ids, in the engine's order. */
  held: number[];
  /** Policy vocabulary id and MJAI event of each legal action. */
  actions: [number, Ev][];
}

export interface ModelOutput {
  frames: number;
  /** [frames, actions] */
  logits: Float32Array;
  /** [frames, actions, endingClasses]; null without the outcome decoder. */
  classes: Float32Array | null;
  /** [frames, physicalTiles, opponents, tileDangerClasses] */
  tiles: Float32Array | null;
  /** [frames, valueBins] */
  valueProbs: Float32Array | null;
  /** [frames] */
  temperature: Float32Array | null;
}

/** What a play session answers after a feed: the engine's own reply and its ranked candidates. */
export interface StepResult {
  acted: boolean;
  frames_consumed: number;
  chosen_action: number;
  reply: Ev | null;
  top_k: { action_id: number; prob: number; logit: number; label: string; mjai: Ev | null; outcome?: number[] }[];
  [key: string]: unknown;
}

export class Mikiri {
  readonly wasm: MikiriWasm;
  private workspace = 0;

  constructor(wasm: MikiriWasm) {
    this.wasm = wasm;
    if (wasm._mikiri_load_bots() !== 0) throw new Error(this.lastError());
  }

  lastError(): string {
    const ptr = this.wasm._mikiri_last_error();
    return (ptr ? this.wasm.UTF8ToString(ptr) : '') || 'mikiri: native call failed';
  }

  withString<T>(text: string, use: (ptr: number) => T): T {
    const { wasm } = this;
    const size = wasm.lengthBytesUTF8(text) + 1;
    const ptr = wasm._malloc(size);
    if (!ptr) throw new Error('mikiri: out of memory');
    try {
      wasm.stringToUTF8(text, ptr, size);
      return use(ptr);
    } finally {
      wasm._free(ptr);
    }
  }

  /** The scratch buffers every inference call of this module shares. */
  scratch(): number {
    if (!this.workspace) {
      this.workspace = this.wasm._mikiri_workspace_create();
      if (!this.workspace) throw new Error(this.lastError());
    }
    return this.workspace;
  }

  bots(players: number): string[] {
    const names: string[] = [];
    for (;;) {
      const ptr = this.wasm._mikiri_bot_id(players, names.length);
      if (!ptr) break;
      names.push(this.wasm.UTF8ToString(ptr));
    }
    return names;
  }

  scoring(players: number, bot: string): BotScoring | null {
    const { wasm } = this;
    const block = wasm._malloc(4 * 8 + 8 + 8);
    try {
      const status = this.withString(bot, name => wasm._mikiri_bot_scoring_v2(players, name, block, block + 32, block + 40));
      if (status < 0) throw new Error(this.lastError());
      if (status === 0) return null;
      return {
        placePoints: Array.from(wasm.HEAPF64.subarray(block >> 3, (block >> 3) + players)),
        pointsPerPt: wasm.HEAP32[(block + 32) >> 2],
        ptPerUnit: wasm.HEAPF64[(block + 40) >> 3],
      };
    } finally {
      wasm._free(block);
    }
  }

  loadModel(bytes: Uint8Array): MikiriModel {
    const { wasm } = this;
    const buffer = wasm._malloc(bytes.byteLength);
    if (!buffer) throw new Error('mikiri: out of memory loading the model');
    try {
      wasm.HEAPU8.set(bytes, buffer);
      const ptr = wasm._mikiri_model_load_bytes(buffer, bytes.byteLength);
      if (!ptr) throw new Error(this.lastError());
      return new MikiriModel(this, ptr);
    } finally {
      wasm._free(buffer);
    }
  }

  newProjector(options: { players?: number; seat: number; eastOnly: boolean; bot: string }): MikiriProjector {
    const { wasm } = this;
    const shape = wasm._malloc(12);
    try {
      const ptr = this.withString(options.bot, bot => wasm._mikiri_projector_create_v2(options.players ?? 4, options.seat, options.eastOnly ? 1 : 0, bot, shape));
      if (!ptr) throw new Error(this.lastError());
      const at = shape >> 2;
      return new MikiriProjector(this, ptr, [wasm.HEAP32[at], wasm.HEAP32[at + 1], wasm.HEAP32[at + 2]]);
    } finally {
      wasm._free(shape);
    }
  }
}

export class MikiriModel {
  readonly lib: Mikiri;
  readonly info: ModelInfo;
  private ptr: number;

  constructor(lib: Mikiri, ptr: number) {
    this.lib = lib;
    this.ptr = ptr;
    const { wasm } = lib;
    const block = wasm._malloc(160);
    try {
      if (wasm._mikiri_model_info(ptr, block) !== 0) throw new Error(lib.lastError());
      const ints = wasm.HEAP32.subarray(block >> 2, (block >> 2) + 17);
      const floats = wasm.HEAPF32.subarray((block >> 2) + 17, (block >> 2) + 20);
      const info = {
        layers: ints[0], width: ints[1], keys: ints[2], tileKeys: ints[3], slots: ints[4], cellVocab: ints[5],
        tileFamilies: ints[6], globalActions: ints[7], actions: ints[8], window: ints[9], players: ints[10],
        physicalTiles: ints[11], hasOutcome: ints[12] !== 0, endingClasses: ints[13], opponents: ints[14],
        tileDangerClasses: ints[15], valueBins: ints[16], valueMin: floats[0], valueMax: floats[1], temperatureUnit: floats[2],
      };
      if (wasm._mikiri_model_ring_info(ptr, block) !== 0) throw new Error(lib.lastError());
      const digest = wasm.HEAPU8.subarray(block + 12, block + 44);
      this.info = { ...info, sha256: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') };
    } finally {
      wasm._free(block);
    }
  }

  get handle(): number {
    if (!this.ptr) throw new Error('The model is closed.');
    return this.ptr;
  }

  newSession(options: { seat: number; eastOnly: boolean; bot: string; topK?: number }): MikiriSession {
    const { wasm } = this.lib;
    const ptr = this.lib.withString(options.bot, bot => wasm._mikiri_session_create_v2(this.handle, options.seat, options.eastOnly ? 1 : 0, bot, options.topK ?? 8));
    if (!ptr) throw new Error(this.lib.lastError());
    return new MikiriSession(this.lib, ptr);
  }

  newRing(): MikiriRing {
    const ptr = this.lib.wasm._mikiri_ring_create(this.handle);
    if (!ptr) throw new Error(this.lib.lastError());
    return new MikiriRing(this.lib, ptr);
  }

  /** Advance the ring by `frames` observations and return what the model reads at each. */
  advance(ring: MikiriRing, cells: Int16Array, masks: Uint8Array, frames: number, withOutcome: boolean): ModelOutput {
    return this.run(false, ring, cells, masks, frames, withOutcome);
  }

  /** Read `frames` observations after the ring's history without changing it. */
  probe(ring: MikiriRing, cells: Int16Array, masks: Uint8Array, frames: number, withOutcome: boolean): ModelOutput {
    return this.run(true, ring, cells, masks, frames, withOutcome);
  }

  private run(probe: boolean, ring: MikiriRing, cells: Int16Array, masks: Uint8Array, frames: number, withOutcome: boolean): ModelOutput {
    const { wasm } = this.lib;
    const { info } = this;
    const cellCount = info.keys * info.slots;
    if (cells.length !== frames * cellCount || masks.length !== frames * info.actions) throw new Error('Model inputs do not match the frame count.');
    if (withOutcome && !info.hasOutcome) throw new Error('This model package has no outcome decoder.');
    const sizes = {
      cells: cells.byteLength, masks: masks.byteLength, logits: 4 * frames * info.actions, probs: 4 * frames * info.actions,
      classes: withOutcome ? 4 * frames * info.actions * info.endingClasses : 0,
      tiles: withOutcome ? 4 * frames * info.physicalTiles * info.opponents * info.tileDangerClasses : 0,
      value: withOutcome ? 4 * frames * info.valueBins : 0, temperature: withOutcome ? 4 * frames : 0,
    };
    // One block, each part aligned for its element type.
    const offsets: Record<string, number> = {};
    let total = 0;
    for (const [name, size] of Object.entries(sizes)) {
      offsets[name] = total;
      total += (size + 7) & ~7;
    }
    const block = wasm._malloc(Math.max(total, 8));
    if (!block) throw new Error('mikiri: out of memory for model inputs');
    try {
      const at = (name: string) => block + offsets[name];
      wasm.HEAP16.set(cells, at('cells') >> 1);
      wasm.HEAPU8.set(masks, at('masks'));
      const call = probe ? wasm._mikiri_probe_v2 : wasm._mikiri_advance_v2;
      const status = call(this.handle, ring.handle, this.lib.scratch(), at('cells'), at('masks'), frames, withOutcome ? 1 : 0,
        at('logits'), at('probs'), withOutcome ? at('classes') : 0, withOutcome ? at('tiles') : 0,
        withOutcome ? at('value') : 0, withOutcome ? at('temperature') : 0);
      if (status !== 0) throw new Error(this.lib.lastError());
      // The heap may have grown during the call: read the views again.
      const floats = (name: string, size: number) => wasm.HEAPF32.slice(at(name) >> 2, (at(name) + size) >> 2);
      return {
        frames,
        logits: floats('logits', sizes.logits),
        classes: withOutcome ? floats('classes', sizes.classes) : null,
        tiles: withOutcome ? floats('tiles', sizes.tiles) : null,
        valueProbs: withOutcome ? floats('value', sizes.value) : null,
        temperature: withOutcome ? floats('temperature', sizes.temperature) : null,
      };
    } finally {
      wasm._free(block);
    }
  }

  close(): void {
    if (this.ptr) this.lib.wasm._mikiri_model_destroy(this.ptr);
    this.ptr = 0;
  }
}

export class MikiriRing {
  private readonly lib: Mikiri;
  private ptr: number;

  constructor(lib: Mikiri, ptr: number) {
    this.lib = lib;
    this.ptr = ptr;
  }

  get handle(): number {
    if (!this.ptr) throw new Error('The ring is closed.');
    return this.ptr;
  }

  reset(): void {
    this.lib.wasm._mikiri_ring_reset(this.handle);
  }

  close(): void {
    if (this.ptr) this.lib.wasm._mikiri_ring_destroy(this.ptr);
    this.ptr = 0;
  }
}

/** One viewer's private MJAI stream without an actor or history cache. */
export class MikiriProjector {
  readonly shape: [number, number, number];
  private readonly lib: Mikiri;
  private ptr: number;
  private readonly buffer: number;

  constructor(lib: Mikiri, ptr: number, shape: [number, number, number]) {
    this.lib = lib;
    this.ptr = ptr;
    this.shape = shape;
    this.buffer = lib.wasm._malloc(2 * shape[0] * shape[1] + shape[2]);
    if (!this.buffer) throw new Error('mikiri: out of memory for a projector');
  }

  apply(event: Ev): ProjectedFrame | null {
    return this.step(event, false);
  }

  probe(event: Ev): ProjectedFrame | null {
    return this.step(event, true);
  }

  private step(event: Ev, probe: boolean): ProjectedFrame | null {
    if (!this.ptr) throw new Error('The projector is closed.');
    const { wasm } = this.lib;
    const [keys, slots, actions] = this.shape;
    const cells = this.buffer;
    const mask = this.buffer + 2 * keys * slots;
    const response = this.lib.withString(JSON.stringify(event), json => wasm._mikiri_projector_step(this.ptr, json, probe ? 1 : 0, cells, mask));
    if (!response) throw new Error(this.lib.lastError());
    const decision = JSON.parse(wasm.UTF8ToString(response)) as { held: number[]; actions: [number, Ev][] } | null;
    if (decision === null) return null;
    return {
      cells: wasm.HEAP16.slice(cells >> 1, (cells >> 1) + keys * slots),
      mask: wasm.HEAPU8.slice(mask, mask + actions),
      held: decision.held,
      actions: decision.actions,
    };
  }

  close(): void {
    if (this.ptr) {
      this.lib.wasm._mikiri_projector_destroy(this.ptr);
      this.lib.wasm._free(this.buffer);
    }
    this.ptr = 0;
  }
}

/** A seat's live play session: it keeps the seat's table and temporal history, and answers each feed with its move. */
export class MikiriSession {
  private readonly lib: Mikiri;
  private ptr: number;

  constructor(lib: Mikiri, ptr: number) {
    this.lib = lib;
    this.ptr = ptr;
  }

  feed(events: Ev | readonly Ev[], withOutcome = false): StepResult {
    return this.call(false, events, withOutcome);
  }

  probe(events: Ev | readonly Ev[], withOutcome = false): StepResult {
    return this.call(true, events, withOutcome);
  }

  private call(probe: boolean, events: Ev | readonly Ev[], withOutcome: boolean): StepResult {
    if (!this.ptr) throw new Error('The session is closed.');
    const { wasm } = this.lib;
    const out = this.lib.withString(JSON.stringify(events), json => (probe ? wasm._mikiri_session_probe_json : wasm._mikiri_session_feed_json)(this.ptr, json, withOutcome ? 1 : 0));
    if (!out) throw new Error(this.lib.lastError());
    return JSON.parse(wasm.UTF8ToString(out)) as StepResult;
  }

  resetHand(): void {
    if (this.ptr) this.lib.wasm._mikiri_session_reset_hand(this.ptr);
  }

  close(): void {
    if (this.ptr) this.lib.wasm._mikiri_session_destroy(this.ptr);
    this.ptr = 0;
  }
}
