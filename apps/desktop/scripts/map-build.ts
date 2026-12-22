/**
 * Builds the interactive Map preview: the script (three.js and the preview's own code, one file
 * that opens from the file system, offline) and the tokens as custom properties, into
 * docs/design-system/components/Map/dist (not committed). Run it with
 * `pnpm --filter @nikovirtala/draft-desktop map:build`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build as viteBuild } from "vite";
import { rootBlock } from "../src/shared/palette.ts";

const dir = fileURLToPath(new URL("../../../docs/design-system/components/Map/", import.meta.url));
export async function buildPreview(): Promise<void> {
  mkdirSync(`${dir}dist`, { recursive: true });
  writeFileSync(`${dir}dist/tokens.css`, `:root {\n${rootBlock()}\n}\n`);
  await viteBuild({
    root: dir,
    logLevel: "warn",
    configFile: false,
    build: {
      outDir: "dist",
      emptyOutDir: false,
      minify: true,
      sourcemap: false,
      target: "es2022",
      lib: {
        entry: "src/preview.ts",
        formats: ["iife"],
        name: "DraftMap",
        fileName: () => "map.js",
      },
    },
  });
  console.log(`built ${dir}dist/map.js`);
}

if (import.meta.main) await buildPreview();
