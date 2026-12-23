import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseColor } from "../src/tokens.ts";

/**
 * Every text and surface pair the Map preview adds. The words are at least 4.5:1 on their
 * surface, except the two pairs the design system names (`moved-strong` on `moved-fill` in a
 * chip, 4.0:1, and `moved-word` on `page`, 2.5:1, which the preview does not use).
 * `PRINT_CONTRAST=1 vitest run test/contrast.test.ts` prints the table for the pull request.
 */
const tokens = JSON.parse(
  readFileSync(new URL("../../../tokens.json", import.meta.url), "utf8"),
) as { color: { tokens: { name: string; value: string }[] } };
const value = (name: string): string =>
  (tokens.color.tokens.find((t) => t.name === name) as { value: string }).value;

const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (name: string) => {
  const [r, g, b] = parseColor(value(name));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
export const contrast = (fg: string, bg: string): number => {
  const [a, b] = [luminance(fg), luminance(bg)].sort((x, y) => y - x) as [number, number];
  return (a + 0.05) / (b + 0.05);
};

/** [what it is, words, surface, the floor it must reach] */
export const PAIRS: [string, string, string, number][] = [
  ["pill name", "ink", "raised", 4.5],
  ["list row name", "ink", "surface", 4.5],
  ["list row name, chosen", "ink", "moved-selected", 4.5],
  ["list row name, under the pointer", "ink", "moved-fill", 4.5],
  ["list summary, and what it was", "muted", "surface", 4.5],
  ["tooltip", "ink", "raised", 4.5],
  ["lens switch, not chosen", "muted", "surface", 4.5],
  ["lens switch, chosen", "ink", "moved-selected", 4.5],
  ["lens switch, under the pointer", "ink", "moved-fill", 4.5],
  ["tool buttons", "ink", "raised", 4.5],
  ["tool buttons, under the pointer", "ink", "moved-fill", 4.5],
  ["tilt and turn values", "muted", "raised", 4.5],
  ["day labels on the stack", "muted", "raised", 4.5],
  ["command mark", "ink", "raised", 4.5],
  ["time bar: the moment in words", "ink", "surface", 4.5],
  ["time bar: the axis", "muted", "surface", 4.5],
  ["Play", "ink", "moved-selected", 4.5],
  ["chip: moved (the named pair, 4.0:1 by choice)", "moved-strong", "moved-fill", 3.9],
  ["chip: done", "done-word", "done-fill", 4.5],
  ["chip: under way", "review-word", "review-fill", 4.5],
  ["chip: waits on you, failed", "waiting-word", "waiting-fill", 4.5],
  ["chip: not started (on a pill)", "muted", "raised", 4.5],
  ["chip: not started (on the list)", "muted", "surface", 4.5],
  ["legend", "muted", "page", 4.5],
];

describe("contrast", () => {
  it("holds for every pair the preview adds", () => {
    const rows = PAIRS.map(([what, fg, bg, floor]) => ({
      what,
      fg,
      bg,
      ratio: contrast(fg, bg),
      floor,
    }));
    if (process.env.PRINT_CONTRAST) {
      console.log("| Pair | Words | On | Ratio |\n| --- | --- | --- | --- |");
      for (const r of rows)
        console.log(`| ${r.what} | \`${r.fg}\` | \`${r.bg}\` | ${r.ratio.toFixed(1)}:1 |`);
    }
    for (const r of rows)
      expect(r.ratio, `${r.what}: ${r.fg} on ${r.bg}`).toBeGreaterThanOrEqual(r.floor);
  });
});
