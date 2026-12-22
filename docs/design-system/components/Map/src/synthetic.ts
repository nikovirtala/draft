import { daysOf } from "./fold.ts";
import { hashOf, layoutIds, seeded } from "./layout.ts";
import {
  FAILED,
  type Fixture,
  type FixtureEvent,
  IDLE,
  KINDS,
  MOVED,
  REVIEW,
  SETTLED,
  WAITING,
} from "./types.ts";

/**
 * A synthetic context with the shape of a real one, for measuring the canvas at a size the
 * repository's own log does not reach. The same seed always gives the same context. It is
 * generated, not folded: it has no per-event snapshots, only the days' own.
 */

const DAY = 86_400_000;

export interface SyntheticOptions {
  items?: number;
  days?: number;
  seed?: number;
  /** The moment the context ends; fixed, so it never depends on the clock. */
  now?: number;
}

export function generateContext({
  items: count = 5000,
  days = 14,
  seed = 1,
  now = Date.UTC(2026, 10, 29, 12, 0),
}: SyntheticOptions = {}): Fixture {
  const rand = seeded(seed);
  const from = now - days * DAY;
  const ids: string[] = [];
  const born: number[] = [];
  const kinds: number[] = [];
  for (let i = 0; i < count; i++) {
    ids.push(`s${seed}-${i.toString(36)}`);
    born.push(from + Math.floor((i / count) * (now - from - DAY / 2)));
    // The kinds are as common as they are in a real context: many issues and changes, few sessions.
    const r = rand();
    kinds.push(r < 0.42 ? 1 : r < 0.72 ? 2 : r < 0.84 ? 0 : r < 0.94 ? 3 : r < 0.97 ? 4 : 5);
  }
  const refs: [number, number][] = [];
  const seen = new Set<number>();
  for (let i = 1; i < count; i++) {
    const links = 1 + Math.floor(rand() * 2.4);
    for (let k = 0; k < links; k++) {
      // Mostly something recent, now and then something old: what a mesh of real work looks like.
      const back = rand() < 0.85 ? Math.floor(rand() * 60) + 1 : Math.floor(rand() * i) + 1;
      const j = Math.max(0, i - back);
      const key = j * count + i;
      if (j === i || seen.has(key)) continue;
      seen.add(key);
      refs.push([i, j]);
    }
  }
  const { x, y } = layoutIds(ids, refs, { width: 2400, height: 1400 });
  const events: FixtureEvent[] = [];
  const lastOf: number[] = new Array(count).fill(-1);
  const pending: {
    t: number;
    item: number;
    state: number;
    loop: 0 | 1;
    label: string;
    src: string;
  }[] = [];
  for (let i = 0; i < count; i++) {
    let t = born[i] as number;
    const r = rand();
    const path: [number, string, string][] =
      kinds[i] === 0
        ? [
            [WAITING, "proposed", "adr"],
            ...(r < 0.8 ? ([[SETTLED, "accepted", "adr"]] as [number, string, string][]) : []),
          ]
        : kinds[i] === 2
          ? [
              [MOVED, "work began", "git"],
              [REVIEW, "pushed", "git"],
              ...(r < 0.9 ? ([[SETTLED, "landed", "GitHub"]] as [number, string, string][]) : []),
            ]
          : [
              [IDLE, "opened", "issues"],
              ...(r < 0.7 ? ([[MOVED, "started", "issues"]] as [number, string, string][]) : []),
              ...(r < 0.55 ? ([[SETTLED, "closed", "issues"]] as [number, string, string][]) : []),
              ...(r > 0.97
                ? ([[FAILED, "failed", "kiro-remote"]] as [number, string, string][])
                : []),
            ];
    path.forEach(([state, label, src], k) => {
      if (k > 0) t += Math.floor((0.02 + rand() * 1.4) * DAY);
      if (t > now) return;
      pending.push({ t, item: i, state, loop: state === IDLE && rand() < 0.3 ? 1 : 0, label, src });
    });
  }
  pending.sort((a, b) => a.t - b.t || a.item - b.item);
  for (const p of pending) {
    const at = events.length;
    const causes: number[] = [];
    // A transition often follows one of the item's neighbours: the cause a source recorded.
    if (rand() < 0.4) {
      const ref = refs[hashOf(`${p.item}:${at}`) % refs.length] as [number, number];
      const other = ref[0] === p.item ? ref[1] : ref[0];
      const c = lastOf[other] as number;
      if (c >= 0 && c < at) causes.push(c);
    }
    events.push({
      t: p.t,
      item: p.item,
      state: p.state,
      loop: p.loop,
      causes,
      src: p.src,
      label: p.label,
    });
    lastOf[p.item] = at;
  }
  return {
    version: 1,
    source: `a synthetic context of ${count} items, seed ${seed}`,
    span: { from, to: now },
    now,
    utcOffsetMinutes: 120,
    world: { width: 2400, height: 1400 },
    kinds: KINDS,
    items: ids.map((id, i) => ({
      id,
      name: `${KINDS[kinds[i] as number]} ${i}`,
      kind: kinds[i] as number,
      x: x[i] as number,
      y: y[i] as number,
    })),
    refs,
    events,
    days: daysOf(events, count, from, now, 120),
  };
}
