import {
  ABSENT,
  type Arrow,
  FAILED,
  type FixtureEvent,
  type Lit,
  type Mesh,
  MOVED,
  type Snapshot,
  STATE_WORDS,
  type Trace,
  WAITING,
} from "./types.ts";

/**
 * Lenses. A lens is a way of looking at the same mesh: a pure function from a snapshot (and what
 * the lens asks about) to the set of dots it lights. It lights, fades and lifts pills; it removes
 * nothing and moves nothing, so no function here takes a layout it could change: it reads
 * positions only to order a list. The app reuses these as they are (issues zgtme077, s0ytw6nf).
 */

export const LENSES = [
  { id: "everything", label: "Everything" },
  { id: "waiting", label: "Waiting on me" },
  { id: "moving", label: "Moving" },
  { id: "loops", label: "Open loops" },
  { id: "kind", label: "One kind" },
  { id: "rests", label: "What rests on it" },
  { id: "trace", label: "Why it moved" },
  { id: "compare", label: "Compare" },
] as const;
export type LensId = (typeof LENSES)[number]["id"];

/** How many named pills a lens lifts at most (spec, open question 11). */
export const PILL_CAP = 7;

/** What a lens may ask about. Only what the chosen lens reads is needed. */
export interface LensInput {
  mesh: Mesh;
  snapshot: Snapshot;
  /** For the kind lens: an index into `mesh.kinds`. */
  kind?: number;
  /** For what rests on an item: the item. */
  selected?: number;
  /** For the trace lens: the chain of one event. */
  trace?: Trace;
  /** For compare: the mesh at the earlier moment. */
  before?: Snapshot;
}

const present = (s: Snapshot, i: number): boolean => (s.state[i] as number) !== ABSENT;

function lightWhere(s: Snapshot, test: (i: number) => boolean): Lit {
  const strength = new Float32Array(s.state.length);
  for (let i = 0; i < strength.length; i++) if (present(s, i) && test(i)) strength[i] = 1;
  return { all: false, strength };
}

/** What each hop away from the chosen item keeps of full strength: each hop a step fainter. */
export const hopStrength = (hop: number): number => Math.max(0.3, 1 - 0.2 * hop);

/** Items that refer to `item`, then to those, and so on, with the number of hops. */
export function restsOn(mesh: Mesh, item: number): Map<number, number> {
  const referrers: number[][] = Array.from({ length: mesh.n }, () => []);
  for (let r = 0; r < mesh.refs.length; r += 2) {
    (referrers[mesh.refs[r + 1] as number] as number[]).push(mesh.refs[r] as number);
  }
  const hops = new Map<number, number>([[item, 0]]);
  const queue = [item];
  for (let q = 0; q < queue.length; q++) {
    const at = queue[q] as number;
    for (const from of referrers[at] as number[]) {
      if (hops.has(from)) continue;
      hops.set(from, (hops.get(at) as number) + 1);
      queue.push(from);
    }
  }
  return hops;
}

/** Whether an item differs between two moments: new, or another state, or a loop opened or shut. */
export const changed = (before: Snapshot, now: Snapshot, i: number): boolean =>
  before.state[i] !== now.state[i] || before.loop[i] !== now.loop[i];

export function lens(id: LensId, input: LensInput): Lit {
  const { mesh, snapshot: s } = input;
  switch (id) {
    case "everything":
      return { all: true, strength: Float32Array.from(s.state, (st) => (st === ABSENT ? 0 : 1)) };
    case "waiting":
      return lightWhere(s, (i) => s.state[i] === WAITING || s.state[i] === FAILED);
    case "moving":
      return lightWhere(s, (i) => s.state[i] === MOVED);
    case "loops":
      return lightWhere(s, (i) => s.loop[i] === 1);
    case "kind":
      return lightWhere(s, (i) => mesh.kind[i] === (input.kind ?? 0));
    case "rests": {
      const lit = lightWhere(s, () => false);
      if (input.selected === undefined) return lit;
      for (const [i, hop] of restsOn(mesh, input.selected)) {
        if (present(s, i)) lit.strength[i] = hopStrength(hop);
      }
      return lit;
    }
    case "trace": {
      const lit = lightWhere(s, () => false);
      for (const i of input.trace?.items ?? []) if (present(s, i)) lit.strength[i] = 1;
      return lit;
    }
    case "compare": {
      const before = input.before;
      if (!before) return lightWhere(s, () => false);
      const strength = new Float32Array(s.state.length);
      for (let i = 0; i < strength.length; i++) {
        if ((present(s, i) || present(before, i)) && changed(before, s, i)) strength[i] = 1;
      }
      return { all: false, strength };
    }
  }
}

// ------------------------------------------------------------------------------ the causal trace

export type { Trace };

/** The chain of one event: its causes back to the root and its effects forward. */
export function traceOf(events: readonly FixtureEvent[], chosen: number): Trace {
  const effects: number[][] = events.map(() => []);
  events.forEach((e, i) => {
    for (const c of e.causes) (effects[c] as number[]).push(i);
  });
  const inChain = new Set<number>([chosen]);
  const back = [chosen];
  for (let q = 0; q < back.length; q++) {
    for (const c of (events[back[q] as number] as FixtureEvent).causes) {
      if (!inChain.has(c)) {
        inChain.add(c);
        back.push(c);
      }
    }
  }
  const forward = [chosen];
  for (let q = 0; q < forward.length; q++) {
    for (const e of effects[forward[q] as number] as number[]) {
      if (!inChain.has(e)) {
        inChain.add(e);
        forward.push(e);
      }
    }
  }
  const ordered = [...inChain].sort((a, b) => a - b);
  const items: number[] = [];
  for (const e of ordered) {
    const item = (events[e] as FixtureEvent).item;
    if (item >= 0 && !items.includes(item)) items.push(item);
  }
  const arrows: Arrow[] = [];
  const seen = new Set<string>();
  const add = (from: number, to: number, event: number, command?: string) => {
    if (from === to) return;
    const key = `${from}>${to}>${command ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    arrows.push(command === undefined ? { from, to, event } : { from, to, event, command });
  };
  for (const e of ordered) {
    const ev = events[e] as FixtureEvent;
    if (ev.item < 0) continue;
    for (const c of ev.causes) {
      if (!inChain.has(c)) continue;
      const cause = events[c] as FixtureEvent;
      if (cause.item >= 0) {
        add(cause.item, ev.item, e);
        continue;
      }
      // A command is a cause, not an item: it marks the arrow it caused. A command that
      // follows an event of an item draws that arrow; one with no recorded cause marks the dot.
      const before = cause.causes
        .map((x) => (events[x] as FixtureEvent).item)
        .filter((x) => x >= 0);
      if (before.length === 0) add(-1, ev.item, e, cause.label);
      for (const from of before) add(from === ev.item ? -1 : from, ev.item, e, cause.label);
    }
  }
  return { event: chosen, events: ordered, items, arrows };
}

/**
 * What stands up in the time stack. Only what the lens lights stands, so the stack is never a
 * forest; under everything, which lights every item, what stands is what moved or waits on you.
 */
export function standing(lit: Lit, s: Snapshot): Lit {
  if (!lit.all) return lit;
  const strength = new Float32Array(lit.strength.length);
  for (let i = 0; i < strength.length; i++) {
    const st = s.state[i] as number;
    if (st === MOVED || st === WAITING || st === FAILED) strength[i] = 1;
  }
  return { all: false, strength };
}

// ----------------------------------------------------------------------------- pills and the list

/** The state's words, with a loop said in words too. */
export function wordsOf(state: number, loop: number): string {
  const words = STATE_WORDS[state] ?? "";
  return loop ? `${words}, an open loop` : words;
}

/**
 * Which lit items are named as pills: the lit items that moved or wait on the person, at most
 * `cap`, waiting first, then the most recent. A trace names its own chain instead.
 */
export function pillsOf(
  mesh: Mesh,
  s: Snapshot,
  lit: Lit,
  cap = PILL_CAP,
  trace?: Trace,
): number[] {
  if (trace) return trace.items.filter((i) => (lit.strength[i] as number) > 0).slice(0, cap);
  const candidates: number[] = [];
  for (let i = 0; i < mesh.n; i++) {
    const st = s.state[i] as number;
    if ((lit.strength[i] as number) < 1) continue;
    if (st === MOVED || st === WAITING || st === FAILED) candidates.push(i);
  }
  const rank = (i: number) => (s.state[i] === MOVED ? 1 : 0);
  candidates.sort(
    (a, b) => rank(a) - rank(b) || (s.changed[b] as number) - (s.changed[a] as number) || a - b,
  );
  return candidates.slice(0, cap);
}

export interface Row {
  index: number;
  name: string;
  kind: string;
  state: number;
  loop: number;
  /** Compare: the state at the earlier moment. */
  was?: number;
}

/** The items a lens lights, in reading order: top to bottom, then left to right, on the canvas. */
export function listOf(mesh: Mesh, s: Snapshot, lit: Lit, before?: Snapshot): Row[] {
  const band = mesh.height / 18;
  const rows: Row[] = [];
  for (let i = 0; i < mesh.n; i++) {
    if ((lit.strength[i] as number) <= 0) continue;
    const row: Row = {
      index: i,
      name: mesh.names[i] as string,
      kind: mesh.kinds[mesh.kind[i] as number] as string,
      state: s.state[i] as number,
      loop: s.loop[i] as number,
    };
    if (before) row.was = before.state[i] as number;
    rows.push(row);
  }
  const key = (r: Row) =>
    Math.floor((mesh.y[r.index] as number) / band) * 1e6 + (mesh.x[r.index] as number);
  return rows.sort((a, b) => key(a) - key(b) || a.index - b.index);
}

/** The sentence the live region says when the lens or the moment changes. */
export function describe(id: LensId, lit: Lit, mesh: Mesh, kind?: number): string {
  let n = 0;
  for (const v of lit.strength) if (v > 0) n++;
  const what: Record<LensId, string> = {
    everything: "Everything",
    waiting: "Waiting on you",
    moving: "Moving",
    loops: "Open loops",
    kind: `${mesh.kinds[kind ?? 0]}s`,
    rests: "What rests on the chosen item",
    trace: "Why it moved: the chain of the chosen event",
    compare: "Changed between the two moments",
  };
  return `${what[id]}: ${n} ${n === 1 ? "item" : "items"} lit.`;
}
