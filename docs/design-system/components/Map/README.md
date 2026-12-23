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

## The time bar

A strip under the canvas on `surface`: how much happened when as `edge` ticks, now at the right, the chosen moment a `moved-mark` line with its time in words, a span a `moved-fill` band. It is a slider that says its moment in words (`aria-valuetext`). Keys on it: the arrows move one event (Shift: ten), Page Up and Page Down one day, Home and End the first moment and now, Space plays and pauses (also on the canvas). **Now** goes back to live. Play is the one primary button.

- **Replay** folds the log up to the moment: dots appear and recolour at their places, none moves. The speeds are 1x, 10x and 100x of the log's own time compressed (300 log seconds for each second at 1x), so a week plays in about 20 s at 100x. Each causal step runs a `moved-mark` pulse along its edge, fading over 1.2 s. The mesh at a moment is folded from the nearest cached snapshot (a keyframe every 256 events); the fixture also keeps the mesh after every event, and a test checks the two against each other.
- **Compare** takes a second moment (the handle on the strip; the default is the start of Monday 23 November) and lights what is new, what moved and what closed between the two. A dot that changed has a ring in its earlier state's colour, and its row in the list says what it was.
- **Reduced motion.** `prefersReducedMotion` asks `matchMedia('(prefers-reduced-motion: reduce)')`, the one question every animation asks. Under it replay steps from event to event and a pulse is a 300 ms highlight of the whole edge. `src/motion.ts` is the only file that asks for an animation frame; a test fails otherwise.
- A frame is drawn only when something changed.

## The time stack

Tilt the same canvas (the Tilt and Turn sliders, or Alt with the arrow keys) and history stacks above the mesh: the floor is the oldest day, now is on top, each day a hairline plane in `line`. A lit item is a 1.5px line through the layers in its state's `*-mark` on each day; a trace is a `moved-mark` thread climbing through them; unlit items stay on the floor at 25%. Only what the lens lights stands, so the stack is never a forest: under everything, that is what moved or waits on you. The camera tilts from 0 to 70° and turns about the vertical axis within ±60°. Home and H (or the Home button) go back to flat; there is no free flight. Shift-drag orbits within the same limits.

Each day's mesh is its own input (`days` in the fixture), not computed by the canvas: the stack takes the days before the chosen moment and puts the moment itself on top. The span is the last 14 days by default (`STACK_DAYS`, spec open question 15); the fixture's log spans 9 days (20 to 29 November), so it shows 10 layers. Under reduced motion the tilt jumps; otherwise it glides for 420 ms. Tilting and turning are announced.

## Renders and measurements

`pnpm --filter @nikovirtala/draft-desktop map:shots` renders the named moments to `renders/` at 1000 and 720 wide with software WebGL, for CI's comparison: everything now, waiting on me, the trace of the cascade, a replay frame mid-cascade (21:08 on 23 November, before the merge), compare Monday to now, and the stack tilted 45° with the trace. The fonts and glyphs are the machine's own, so a render made on a Mac differs from the committed one in type, not in layout.

`pnpm --filter @nikovirtala/draft-desktop map:measure` opens the preview on the fixture and on a synthetic context of 5,000 items (`?fixture=synthetic&items=5000&days=14`), and prints the frame rate while zooming, panning, replaying and tilting, and the milliseconds for one scrubbed frame across the span. It also checks that the positions' checksum is the same afterwards. Software rendering gives a floor, never a Mac's GPU.
