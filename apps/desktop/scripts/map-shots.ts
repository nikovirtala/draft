/**
 * Renders the Map preview's named moments to PNGs at two widths, for CI's comparison with the
 * design: everything now, waiting on me, the trace of the cascade, a replay frame mid-cascade,
 * compare Monday to now, and the stack tilted at 45 degrees with the trace. Run it with
 * `pnpm --filter @nikovirtala/draft-desktop map:shots`. It builds the preview first and draws
 * with software WebGL, so the pictures do not depend on a GPU.
 */
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { buildPreview } from "./map-build.ts";

export const WIDTHS = [1000, 720] as const;

/** Each moment is a name and the preview's own address for it. */
export const MOMENTS: { name: string; query: string; what: string }[] = [
  { name: "everything-now", query: "", what: "Everything, now" },
  { name: "waiting-on-me", query: "lens=waiting", what: "Waiting on me" },
  {
    name: "trace-cascade",
    query: "lens=trace&chain=cascade&focus=lit",
    what: "The trace of the 23 November cascade",
  },
  {
    name: "replay-mid-cascade",
    query: "lens=trace&chain=cascade&focus=lit&at=2026-11-23T21:08:00%2B02:00",
    what: "A replay frame in the middle of the cascade (21:08, before the merge)",
  },
  {
    name: "compare-monday-now",
    query: "lens=compare&from=2026-11-23T00:00:00%2B02:00",
    what: "Compare Monday 23 November to now",
  },
  {
    name: "stack-45-trace",
    query: "lens=trace&chain=cascade&pitch=45&yaw=0",
    what: "The time stack tilted 45 degrees with the trace",
  },
];

export const GL_ARGS = [
  "--use-gl=angle",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
  "--ignore-gpu-blocklist",
];

const dir = fileURLToPath(new URL("../../../docs/design-system/components/Map/", import.meta.url));

if (import.meta.main) {
  await buildPreview();
  const out = `${dir}renders/`;
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ args: GL_ARGS });
  try {
    for (const width of WIDTHS) {
      const page = await browser.newPage({
        viewport: { width, height: 800 },
        deviceScaleFactor: 1,
      });
      for (const m of MOMENTS) {
        await page.goto(`file://${dir}preview.html?capture=1&${m.query}`);
        await page.waitForSelector("html[data-ready]");
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${out}${m.name}-${width}.png`, fullPage: true });
        console.log(`${m.name} at ${width}: ${m.what}`);
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
