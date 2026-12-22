/**
 * Measures the Map preview in headless Chromium with software WebGL (SwiftShader, so the numbers
 * are a floor, never what a Mac's GPU does): frames per second while zooming, panning, replaying
 * and tilting, and milliseconds per frame while scrubbing a month, on the fixture and on a
 * synthetic context of 5,000 items. It also checks that no position moved. Run it with
 * `pnpm --filter @nikovirtala/draft-desktop map:measure`; it prints a Markdown table.
 */
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "@playwright/test";
import { buildPreview } from "./map-build.ts";
import { GL_ARGS } from "./map-shots.ts";

const dir = fileURLToPath(new URL("../../../docs/design-system/components/Map/", import.meta.url));

/** What the preview hands to a script as `window.__map`. */
interface Hook {
  canvas: { renderer: { getContext(): WebGL2RenderingContext } };
  input(input: unknown): void;
  setCamera(camera: { pitch: number; yaw: number }, animate: boolean): void;
  setMoment(t: number, final: boolean): void;
  state: { at: number };
  span: { from: number; to: number };
  checksum(): number;
}

interface Run {
  fps: number;
  worst: number;
  frames: number;
}

/** Runs `step` once for each animation frame, `frames` times, and times the frames. */
async function frames(page: Page, name: string, frames = 90): Promise<Run> {
  return await page.evaluate(
    async ([scenario, n]) => {
      const app = (window as unknown as { __map: Hook }).__map;
      const times: number[] = [];
      let last = performance.now();
      const done = new Promise<void>((resolve) => {
        let i = 0;
        const tick = () => {
          const t = performance.now();
          times.push(t - last);
          last = t;
          if (i >= (n as number)) return resolve();
          const k = i++ / (n as number);
          if (scenario === "zoom") {
            app.input({ type: "zoom", factor: i % 2 ? 1.06 : 1 / 1.06, at: { x: 300, y: 200 } });
          } else if (scenario === "pan") {
            app.input({ type: "pan", dx: Math.sin(k * 12) * 14, dy: Math.cos(k * 12) * 9 });
          } else if (scenario === "tilt") {
            app.setCamera(
              { pitch: 5 + 55 * Math.abs(Math.sin(k * 6)), yaw: 40 * Math.sin(k * 4) },
              false,
            );
          } else if (scenario === "replay") {
            app.setMoment(app.state.at + 86_400_000 * 0.12, false);
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      await done;
      const body = times.slice(2);
      const mean = body.reduce((a, b) => a + b, 0) / body.length;
      return { fps: 1000 / mean, worst: Math.max(...body), frames: body.length };
    },
    [name, frames] as const,
  );
}

/** Milliseconds for one scrubbed frame (fold, light, draw and finish) across a span. */
async function scrub(page: Page, steps = 120): Promise<number> {
  return await page.evaluate(async (n) => {
    const app = (window as unknown as { __map: Hook }).__map;
    const gl = app.canvas.renderer.getContext();
    const px = new Uint8Array(4);
    app.setMoment(0, false);
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      app.setMoment(app.span.from + ((app.span.to - app.span.from) * i) / n, false);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    }
    return (performance.now() - t0) / n;
  }, steps);
}

async function measure(label: string, query: string) {
  const browser = await chromium.launch({ args: GL_ARGS });
  const page = await browser.newPage({
    viewport: { width: 1000, height: 800 },
    deviceScaleFactor: 1,
  });
  await page.goto(`file://${dir}preview.html?capture=1&${query}`);
  await page.waitForSelector("html[data-ready]");
  const renderer = await page.evaluate(() => {
    const gl = (window as unknown as { __map: Hook }).__map.canvas.renderer.getContext();
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    return gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) as string;
  });
  const sum = () => page.evaluate(() => (window as unknown as { __map: Hook }).__map.checksum());
  const before = await sum();
  const zoom = await frames(page, "zoom");
  const pan = await frames(page, "pan");
  await page.evaluate(() => {
    const a = (window as unknown as { __map: Hook }).__map;
    a.setMoment(a.span.from + (a.span.to - a.span.from) * 0.1, true);
  });
  const replay = await frames(page, "replay", 60);
  await page.evaluate(() => (window as unknown as { __map: Hook }).__map.setMoment(1e15, true));
  const tilt = await frames(page, "tilt");
  const ms = await scrub(page);
  const moved = (await sum()) === before ? "no" : "YES";
  await browser.close();
  return {
    label,
    renderer,
    zoom: zoom.fps,
    pan: pan.fps,
    replay: replay.fps,
    tilt: tilt.fps,
    scrub: ms,
    moved,
  };
}

if (import.meta.main) {
  await buildPreview();
  const rows = [
    await measure("fixture (190 items)", ""),
    await measure("synthetic (5,000 items, 14 days)", "fixture=synthetic&items=5000"),
    await measure("synthetic (5,000 items, 31 days)", "fixture=synthetic&items=5000&days=31"),
  ];
  console.log(`Renderer: ${rows[0]?.renderer}\n`);
  console.log(
    "| Context | Zoom fps | Pan fps | Replay fps | Tilt fps | Scrub ms/frame | Positions moved |",
  );
  console.log("| --- | --- | --- | --- | --- | --- | --- |");
  for (const r of rows) {
    const n = (v: unknown) => (typeof v === "number" ? v.toFixed(1) : String(v));
    console.log(
      `| ${r.label} | ${n(r.zoom)} | ${n(r.pan)} | ${n(r.replay)} | ${n(r.tilt)} | ${n(r.scrub)} | ${r.moved} |`,
    );
  }
}
