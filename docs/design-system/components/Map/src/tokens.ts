/**
 * The one place the canvas gets its colours: the `:root` custom properties the design system's
 * tokens become (tokens.json, written once). Nothing else in the map's code writes a colour; a
 * test reads every source file and fails on one.
 */

export type Rgb = readonly [number, number, number];

/** The tokens the canvas draws with, and nothing else. */
export const CANVAS_TOKENS = [
  "page",
  "surface",
  "raised",
  "line",
  "line-strong",
  "edge",
  "ink",
  "muted",
  "moved-mark",
  "moved-fill",
  "done-mark",
  "review-mark",
  "waiting-mark",
  "idle-line",
  "loop-mark",
] as const;
export type CanvasToken = (typeof CANVAS_TOKENS)[number];
export type Tokens = Readonly<Record<CanvasToken, Rgb>>;

/** Reads a CSS colour written as hex or rgb() into 0..1 channels. */
export function parseColor(text: string): Rgb {
  const t = text.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(t);
  if (hex) {
    const h =
      (hex[1] as string).length === 3
        ? [...(hex[1] as string)].map((c) => c + c).join("")
        : (hex[1] as string);
    return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255) as unknown as Rgb;
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(t);
  if (rgb) {
    const [r, g, b] = (rgb[1] as string).split(/[ ,/]+/).map(Number);
    return [(r as number) / 255, (g as number) / 255, (b as number) / 255];
  }
  throw new Error(`not a colour the canvas can read: "${text}"`);
}

/** The CSS form of a channel triple, for the DOM parts that must match the canvas. */
export const cssOf = ([r, g, b]: Rgb): string =>
  `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`;

/** Reads the tokens from an element's computed style. Called once, at start. */
export function readTokens(
  el: Element,
  style: (el: Element) => CSSStyleDeclaration = getComputedStyle,
): Tokens {
  const css = style(el);
  const out = {} as Record<CanvasToken, Rgb>;
  for (const name of CANVAS_TOKENS) {
    const value = css.getPropertyValue(`--${name}`);
    if (!value.trim())
      throw new Error(`the custom property --${name} is not set: is the palette on the page?`);
    out[name] = parseColor(value);
  }
  return out;
}
