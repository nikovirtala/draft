# Map

The map that runs: draft's own work as one mesh of dots on a WebGL canvas, which zooms continuously about the pointer, pans and fits; a list beside it says in words what the canvas shows. It follows the rules of the static [Graph](../Graph/README.md) preview (the light, the pills, the marks, the cap of 7 pills, one 4px dot) and never makes a second set.

Open it after building the script:

```sh
pnpm --filter @nikovirtala/draft-desktop map:build
open docs/design-system/components/Map/preview.html
```

The build writes `dist/map.js` (three.js and the preview's code, one file, so the page opens from the file system and works offline) and `dist/tokens.css` (the palette as custom properties). Neither is committed.

## The data

`fixture.json` is folded from draft's own records by `pnpm --filter @nikovirtala/draft-desktop map:fixture`: the issue and decision event logs (`docs/issues`, `docs/adr`), this repository's commits up to `d839547` grouped into changes (commits less than 45 minutes apart) and sessions, and the two chains of the evening of 23 November from the [CausalTrace](../CausalTrace/README.md) preview, the cascade and the lost notes. Nothing personal is kept: no author, no e-mail, no actor. Each item sits where a seeded layout, run to rest once in the script, put it; the canvas never lays anything out. The fixture holds the mesh after every event and at the end of each day.

## Rules the canvas keeps

- **Colour comes from the tokens.** `readTokens` reads the `:root` custom properties once; a test fails on a literal colour in the preview's code.
- **Nothing moves.** The positions are written once, when the mesh is set. The zoom, the pan, the lens, the moment and the tilt change a viewport, a colour or a strength, never a position.
- **One dot.** 4px for every state, in its state's `*-mark`: full strength for moved, waiting and under way, 40% for settled and not started.
- **Pills** are DOM chips beside their dots, joined by a `line-strong` hairline, at most 7.

## Keys

Every pointer action has a key. On the canvas: the arrow keys pan (Shift: further), `+` and `-` zoom, `0` fits.
