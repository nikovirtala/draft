import fixtureJson from "../fixture.json";
import { type MapApp, mountMap } from "./app.ts";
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
  const app = mountMap(root, fixtureJson as unknown as Fixture, { keepFrame: true });
  window.__map = app;
  document.documentElement.dataset.ready = q.get("capture") ? "capture" : "ready";
}
