/**
 * A deterministic layout, seeded by id and placed by references. It runs once, offline (the
 * script that folds the fixture, the generator of the synthetic context), and its result is
 * stored: the canvas never runs it, so nothing can move at run time.
 */

/** FNV-1a, so an id always gives the same number. */
export function hashOf(text: string, salt = 0): number {
  let h = (2166136261 ^ salt) >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** A seeded generator (mulberry32) giving numbers in [0, 1). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface LayoutOptions {
  width: number;
  height: number;
  iterations?: number;
}

/**
 * Places `ids` inside the world. Every id starts where its hash puts it; references pull their
 * two ends together, a grid keeps dots apart, and a weak pull to the middle keeps the cloud
 * together. The same input always gives the same output.
 */
export function layoutIds(
  ids: readonly string[],
  refs: readonly (readonly [number, number])[],
  { width, height, iterations = 260 }: LayoutOptions,
): { x: Float32Array; y: Float32Array } {
  const n = ids.length;
  const x = new Float32Array(n);
  const y = new Float32Array(n);
  ids.forEach((id, i) => {
    x[i] = ((hashOf(id, 1) % 10_000) / 10_000) * width;
    y[i] = ((hashOf(id, 2) % 10_000) / 10_000) * height;
  });
  const gap = Math.sqrt((width * height) / Math.max(n, 1)) * 0.9;
  const cell = gap * 1.6;
  const cols = Math.ceil(width / cell) + 4;
  const rows = Math.ceil(height / cell) + 4;
  const dx = new Float32Array(n);
  const dy = new Float32Array(n);
  for (let it = 0; it < iterations; it++) {
    const cool = 1 - it / iterations;
    dx.fill(0);
    dy.fill(0);
    const buckets = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const cx = Math.max(0, Math.floor((x[i] as number) / cell) + 2);
      const cy = Math.max(0, Math.floor((y[i] as number) / cell) + 2);
      const key = cy * cols + cx;
      const list = buckets.get(key);
      if (list) list.push(i);
      else buckets.set(key, [i]);
    }
    for (let i = 0; i < n; i++) {
      const cx = Math.max(0, Math.floor((x[i] as number) / cell) + 2);
      const cy = Math.max(0, Math.floor((y[i] as number) / cell) + 2);
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (cy + oy < 0 || cy + oy >= rows + 2) continue;
          const list = buckets.get((cy + oy) * cols + cx + ox);
          if (!list) continue;
          for (const j of list) {
            if (j <= i) continue;
            let ddx = (x[i] as number) - (x[j] as number);
            let ddy = (y[i] as number) - (y[j] as number);
            let d2 = ddx * ddx + ddy * ddy;
            if (d2 < 0.01) {
              ddx = (hashOf(ids[i] as string, 3) % 7) - 3 || 1;
              ddy = (hashOf(ids[j] as string, 4) % 7) - 3 || 1;
              d2 = ddx * ddx + ddy * ddy;
            }
            const d = Math.sqrt(d2);
            if (d >= cell) continue;
            const push = ((cell - d) / cell) * gap * 0.5;
            dx[i] = (dx[i] as number) + (ddx / d) * push;
            dy[i] = (dy[i] as number) + (ddy / d) * push;
            dx[j] = (dx[j] as number) - (ddx / d) * push;
            dy[j] = (dy[j] as number) - (ddy / d) * push;
          }
        }
      }
    }
    for (const [a, b] of refs) {
      const ddx = (x[b] as number) - (x[a] as number);
      const ddy = (y[b] as number) - (y[a] as number);
      const d = Math.hypot(ddx, ddy) || 1;
      const pull = (d - gap * 0.7) * 0.06;
      dx[a] = (dx[a] as number) + (ddx / d) * pull;
      dy[a] = (dy[a] as number) + (ddy / d) * pull;
      dx[b] = (dx[b] as number) - (ddx / d) * pull;
      dy[b] = (dy[b] as number) - (ddy / d) * pull;
    }
    const mx = width / 2;
    const my = height / 2;
    for (let i = 0; i < n; i++) {
      dx[i] = (dx[i] as number) + (mx - (x[i] as number)) * 0.004;
      dy[i] = (dy[i] as number) + (my - (y[i] as number)) * 0.004;
      const step = Math.min(gap, Math.hypot(dx[i] as number, dy[i] as number)) * cool;
      const len = Math.hypot(dx[i] as number, dy[i] as number) || 1;
      x[i] = Math.min(width, Math.max(0, (x[i] as number) + ((dx[i] as number) / len) * step));
      y[i] = Math.min(height, Math.max(0, (y[i] as number) + ((dy[i] as number) / len) * step));
    }
  }
  for (let i = 0; i < n; i++) {
    x[i] = Math.round((x[i] as number) * 10) / 10;
    y[i] = Math.round((y[i] as number) * 10) / 10;
  }
  return { x, y };
}
