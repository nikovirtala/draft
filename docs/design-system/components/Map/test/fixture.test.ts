import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildKeyframes, countAt, foldAll, foldFrom, pack } from "../src/fold.ts";
import { generateContext } from "../src/synthetic.ts";
import { FAILED, type Fixture, meshOf, SETTLED } from "../src/types.ts";

const text = readFileSync(new URL("../fixture.json", import.meta.url), "utf8");
const fx = JSON.parse(text) as Fixture;

describe("the fixture folded from draft's records", () => {
  it("covers every item, in time order, with causes that point backwards", () => {
    expect(fx.items.length).toBeGreaterThan(150);
    fx.events.forEach((e, i) => {
      if (i > 0) expect(e.t).toBeGreaterThanOrEqual((fx.events[i - 1] as { t: number }).t);
      for (const c of e.causes) expect(c).toBeLessThan(i);
      expect(e.item).toBeLessThan(fx.items.length);
    });
    for (const [a, b] of fx.refs) expect(a).not.toBe(b);
  });

  it("spans every day of the log and keeps a snapshot for each day", () => {
    const days = Math.ceil((fx.span.to - fx.span.from) / 86_400_000);
    expect(days).toBeGreaterThanOrEqual(9);
    expect(fx.days.length).toBeGreaterThanOrEqual(days);
    expect(fx.days.at(-1)?.states).toBe(pack(foldAll(fx.events, fx.items.length)));
  });

  it("holds the 23 November cascade and the lost notes", () => {
    const labels = fx.events.map((e) => e.label);
    for (const l of [
      "#50 merged",
      "wait fired",
      "woke, rebased",
      "#51 merged",
      "issue closed",
      "3 queued",
      "deleted",
      "3 lost",
    ]) {
      expect(labels).toContain(l);
    }
    const lost = fx.events.findIndex((e) => e.label === "3 lost");
    expect(fx.events[lost]?.state).toBe(FAILED);
    expect(fx.events[lost]?.loop).toBe(1);
    const closed = fx.events.findIndex((e) => e.label === "issue closed");
    expect(fx.events[closed]?.state).toBe(SETTLED);
    // a command is a cause, not an item
    const merge = fx.events.findIndex((e) => e.label === "› merge");
    expect(fx.events[merge]?.item).toBe(-1);
  });

  it("keeps a snapshot for each event that equals the fold from the nearest keyframe", () => {
    const n = fx.items.length;
    const keys = buildKeyframes(fx.events, n, 64);
    expect(fx.snapshots).toHaveLength(fx.events.length);
    for (let i = 0; i < fx.events.length; i += 7) {
      expect(pack(foldFrom(keys, fx.events, i + 1))).toBe(fx.snapshots?.[i]);
    }
    expect(countAt(fx.events, fx.now)).toBe(fx.events.length);
  });

  it("holds nothing personal", () => {
    expect(text).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i);
    expect(text.toLowerCase()).not.toContain("niko");
    expect(text).not.toContain("virtala");
  });

  it("places every item inside the world, the same way for the same ids", () => {
    const mesh = meshOf(fx);
    for (let i = 0; i < mesh.n; i++) {
      expect(mesh.x[i]).toBeGreaterThanOrEqual(0);
      expect(mesh.x[i]).toBeLessThanOrEqual(fx.world.width);
      expect(mesh.y[i]).toBeGreaterThanOrEqual(0);
      expect(mesh.y[i]).toBeLessThanOrEqual(fx.world.height);
    }
  });
});

describe("the synthetic context", () => {
  const a = generateContext({ items: 600, seed: 7 });
  it("is the same for the same seed and different for another", () => {
    expect(generateContext({ items: 600, seed: 7 })).toEqual(a);
    expect(generateContext({ items: 600, seed: 8 }).items[5]).not.toEqual(a.items[5]);
  });
  it("has the shape of the fixture", () => {
    const keys = (f: Fixture) =>
      Object.keys(f)
        .filter((k) => k !== "snapshots")
        .sort();
    expect(keys(a)).toEqual(keys(fx));
    expect(a.items).toHaveLength(600);
    expect(a.days).toHaveLength(15);
    for (const e of a.events) for (const c of e.causes) expect(c).toBeLessThan(a.events.indexOf(e));
  });
  it("makes 5,000 items with a layout inside the world", () => {
    const big = generateContext();
    expect(big.items).toHaveLength(5000);
    for (const i of big.items) {
      expect(i.x).toBeGreaterThanOrEqual(0);
      expect(i.x).toBeLessThanOrEqual(big.world.width);
    }
  });
});
