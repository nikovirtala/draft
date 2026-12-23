/**
 * The map's data, as the preview and the canvas share it. Nothing here knows about a browser, a
 * canvas or the preview page, so the app can import it as it is (issue rar92694).
 *
 * A context is a mesh (items at fixed places, joined by references) and a log of events. A
 * snapshot is the mesh at one moment: the state of every item. Positions never change with the
 * moment, so a snapshot holds none.
 */

/** The states a dot can be in. `ABSENT` is an item that does not exist yet at that moment. */
export const ABSENT = 0;
export const IDLE = 1;
export const MOVED = 2;
export const REVIEW = 3;
export const WAITING = 4;
export const SETTLED = 5;
export const FAILED = 6;

/** The words a state is named in. Colour is never the only sign. */
export const STATE_WORDS = [
  "not yet there",
  "not started",
  "moved",
  "under way elsewhere",
  "waits on you",
  "done",
  "failed",
] as const;

/** The kinds of item the mesh draws, in the order the kind switch lists them. */
export const KINDS = ["decision", "issue", "pull request", "session", "signal", "thread"] as const;
export type KindName = (typeof KINDS)[number];

export interface FixtureItem {
  /** A stable id; the layout is seeded by it. */
  id: string;
  name: string;
  /** An index into `Fixture.kinds`. */
  kind: number;
  x: number;
  y: number;
}

/** One fact in the log. */
export interface FixtureEvent {
  /** Milliseconds since the epoch. */
  t: number;
  /** The item it happens to, or -1 for a command: a cause that is no state. */
  item: number;
  /** The state the item has from now on (ignored for a command). */
  state: number;
  /** 1 while the item is an open loop: a path that stops before an answer. */
  loop: 0 | 1;
  /** Indices of the events that caused this one, as a source recorded them. */
  causes: number[];
  /** Who or what recorded it: "GitHub", "kiro-remote", "you". */
  src: string;
  /** What it says in words, the chip's text: "#51 merged". For a command: "› merge". */
  label: string;
}

export interface Fixture {
  version: 1;
  /** What it was folded from, in words. */
  source: string;
  span: { from: number; to: number };
  now: number;
  /** The time zone the days and the words are in, as an offset, so no machine's zone leaks in. */
  utcOffsetMinutes: number;
  world: { width: number; height: number };
  kinds: readonly string[];
  items: FixtureItem[];
  /** `[a, b]`: a refers to b (a pull request closes an issue; an issue depends on another). */
  refs: [number, number][];
  events: FixtureEvent[];
  /**
   * The mesh after each event, one character for each item (state, plus 7 for an open loop,
   * offset from "0"). The app folds from the nearest cached snapshot instead; the script folds
   * them all so replay is checked against an independent fold.
   */
  snapshots?: string[];
  /** The mesh at the end of each day of the span: its own input, never computed by the canvas. */
  days: { at: number; states: string }[];
}

/** The mesh at one moment. Arrays are indexed by item. */
export interface Snapshot {
  /** The moment, in milliseconds. */
  at: number;
  /** How many events have happened by then. */
  events: number;
  state: Uint8Array;
  loop: Uint8Array;
  /** When each item last changed, in milliseconds; 0 if it has not. */
  changed: Float64Array;
  /** The index of the event that last changed each item, or -1. */
  last: Int32Array;
}

/** Where the items are, and what refers to what. Never changes once made. */
export interface Mesh {
  n: number;
  ids: readonly string[];
  names: readonly string[];
  kind: Uint8Array;
  kinds: readonly string[];
  x: Float32Array;
  y: Float32Array;
  /** Pairs of item indices, `[a0, b0, a1, b1, …]`: a refers to b. */
  refs: Uint32Array;
  width: number;
  height: number;
}

/**
 * How strongly each item is lit: 0 not lit, 1 lit, between for what is lit less (what rests on an
 * item fades by hop). `all` is the everything lens: nothing fades and every dot keeps its own
 * strength.
 */
export interface Lit {
  all: boolean;
  strength: Float32Array;
}

/** An arrow drawn along a recorded cause, from one item's dot to another's. */
export interface Arrow {
  from: number;
  to: number;
  /** A command that caused it, drawn as a small mark on the arrow. */
  command?: string;
  /** The event that completed it: the arrow is drawn once that event has happened. */
  event: number;
}

export interface Trace {
  /** The chosen event. */
  event: number;
  /** The events of the chain, back to its roots and forward to its last effects, in order. */
  events: number[];
  /** The items they happen to, in the order they first happen. */
  items: number[];
  /** One arrow along each recorded cause between two items; a command marks the arrow it caused. */
  arrows: Arrow[];
}

export const stateCode = (ch: string): number => (ch.charCodeAt(0) - 48) % 7;
export const loopCode = (ch: string): number => Math.floor((ch.charCodeAt(0) - 48) / 7);
export const packCode = (state: number, loop: number): string =>
  String.fromCharCode(48 + state + 7 * loop);

export function meshOf(fx: Fixture): Mesh {
  const refs = new Uint32Array(fx.refs.length * 2);
  fx.refs.forEach(([a, b], i) => {
    refs[2 * i] = a;
    refs[2 * i + 1] = b;
  });
  return {
    n: fx.items.length,
    ids: fx.items.map((i) => i.id),
    names: fx.items.map((i) => i.name),
    kind: Uint8Array.from(fx.items, (i) => i.kind),
    kinds: fx.kinds,
    x: Float32Array.from(fx.items, (i) => i.x),
    y: Float32Array.from(fx.items, (i) => i.y),
    refs,
    width: fx.world.width,
    height: fx.world.height,
  };
}
