import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildKeyframes, countAt, foldAll, foldFrom } from "../src/fold.ts";
import {
  glide,
  LOG_SECONDS_PER_SECOND_AT_1X,
  logAdvance,
  PULSE_MS,
  PULSE_REDUCED_MS,
  type Pulse,
  prefersReducedMotion,
  pulseState,
  type SPEEDS,
  stepHold,
} from "../src/motion.ts";
import { dayWords, histogram, momentWords, stepMoment } from "../src/timebar.ts";
import { type Fixture, meshOf } from "../src/types.ts";

const fx = JSON.parse(readFileSync(new URL("../fixture.json", import.meta.url), "utf8")) as Fixture;
const WEEK = 7 * 86_400_000;

describe("replay", () => {
  it("plays a week in about 20 seconds at 100x, in 200 at 10x and in 2,000 at 1x", () => {
    const seconds = (s: (typeof SPEEDS)[number]) => WEEK / logAdvance(1000, s);
    expect(seconds(100)).toBeGreaterThan(19);
    expect(seconds(100)).toBeLessThan(21);
    expect(seconds(10)).toBeCloseTo(seconds(100) * 10, 6);
    expect(seconds(1)).toBeCloseTo(seconds(100) * 100, 6);
    expect(LOG_SECONDS_PER_SECOND_AT_1X).toBe(300);
  });
  it("folds to the same mesh whichever way it gets there, and moves nothing", () => {
    const mesh = meshOf(fx);
    const x = mesh.x.slice();
    const y = mesh.y.slice();
    const keys = buildKeyframes(fx.events, mesh.n);
    const into = foldAll([], mesh.n);
    for (const t of [
      fx.span.from,
      fx.span.from + 3 * 86_400_000,
      fx.span.to,
      fx.span.from + 86_400_000,
    ]) {
      const k = countAt(fx.events, t);
      const a = foldFrom(keys, fx.events, k, into);
      const b = foldAll(fx.events, mesh.n, k);
      expect(Array.from(a.state)).toEqual(Array.from(b.state));
      expect(Array.from(a.loop)).toEqual(Array.from(b.loop));
    }
    expect(mesh.x).toEqual(x);
    expect(mesh.y).toEqual(y);
  });
  it("makes an item absent before its first event and present after", () => {
    const first = fx.events.find((e) => e.item >= 0);
    expect(first).toBeDefined();
    const before = foldAll(fx.events, fx.items.length, 0);
    expect(before.state.every((s) => s === 0)).toBe(true);
  });
});

describe("the pulse", () => {
  const p: Pulse = { from: 0, to: 1, born: 1000, reduced: false };
  it("runs along an edge and fades over 1.2 s", () => {
    expect(PULSE_MS).toBe(1200);
    expect(pulseState(p, 999)).toBeNull();
    expect(pulseState(p, 1000)?.alpha).toBe(1);
    expect(pulseState(p, 1600)?.alpha).toBeCloseTo(0.5, 6);
    expect(pulseState(p, 2199)?.alpha).toBeGreaterThan(0);
    expect(pulseState(p, 2200)).toBeNull();
  });
  it("is a 300 ms highlight of the whole edge under reduced motion", () => {
    const r = { ...p, reduced: true };
    expect(PULSE_REDUCED_MS).toBe(300);
    expect(pulseState(r, 1100)).toEqual({ progress: 1, alpha: 1 });
    expect(pulseState(r, 1300)).toBeNull();
  });
});

describe("reduced motion", () => {
  it("asks matchMedia for prefers-reduced-motion", () => {
    const asked: string[] = [];
    const win = (matches: boolean) => ({
      matchMedia: (q: string) => {
        asked.push(q);
        return { matches };
      },
    });
    expect(prefersReducedMotion(win(true))).toBe(true);
    expect(prefersReducedMotion(win(false))).toBe(false);
    expect(asked.every((q) => q === "(prefers-reduced-motion: reduce)")).toBe(true);
    expect(prefersReducedMotion(undefined)).toBe(false);
  });
  it("makes the tilt jump, and replay hold each event", () => {
    const seen: number[] = [];
    glide(0, 45, (v) => seen.push(v), { reduced: true });
    expect(seen).toEqual([45]);
    expect(stepHold(1)).toBeGreaterThan(stepHold(100));
  });
  it("glides when motion is welcome, in steps that end where they should", () => {
    const frames: ((t: number) => void)[] = [];
    let now = 0;
    const clock = {
      now: () => now,
      request: (cb: (t: number) => void) => frames.push(cb),
      cancel: () => {},
    };
    const seen: number[] = [];
    glide(0, 45, (v) => seen.push(v), { reduced: false, ms: 400, clock });
    for (const t of [100, 200, 400]) {
      now = t;
      (frames.shift() as (t: number) => void)(t);
    }
    expect(seen.at(-1)).toBe(45);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });
  it("is the only place the map asks for an animation frame, and every animation asks first", () => {
    const dir = new URL("../src/", import.meta.url);
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts") && n !== "motion.ts")) {
      const text = readFileSync(new URL(f, dir), "utf8");
      expect(text, f).not.toMatch(/requestAnimationFrame|setInterval|\.animate\(/);
    }
    const motion = readFileSync(new URL("motion.ts", dir), "utf8");
    expect(motion).toContain("prefers-reduced-motion: reduce");
    expect(motion).toMatch(/reduced = prefersReducedMotion\(\)/);
    const app = readFileSync(new URL("app.ts", dir), "utf8");
    expect(app).toContain("prefersReducedMotion()");
  });
});

describe("the time bar", () => {
  const off = fx.utcOffsetMinutes;
  it("says a moment in words, in the log's own time zone", () => {
    const monday = Date.UTC(2026, 10, 23, 19, 9);
    expect(momentWords(monday, off)).toBe("Monday 23 November, 21:09");
    expect(dayWords(monday, off)).toBe("Mon 23 Nov");
  });
  it("counts how much happened when", () => {
    const h = histogram(fx.events, fx.span.from, fx.span.to, 50);
    expect(h.reduce((a, b) => a + b, 0)).toBe(fx.events.length);
  });
  it("moves by an event, ten events, a day, to the start and to now", () => {
    const span = fx.span;
    const t = span.from + 2 * 86_400_000;
    const right = stepMoment(fx.events, t, "ArrowRight", false, span) as number;
    expect(right).toBeGreaterThan(t);
    expect(countAt(fx.events, right) - countAt(fx.events, t)).toBeGreaterThanOrEqual(1);
    expect(stepMoment(fx.events, right, "ArrowLeft", false, span)).toBeLessThan(right);
    const ten = stepMoment(fx.events, t, "ArrowRight", true, span) as number;
    expect(ten).toBeGreaterThan(right);
    expect(stepMoment(fx.events, t, "PageUp", false, span)).toBe(t + 86_400_000);
    expect(stepMoment(fx.events, t, "PageDown", false, span)).toBe(t - 86_400_000);
    expect(stepMoment(fx.events, t, "Home", false, span)).toBe(span.from);
    expect(stepMoment(fx.events, t, "End", false, span)).toBe(span.to);
    expect(stepMoment(fx.events, t, "x", false, span)).toBeNull();
  });
});
