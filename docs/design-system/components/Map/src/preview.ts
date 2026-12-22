import fixtureJson from "../fixture.json";
import { type ChainId, type MapApp, mountMap } from "./app.ts";
import type { LensId } from "./lenses.ts";
import { generateContext } from "./synthetic.ts";
import type { Fixture } from "./types.ts";

/** The preview page's entry: reads the page's options, mounts the map and hands it to scripts. */
declare global {
  interface Window {
    __map?: MapApp;
  }
}

const root = document.getElementById("map-root");
if (root) {
  const q = new URLSearchParams(location.search);
  const lens = q.get("lens") as LensId | null;
  const kind = q.get("kind");
  const when = (v: string | null) => (v ? Date.parse(v) : undefined);
  const at = when(q.get("at"));
  const from = when(q.get("from"));
  const chain = q.get("chain") as ChainId | null;
  const fixture =
    q.get("fixture") === "synthetic"
      ? generateContext({
          items: Number(q.get("items") ?? 5000),
          days: Number(q.get("days") ?? 14),
          seed: Number(q.get("seed") ?? 1),
        })
      : (fixtureJson as unknown as Fixture);
  const app = mountMap(root, fixture, {
    keepFrame: true,
    initial: {
      ...(lens ? { lens } : {}),
      ...(kind ? { kind: Number(kind) } : {}),
      ...(chain ? { chain } : {}),
      ...(at ? { at } : {}),
      ...(q.get("pitch") ? { pitch: Number(q.get("pitch")) } : {}),
      ...(q.get("yaw") ? { yaw: Number(q.get("yaw")) } : {}),
      ...(from ? { from } : {}),
    },
  });
  app.changed();
  if (q.get("focus") === "lit") app.fitLit();
  window.__map = app;
  document.documentElement.dataset.ready = q.get("capture") ? "capture" : "ready";
}
