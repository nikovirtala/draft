/**
 * The map's only motion: replay, the causal pulse and the tilt into the stack. Each asks one
 * question first, `prefersReducedMotion`, and under reduced motion replay steps from event to
 * event, a pulse is a 300 ms highlight and the tilt jumps. Nothing else in the map calls
 * `requestAnimationFrame` (a test reads the sources and fails on one that does), and a frame is
 * drawn only when something changed.
 */

export const PULSE_MS = 1200;
export const PULSE_REDUCED_MS = 300;
export const TILT_MS = 420;

/** Whether the person asked for less motion. The one function every animation asks. */
export function prefersReducedMotion(
  win: { matchMedia?: (query: string) => { matches: boolean } } | undefined = typeof window ===
  "undefined"
    ? undefined
    : window,
): boolean {
  if (!win?.matchMedia) return false;
  return win.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export interface Clock {
  now(): number;
  request(cb: (t: number) => void): number;
  cancel(id: number): void;
}

export const browserClock: Clock = {
  now: () => performance.now(),
  request: (cb) => requestAnimationFrame(cb),
  cancel: (id) => cancelAnimationFrame(id),
};

const ease = (t: number) => t * t * (3 - 2 * t);

/**
 * Moves a number from one value to another. Under reduced motion it arrives at once. Returns a
 * function that stops it.
 */
export function glide(
  from: number,
  to: number,
  onValue: (v: number) => void,
  { reduced = prefersReducedMotion(), ms = TILT_MS, clock = browserClock } = {},
): () => void {
  if (reduced || from === to || ms <= 0) {
    onValue(to);
    return () => {};
  }
  const start = clock.now();
  let id = 0;
  const tick = (t: number) => {
    const p = Math.min(1, (t - start) / ms);
    onValue(from + (to - from) * ease(p));
    if (p < 1) id = clock.request(tick);
  };
  id = clock.request(tick);
  return () => clock.cancel(id);
}

/** A pulse along one causal edge. `progress` runs 0..1 and `alpha` fades from 1 to 0. */
export interface Pulse {
  from: number;
  to: number;
  born: number;
  reduced: boolean;
}

export function pulseState(p: Pulse, now: number): { progress: number; alpha: number } | null {
  const life = p.reduced ? PULSE_REDUCED_MS : PULSE_MS;
  const age = now - p.born;
  if (age < 0 || age >= life) return null;
  if (p.reduced) return { progress: 1, alpha: 1 };
  const x = age / life;
  return { progress: Math.min(1, x * 2.2), alpha: 1 - x };
}

/** The log's own time, compressed: 1x plays a week in about 2,000 s, so 100x plays it in 20 s. */
export const LOG_SECONDS_PER_SECOND_AT_1X = 300;
export const SPEEDS = [1, 10, 100] as const;
export type Speed = (typeof SPEEDS)[number];

/** How far the log's clock moves in `dtMs` of real time, at a speed. */
export const logAdvance = (dtMs: number, speed: Speed): number =>
  dtMs * LOG_SECONDS_PER_SECOND_AT_1X * speed;

/** Under reduced motion replay holds each event for this long, shorter at a higher speed. */
export const stepHold = (speed: Speed): number => (speed === 1 ? 900 : speed === 10 ? 400 : 150);
