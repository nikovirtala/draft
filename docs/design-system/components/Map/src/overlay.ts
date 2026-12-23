/**
 * Where a pill sits beside its dot. Pills are DOM elements over the canvas (the chips the other
 * previews draw), so the canvas never draws text. This is the pure part: given the pixel
 * position of each dot and the size of each pill, it picks a side for each so that no two pills
 * overlap and none leaves the canvas, and nothing but the pill moves: the dot stays where it is.
 */

export interface Anchor {
  /** The dot, in CSS pixels on the canvas. */
  x: number;
  y: number;
  /** The pill's size. */
  w: number;
  h: number;
}
export interface Placed {
  /** The pill's top left corner. */
  left: number;
  top: number;
  /** The point of the pill the hairline to the dot ends at. */
  tx: number;
  ty: number;
}
interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
}

const overlaps = (a: Box, b: Box, pad = 3): boolean =>
  a.l < b.r + pad && a.r + pad > b.l && a.t < b.b + pad && a.b + pad > b.t;

/**
 * Candidates: right of the dot first, then left; for each, rows above and below the dot's own,
 * nearest first, then further out. The first that fits wins; if none does, the cheapest.
 */
export function placePills(
  anchors: readonly Anchor[],
  bounds: { width: number; height: number },
  others: Box[] = [],
): Placed[] {
  const taken: Box[] = [...others];
  const out: Placed[] = [];
  for (const a of anchors) {
    let best = null as { box: Box; cost: number; tx: number; ty: number } | null;
    search: for (const reach of [12, 30, 60, 110]) {
      for (let row = 0; row <= 8; row++) {
        for (const dir of row === 0 ? [0] : [-1, 1]) {
          for (const sx of [1, -1]) {
            const l = sx > 0 ? a.x + reach : a.x - reach - a.w;
            const t = a.y - a.h / 2 - 8 + dir * row * (a.h + 4);
            const box: Box = { l, t, r: l + a.w, b: t + a.h };
            const outside =
              Math.max(0, -box.l) +
              Math.max(0, box.r - bounds.width) +
              Math.max(0, -box.t) +
              Math.max(0, box.b - bounds.height);
            const hits = taken.filter((o) => overlaps(box, o)).length;
            const cost = outside * 10 + hits * 1000 + reach + row * 3;
            if (!best || cost < best.cost)
              best = { box, cost, tx: sx > 0 ? box.l : box.r, ty: (box.t + box.b) / 2 };
            if (cost < 100) break search;
          }
        }
      }
    }
    const b = best as NonNullable<typeof best>;
    // Whatever it overlapped, a pill never leaves the canvas.
    const w = b.box.r - b.box.l;
    const h = b.box.b - b.box.t;
    const l = Math.max(0, Math.min(bounds.width - w, b.box.l));
    const t = Math.max(0, Math.min(bounds.height - h, b.box.t));
    const box: Box = { l, t, r: l + w, b: t + h };
    taken.push(box);
    out.push({ left: l, top: t, tx: b.tx === b.box.l ? l : l + w, ty: t + h / 2 });
  }
  return out;
}
