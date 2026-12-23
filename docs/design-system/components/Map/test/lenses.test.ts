import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildKeyframes, foldAll, foldFrom } from "../src/fold.ts";
import {
  describe as describeLens,
  hopStrength,
  LENSES,
  type LensId,
  lens,
  listOf,
  PILL_CAP,
  pillsOf,
  restsOn,
  standing,
  traceOf,
  wordsOf,
} from "../src/lenses.ts";
import { ABSENT, FAILED, type Fixture, MOVED, meshOf, WAITING } from "../src/types.ts";

const fx = JSON.parse(readFileSync(new URL("../fixture.json", import.meta.url), "utf8")) as Fixture;
const mesh = meshOf(fx);
const now = foldAll(fx.events, mesh.n);
const lit = (id: LensId, extra = {}) => lens(id, { mesh, snapshot: now, ...extra });
const count = (l: { strength: Float32Array }) =>
  l.strength.reduce((n, v) => n + (v > 0 ? 1 : 0), 0);
const endOf = (label: string) => fx.events.findIndex((e) => e.label === label);

describe("lenses, as functions from a snapshot to the lit set", () => {
  it("everything lights every item that exists and fades none", () => {
    const l = lit("everything");
    expect(l.all).toBe(true);
    expect(count(l)).toBe(now.state.filter((s) => s !== ABSENT).length);
  });
  it("waiting lights what waits on you, a failure included, and nothing else", () => {
    const l = lit("waiting");
    expect(count(l)).toBeGreaterThan(0);
    l.strength.forEach((v, i) => {
      expect(v > 0).toBe(now.state[i] === WAITING || now.state[i] === FAILED);
    });
  });
  it("moving lights what moved, and open loops what is an open loop", () => {
    lit("moving").strength.forEach((v, i) => {
      expect(v > 0).toBe(now.state[i] === MOVED);
    });
    lit("loops").strength.forEach((v, i) => {
      expect(v > 0).toBe(now.loop[i] === 1 && now.state[i] !== ABSENT);
    });
  });
  it("one kind lights the items of that kind wherever they sit", () => {
    for (let k = 0; k < mesh.kinds.length; k++) {
      lit("kind", { kind: k }).strength.forEach((v, i) => {
        expect(v > 0).toBe(mesh.kind[i] === k && now.state[i] !== ABSENT);
      });
    }
  });
  it("what rests on an item lights what refers to it, each hop fainter", () => {
    const hops = restsOn(mesh, 0);
    expect(hops.get(0)).toBe(0);
    const l = lit("rests", { selected: 0 });
    expect(l.strength[0]).toBe(1);
    for (const [i, h] of hops)
      if (now.state[i] !== ABSENT) expect(l.strength[i]).toBeCloseTo(hopStrength(h), 6);
    expect(hopStrength(1)).toBeLessThan(hopStrength(0));
    expect(hopStrength(2)).toBeLessThan(hopStrength(1));
    expect(hopStrength(9)).toBeGreaterThan(0);
  });
  it("compare lights what changed between two moments, including what is new", () => {
    const keys = buildKeyframes(fx.events, mesh.n);
    const before = foldFrom(keys, fx.events, Math.floor(fx.events.length / 2));
    const l = lit("compare", { before });
    l.strength.forEach((v, i) => {
      const differs = before.state[i] !== now.state[i] || before.loop[i] !== now.loop[i];
      expect(v > 0).toBe(differs && (now.state[i] !== ABSENT || before.state[i] !== ABSENT));
    });
    expect(count(l)).toBeGreaterThan(0);
    expect(count(lit("compare", { before: now }))).toBe(0);
  });
  it("every lens has an entry in the switch and a sentence to announce", () => {
    for (const { id } of LENSES) {
      expect(describeLens(id, lit("everything"), mesh)).toMatch(/\d+ items? lit\.$/);
    }
  });
});

describe("the causal trace", () => {
  it("lights the cascade's items and puts its command on the arrow it caused", () => {
    const t = traceOf(fx.events, endOf("issue closed"));
    expect(t.items.map((i) => mesh.names[i])).toEqual(
      expect.arrayContaining([
        "#50 prompt and interrupt previews",
        "wait for #50",
        "Kiro session (rebase)",
        "issue closed by #51",
      ]),
    );
    expect(t.arrows.some((a) => a.command === "› merge")).toBe(true);
    for (const a of t.arrows) expect(a.from).not.toBe(a.to);
    expect(count(lit("trace", { trace: t }))).toBe(t.items.length);
  });
  it("marks each arrow with the event that completes it, so a replay draws it only once it has happened", () => {
    const t = traceOf(fx.events, endOf("issue closed"));
    for (const a of t.arrows) {
      expect(fx.events[a.event]?.item).toBe(a.to);
      expect(a.event).toBeGreaterThanOrEqual(0);
    }
  });
  it("follows the lost notes back to a deletion and the queued notes", () => {
    const t = traceOf(fx.events, endOf("3 lost"));
    const labels = t.events.map((e) => (fx.events[e] as { label: string }).label);
    expect(labels).toEqual(
      expect.arrayContaining(["3 lost", "deleted", "3 queued", "› send 3 notes"]),
    );
  });
  it("keeps only events whose causes are in the chain, back and forward", () => {
    const e = endOf("woke, rebased");
    const t = traceOf(fx.events, e);
    expect(t.events).toContain(endOf("#50 merged"));
    expect(t.events).toContain(endOf("issue closed"));
  });
});

describe("pills and the list", () => {
  it("lifts at most seven, only items that moved or wait, waiting first", () => {
    const l = lit("everything");
    const pills = pillsOf(mesh, now, l);
    expect(pills.length).toBeLessThanOrEqual(PILL_CAP);
    for (const i of pills) expect([MOVED, WAITING, FAILED]).toContain(now.state[i]);
    const ranks = pills.map((i) => (now.state[i] === MOVED ? 1 : 0));
    expect(ranks).toEqual([...ranks].sort());
  });
  it("lists what is lit in reading order, top to bottom and then left to right", () => {
    const rows = listOf(mesh, now, lit("everything"));
    const band = mesh.height / 18;
    for (let k = 1; k < rows.length; k++) {
      const a = rows[k - 1]?.index as number;
      const b = rows[k]?.index as number;
      const ba = Math.floor((mesh.y[a] as number) / band);
      const bb = Math.floor((mesh.y[b] as number) / band);
      expect(bb >= ba).toBe(true);
      if (ba === bb) expect((mesh.x[b] as number) >= (mesh.x[a] as number)).toBe(true);
    }
  });
  it("says a state and an open loop in words", () => {
    expect(wordsOf(WAITING, 0)).toBe("waits on you");
    expect(wordsOf(FAILED, 1)).toBe("failed, an open loop");
  });
});

describe("the time stack", () => {
  it("stands up only what the lens lights; under everything, what moved or waits", () => {
    const waiting = lit("waiting");
    expect(standing(waiting, now)).toBe(waiting);
    const up = standing(lit("everything"), now);
    expect(up.all).toBe(false);
    up.strength.forEach((v, i) => {
      expect(v > 0).toBe([MOVED, WAITING, FAILED].includes(now.state[i] as number));
    });
  });
});

describe("nothing moves", () => {
  it("writes the canvas's positions in one place only: when the mesh is set", () => {
    const text = readFileSync(new URL("../src/canvas.ts", import.meta.url), "utf8");
    const writes = text.match(/this\.positions\[[^\]]+\]\s*=[^=]/g) ?? [];
    expect(writes).toHaveLength(3);
    const set = text.slice(
      text.indexOf("setMesh(mesh: Mesh)"),
      text.indexOf("positionsChecksum(): number"),
    );
    expect(set.match(/this\.positions\[[^\]]+\]\s*=[^=]/g)).toHaveLength(3);
  });
  it("leaves every position as it was after every lens", () => {
    const x = mesh.x.slice();
    const y = mesh.y.slice();
    const refs = mesh.refs.slice();
    const keys = buildKeyframes(fx.events, mesh.n);
    for (const { id } of LENSES) {
      const l = lens(id, {
        mesh,
        snapshot: foldFrom(keys, fx.events, 200),
        kind: 1,
        selected: 3,
        trace: traceOf(fx.events, 40),
        before: now,
      });
      expect(l.strength).toHaveLength(mesh.n);
      listOf(mesh, now, l);
      pillsOf(mesh, now, l);
    }
    expect(mesh.x).toEqual(x);
    expect(mesh.y).toEqual(y);
    expect(mesh.refs).toEqual(refs);
  });
});
