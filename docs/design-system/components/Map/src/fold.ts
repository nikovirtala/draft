import {
  type Fixture,
  type FixtureEvent,
  loopCode,
  packCode,
  type Snapshot,
  stateCode,
} from "./types.ts";

/**
 * Folding the log into a snapshot. Replay is nothing but this: the mesh at a moment is the log up
 * to it. The preview folds from the nearest cached snapshot (a keyframe every `KEYFRAME_EVERY`
 * events), which is what the app needs too; the script that makes the fixture folds every event
 * from the start, so the two can be checked against each other.
 */

export const KEYFRAME_EVERY = 256;

export function emptySnapshot(n: number): Snapshot {
  return {
    at: 0,
    events: 0,
    state: new Uint8Array(n),
    loop: new Uint8Array(n),
    changed: new Float64Array(n),
    last: new Int32Array(n).fill(-1),
  };
}

export const copySnapshot = (s: Snapshot): Snapshot => ({
  at: s.at,
  events: s.events,
  state: s.state.slice(),
  loop: s.loop.slice(),
  changed: s.changed.slice(),
  last: s.last.slice(),
});

/** Applies one event in place. A command changes no item. */
export function apply(s: Snapshot, e: FixtureEvent, index: number): void {
  s.at = e.t;
  s.events = index + 1;
  if (e.item < 0) return;
  s.state[e.item] = e.state;
  s.loop[e.item] = e.loop;
  s.changed[e.item] = e.t;
  s.last[e.item] = index;
}

/** Folds events `[0, count)` from nothing. */
export function foldAll(
  events: readonly FixtureEvent[],
  n: number,
  count = events.length,
): Snapshot {
  const s = emptySnapshot(n);
  for (let i = 0; i < count; i++) apply(s, events[i] as FixtureEvent, i);
  return s;
}

export interface Keyframes {
  every: number;
  frames: Snapshot[];
}

/** A snapshot before event 0, then one after every `every` events. */
export function buildKeyframes(
  events: readonly FixtureEvent[],
  n: number,
  every = KEYFRAME_EVERY,
): Keyframes {
  const frames: Snapshot[] = [emptySnapshot(n)];
  const s = emptySnapshot(n);
  events.forEach((e, i) => {
    apply(s, e, i);
    if ((i + 1) % every === 0) frames.push(copySnapshot(s));
  });
  return { every, frames };
}

/** The mesh after `count` events, folded from the nearest keyframe at or before it. */
export function foldFrom(
  keys: Keyframes,
  events: readonly FixtureEvent[],
  count: number,
  into?: Snapshot,
): Snapshot {
  const clamped = Math.max(0, Math.min(events.length, count));
  const frame = keys.frames[Math.floor(clamped / keys.every)] as Snapshot;
  const s = into ?? emptySnapshot(frame.state.length);
  s.state.set(frame.state);
  s.loop.set(frame.loop);
  s.changed.set(frame.changed);
  s.last.set(frame.last);
  s.at = frame.at;
  s.events = frame.events;
  for (let i = frame.events; i < clamped; i++) apply(s, events[i] as FixtureEvent, i);
  return s;
}

/** How many events have happened at or before a moment (events are in time order). */
export function countAt(events: readonly FixtureEvent[], t: number): number {
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((events[mid] as FixtureEvent).t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The snapshot as one string, a character for each item: how the fixture stores it. */
export function pack(s: Snapshot): string {
  let out = "";
  for (let i = 0; i < s.state.length; i++)
    out += packCode(s.state[i] as number, s.loop[i] as number);
  return out;
}

export function unpack(text: string, at = 0): Snapshot {
  const s = emptySnapshot(text.length);
  s.at = at;
  for (let i = 0; i < text.length; i++) {
    s.state[i] = stateCode(text[i] as string);
    s.loop[i] = loopCode(text[i] as string);
  }
  return s;
}

/** The states of the mesh at each day's end, from the log: the stack's own input. */
export function daysOf(
  events: readonly FixtureEvent[],
  n: number,
  from: number,
  to: number,
  utcOffsetMinutes: number,
): Fixture["days"] {
  const offset = utcOffsetMinutes * 60_000;
  const day = 86_400_000;
  const firstDay = Math.floor((from + offset) / day);
  const lastDay = Math.floor((to + offset) / day);
  const keys = buildKeyframes(events, n);
  const out: Fixture["days"] = [];
  for (let d = firstDay; d <= lastDay; d++) {
    const end = Math.min(to, (d + 1) * day - offset - 1);
    out.push({ at: end, states: pack(foldFrom(keys, events, countAt(events, end))) });
  }
  return out;
}
