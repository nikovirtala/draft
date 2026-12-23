import { describe, expect, it } from "vitest";
import { placePills } from "../src/overlay.ts";
import {
  applyInput,
  boundsOf,
  fitBounds,
  HOME,
  keyInput,
  MAX_K,
  MIN_K,
  toScreen,
  toWorld,
  type ViewState,
  wheelFactor,
  zoomAbout,
} from "../src/view.ts";

const size = { width: 640, height: 420 };

describe("the viewport", () => {
  it("zooms about the pointer: the world point under it stays under it", () => {
    const v = { k: 1.3, x: 40, y: -12 };
    const at = { x: 200, y: 150 };
    const before = toWorld(v, at);
    const after = zoomAbout(v, 2.4, at);
    const back = toScreen(after, before);
    expect(back.x).toBeCloseTo(at.x, 6);
    expect(back.y).toBeCloseTo(at.y, 6);
  });
  it("keeps the scale within its limits", () => {
    expect(zoomAbout({ k: 1, x: 0, y: 0 }, 1e6, { x: 0, y: 0 }).k).toBe(MAX_K);
    expect(zoomAbout({ k: 1, x: 0, y: 0 }, 1e-6, { x: 0, y: 0 }).k).toBe(MIN_K);
  });
  it("fits a mesh in the middle with a margin", () => {
    const b = boundsOf(Float32Array.of(0, 900), Float32Array.of(0, 540));
    const v = fitBounds(b, size);
    const a = toScreen(v, { x: 0, y: 0 });
    const c = toScreen(v, { x: 900, y: 540 });
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(c.x).toBeLessThanOrEqual(size.width);
    expect((a.x + c.x) / 2).toBeCloseTo(size.width / 2, 6);
    expect((a.y + c.y) / 2).toBeCloseTo(size.height / 2, 6);
  });
  it("has a key for every input", () => {
    expect(keyInput({ key: "+" })).toEqual({ type: "zoom", factor: 1.25 });
    expect(keyInput({ key: "-" })?.type).toBe("zoom");
    expect(keyInput({ key: "0" })).toEqual({ type: "fit" });
    expect(keyInput({ key: "ArrowLeft" })).toEqual({ type: "pan", dx: 60, dy: 0 });
    expect(keyInput({ key: "ArrowUp", altKey: true })).toEqual({
      type: "tilt",
      dPitch: 5,
      dYaw: 0,
    });
    expect(keyInput({ key: "Home" })).toEqual({ type: "home" });
    expect(keyInput({ key: "h" })).toEqual({ type: "home" });
    expect(keyInput({ key: "q" })).toBeNull();
  });
  it("tilts within 0 to 70 degrees and turns within 60, and Home goes back to flat", () => {
    let s: ViewState = { viewport: { k: 1, x: 0, y: 0 }, camera: HOME };
    const fitted = s.viewport;
    for (let i = 0; i < 30; i++)
      s = applyInput(s, { type: "tilt", dPitch: 5, dYaw: 5 }, size, fitted);
    expect(s.camera).toEqual({ pitch: 70, yaw: 60 });
    for (let i = 0; i < 60; i++)
      s = applyInput(s, { type: "tilt", dPitch: -5, dYaw: -5 }, size, fitted);
    expect(s.camera).toEqual({ pitch: 0, yaw: -60 });
    expect(applyInput(s, { type: "home" }, size, fitted).camera).toEqual(HOME);
  });
  it("zooms in on a scroll up and out on a scroll down", () => {
    expect(wheelFactor(-100)).toBeGreaterThan(1);
    expect(wheelFactor(100)).toBeLessThan(1);
  });
});

describe("pills", () => {
  const bounds = { width: 640, height: 420 };
  it("sit beside their dots without overlapping each other or leaving the canvas", () => {
    const anchors = Array.from({ length: 7 }, (_, i) => ({
      x: 300 + i * 6,
      y: 200 + i * 4,
      w: 150,
      h: 26,
    }));
    const placed = placePills(anchors, bounds);
    placed.forEach((p, i) => {
      expect(p.left).toBeGreaterThanOrEqual(0);
      expect(p.left + 150).toBeLessThanOrEqual(bounds.width);
      for (let j = i + 1; j < placed.length; j++) {
        const q = placed[j] as (typeof placed)[number];
        const apart =
          p.left + 150 <= q.left ||
          q.left + 150 <= p.left ||
          p.top + 26 <= q.top ||
          q.top + 26 <= p.top;
        expect(apart).toBe(true);
      }
    });
  });
  it("keeps a pill on the canvas even when the dot is at the edge", () => {
    const [p] = placePills([{ x: 2, y: 2, w: 150, h: 26 }], bounds);
    expect(p?.left).toBeGreaterThanOrEqual(0);
    expect(p?.top).toBeGreaterThanOrEqual(0);
  });
  it("is the same for the same input", () => {
    const anchors = [{ x: 10, y: 10, w: 120, h: 26 }];
    expect(placePills(anchors, bounds)).toEqual(placePills(anchors, bounds));
  });
});
