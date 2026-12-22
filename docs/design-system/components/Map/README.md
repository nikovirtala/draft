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

## Lenses

A lens lights the dots that answer it at full strength whatever their state, fades the rest to 25% of their own strength and lifts the lit items that moved or wait on you into pills (at most 7). Nothing is removed and nothing moves. Under a lens, lit neighbours are joined by `edge` lines at 0.75px; under everything there are none.

Each lens is a pure function from a snapshot to the lit set (`src/lenses.ts`), so the app reuses them as they are:

- **Everything**, **Waiting on me** (a failure waits too), **Moving**, **Open loops**.
- **One kind**, with a second switch for the kind.
- **What rests on it**: what refers to the chosen item, then to those, each hop fainter. Without a chosen item it takes the most referred to.
- **Why it moved**: the chain of one event, back to its root and forward to its last effect. Its dots are lit, a `moved-mark` arrow, 1.6px, runs along each recorded cause, and each dot has a pill with its name and the state its event gave it. A command is a cause, not an item: it is the small `›` mark on the arrow it caused (on the dot, when it has no earlier event). Two chains of 23 November are on the second switch. Full cards stay in the [Chain](../Chain/README.md) preview.

The list beside the canvas holds what the lens lights in reading order (top to bottom in bands, then left to right), each row a button that chooses its item. Changing the lens is announced in a live region.

On the canvas, `L` (or the Lit button) zooms to what is lit. That is the person's action; a lens never moves the view.
