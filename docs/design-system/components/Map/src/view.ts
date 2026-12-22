/**
 * Where the mesh is looked at from. A viewport is a transform of the world,
 * `screen = k * world + (x, y)`, in CSS pixels, and nothing else: no function here takes a
 * layout, so zooming and panning can never move a dot. The camera is the same idea in three
 * dimensions: a tilt and a turn, within limits, with a home position.
 */

export interface Viewport {
  k: number;
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}
export interface Point {
  x: number;
  y: number;
}

/** Pitch and yaw, in degrees: the stack's whole camera. There is no free flight. */
export interface Camera {
  pitch: number;
  yaw: number;
}

export const MIN_K = 0.25;
export const MAX_K = 40;
export const ZOOM_STEP = 1.25;
export const PAN_STEP = 60;
export const MAX_PITCH = 70;
export const MAX_YAW = 60;
export const HOME: Camera = { pitch: 0, yaw: 0 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const toScreen = (v: Viewport, p: Point): Point => ({
  x: v.k * p.x + v.x,
  y: v.k * p.y + v.y,
});
export const toWorld = (v: Viewport, p: Point): Point => ({
  x: (p.x - v.x) / v.k,
  y: (p.y - v.y) / v.k,
});

/** Zooms by `factor` keeping the world point under `at` where it is on the screen. */
export function zoomAbout(v: Viewport, factor: number, at: Point): Viewport {
  const k = clamp(v.k * factor, MIN_K, MAX_K);
  const f = k / v.k;
  return { k, x: at.x - (at.x - v.x) * f, y: at.y - (at.y - v.y) * f };
}

export const panBy = (v: Viewport, dx: number, dy: number): Viewport => ({
  k: v.k,
  x: v.x + dx,
  y: v.y + dy,
});

/** The viewport that shows a rectangle of the world, centred, with a margin. */
export function fitBounds(
  bounds: { left: number; top: number; right: number; bottom: number },
  size: Size,
  margin = 28,
): Viewport {
  const w = Math.max(1, bounds.right - bounds.left);
  const h = Math.max(1, bounds.bottom - bounds.top);
  const k = clamp(
    Math.min((size.width - 2 * margin) / w, (size.height - 2 * margin) / h),
    MIN_K,
    MAX_K,
  );
  return {
    k,
    x: size.width / 2 - k * ((bounds.left + bounds.right) / 2),
    y: size.height / 2 - k * ((bounds.top + bounds.bottom) / 2),
  };
}

export function boundsOf(x: ArrayLike<number>, y: ArrayLike<number>) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (let i = 0; i < x.length; i++) {
    left = Math.min(left, x[i] as number);
    right = Math.max(right, x[i] as number);
    top = Math.min(top, y[i] as number);
    bottom = Math.max(bottom, y[i] as number);
  }
  return Number.isFinite(left)
    ? { left, top, right, bottom }
    : { left: 0, top: 0, right: 1, bottom: 1 };
}

export const sameViewport = (a: Viewport, b: Viewport): boolean =>
  a.k === b.k && a.x === b.x && a.y === b.y;

export const clampCamera = (c: Camera): Camera => ({
  pitch: clamp(c.pitch, 0, MAX_PITCH),
  yaw: clamp(c.yaw, -MAX_YAW, MAX_YAW),
});

/** One input to the view, as data, so each one can be tested alone. */
export type ViewInput =
  | { type: "zoom"; factor: number; at?: Point }
  | { type: "pan"; dx: number; dy: number }
  | { type: "fit" }
  | { type: "tilt"; dPitch: number; dYaw: number }
  | { type: "home" };

export interface KeyLike {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

/**
 * What a key does to the view, or null. Cmd or Ctrl with plus and minus zoom, Cmd 0 and 0 fit,
 * the arrows pan (Shift: further), Alt with the arrows tilts and turns, Home and H go back to
 * flat. The same moves a pointer makes, so every pointer action has a key.
 */
export function keyInput(e: KeyLike): ViewInput | null {
  const mod = Boolean(e.metaKey || e.ctrlKey);
  if (!e.altKey && (e.key === "+" || e.key === "=")) return { type: "zoom", factor: ZOOM_STEP };
  if (!e.altKey && (e.key === "-" || e.key === "_")) return { type: "zoom", factor: 1 / ZOOM_STEP };
  if (e.key === "0" && !e.altKey) return { type: "fit" };
  if ((e.key === "Home" || e.key.toLowerCase() === "h") && !mod && !e.altKey)
    return { type: "home" };
  const arrows: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };
  const arrow = arrows[e.key];
  if (!arrow || mod) return null;
  const [ax, ay] = arrow;
  if (e.altKey) return { type: "tilt", dPitch: -ay * 5 + 0, dYaw: ax * 5 + 0 };
  const step = e.shiftKey ? PAN_STEP * 4 : PAN_STEP;
  return { type: "pan", dx: -ax * step + 0, dy: -ay * step + 0 };
}

export interface ViewState {
  viewport: Viewport;
  camera: Camera;
}

/** The one place an input becomes a view. `fitted` is the viewport that shows the whole mesh. */
export function applyInput(
  s: ViewState,
  input: ViewInput,
  size: Size,
  fitted: Viewport,
): ViewState {
  switch (input.type) {
    case "zoom":
      return {
        ...s,
        viewport: zoomAbout(
          s.viewport,
          input.factor,
          input.at ?? { x: size.width / 2, y: size.height / 2 },
        ),
      };
    case "pan":
      return { ...s, viewport: panBy(s.viewport, input.dx, input.dy) };
    case "fit":
      return { ...s, viewport: fitted };
    case "tilt":
      return {
        ...s,
        camera: clampCamera({
          pitch: s.camera.pitch + input.dPitch,
          yaw: s.camera.yaw + input.dYaw,
        }),
      };
    case "home":
      return { ...s, camera: HOME };
  }
}

/** The pixel scale wheel input gives: a pinch or Cmd-scroll zooms about the pointer. */
export function wheelFactor(deltaY: number, deltaMode = 0): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(-px * 0.0022);
}
