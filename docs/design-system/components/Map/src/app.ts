import { MapCanvas, type StackInput } from "./canvas.ts";
import { buildKeyframes, countAt, foldAll, foldFrom, unpack } from "./fold.ts";
import {
  describe,
  LENSES,
  type LensId,
  lens,
  listOf,
  pillsOf,
  standing,
  traceOf,
  wordsOf,
} from "./lenses.ts";
import {
  browserClock,
  type Clock,
  glide,
  logAdvance,
  type Pulse,
  prefersReducedMotion,
  pulseState,
  type Speed,
  stepHold,
} from "./motion.ts";
import { type Placed, placePills } from "./overlay.ts";
import { dayWords, momentWords, mountTimeBar, startOfDay } from "./timebar.ts";
import { readTokens, type Tokens } from "./tokens.ts";
import {
  type Fixture,
  KINDS,
  type Lit,
  type Mesh,
  meshOf,
  type Snapshot,
  STATE_WORDS,
  type Trace,
} from "./types.ts";
import {
  applyInput,
  boundsOf,
  type Camera,
  clampCamera,
  fitBounds,
  HOME,
  keyInput,
  type Point,
  type ViewInput,
  type Viewport,
  type ViewState,
  wheelFactor,
} from "./view.ts";

/**
 * The preview's page: one canvas, the pills over it, the list beside it and a live region. All
 * the drawing is `canvas.ts`; all the state is here. The state of a view is the lens, the moment,
 * the viewport and the camera, and none of them can move a dot.
 */

const KIND_MARK: Record<string, string> = {
  decision: "k-diamond",
  issue: "k-ring",
  "pull request": "k-square",
  session: "k-session",
  signal: "k-pulse",
  thread: "k-bubble",
};
const CHIP_CLASS = ["idle", "idle", "moved", "review", "waiting", "done", "failed"];

const MARKS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<symbol id="k-diamond" viewBox="0 0 10 10"><path d="M5 1L9 5L5 9L1 5z"/></symbol>
<symbol id="k-ring" viewBox="0 0 10 10"><circle cx="5" cy="5" r="3.6"/></symbol>
<symbol id="k-square" viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" rx="1.5"/></symbol>
<symbol id="k-session" viewBox="0 0 10 10"><rect x="1" y="2" width="8" height="6" rx="1.5"/><path d="M3.2 4L4.8 5L3.2 6"/></symbol>
<symbol id="k-pulse" viewBox="0 0 10 10"><path d="M1 5H3L4 2L6 8L7 5H9"/></symbol>
<symbol id="k-bubble" viewBox="0 0 10 10"><path d="M1.5 2H8.5V6.5H5L3 8.5V6.5H1.5z"/></symbol>
</defs></svg>`;

export type ChainId = "cascade" | "lost";
/** The events the two chains of 23 November end in, by what they say. */
export const CHAINS: { id: ChainId; label: string; ends: string }[] = [
  { id: "cascade", label: "A cascade: #50 merged to the issue closed", ends: "issue closed" },
  { id: "lost", label: "An open end: 3 notes lost", ends: "3 lost" },
];

export interface AppOptions {
  /** Whether the time bar is there, so the compare lens can be offered. */
  time?: boolean;
  clock?: Clock;
  initial?: {
    pitch?: number;
    yaw?: number;
    lens?: LensId;
    kind?: number;
    chain?: ChainId;
    selected?: number;
    at?: number;
    from?: number;
  };
  /** Keep the drawn frame so a screenshot of the page shows the canvas. */
  keepFrame?: boolean;
  tokens?: Tokens;
}

export interface MapApp {
  readonly canvas: MapCanvas;
  readonly mesh: Mesh;
  /** The positions' checksum: the same before and after any lens, moment or tilt. */
  checksum(): number;
  refresh(): void;
  state: AppState;
  setLens(id: LensId): void;
  /** Zoom to what the lens lights. */
  fitLit(): void;
  setMoment(t: number, final: boolean): void;
  setFrom(t: number, final: boolean): void;
  togglePlay(): void;
  /** Tilt and turn, in degrees, with a glide (a jump under reduced motion). */
  setCamera(camera: Camera, animate: boolean): void;
  /** A view input as a pointer or a key makes it: zoom, pan, fit, tilt, home. */
  input(input: ViewInput): void;
  /** The log's first and last moment. */
  span: { from: number; to: number };
  /** The lens, the kind or the chain was set on the state: redraw and say it. */
  changed(): void;
}

export interface AppState {
  lens: LensId;
  /** The kind the kind lens lights: an index into `KINDS`. */
  kind: number;
  /** Which chain the trace lens follows. */
  chain: ChainId;
  /** The moment shown, in milliseconds; the span's end is now (live). */
  at: number;
  /** Compare: the earlier moment. */
  from: number;
  playing: boolean;
  speed: Speed;
  view: ViewState;
  selected: number | undefined;
  hover: number;
  snapshot: Snapshot;
  lit: Lit;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = "",
  text = "",
  parent?: Element,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  parent?.append(e);
  return e;
}

export function mountMap(root: HTMLElement, fx: Fixture, opts: AppOptions = {}): MapApp {
  const mesh = meshOf(fx);
  const tokens = opts.tokens ?? readTokens(document.documentElement);
  root.innerHTML = `${MARKS}
<div class="map-top" data-slot="top"></div>
<div class="map-main">
  <div class="map-stage" data-slot="stage">
    <canvas class="map-canvas" tabindex="0" role="application" aria-label="The map: one mesh of dots. Arrow keys pan, plus and minus zoom, 0 fits, L zooms to what is lit."></canvas>
    <svg class="map-leaders" aria-hidden="true"></svg>
    <div class="map-pills"></div>
    <div class="map-tip" role="presentation" hidden></div>
    <div class="map-tools" role="group" aria-label="View"></div>
  </div>
  <aside class="map-list" aria-label="What is lit, in reading order">
    <p class="map-summary" aria-live="polite"></p>
    <ul class="map-rows"></ul>
  </aside>
</div>
<div class="map-under" data-slot="under"></div>
<div class="map-legend" data-slot="legend"></div>
<p class="map-announce" role="status" aria-live="polite"></p>`;
  const stage = root.querySelector<HTMLElement>(".map-stage") as HTMLElement;
  const canvasEl = stage.querySelector<HTMLCanvasElement>("canvas") as HTMLCanvasElement;
  const leaders = stage.querySelector<SVGSVGElement>(".map-leaders") as SVGSVGElement;
  const pillBox = stage.querySelector<HTMLElement>(".map-pills") as HTMLElement;
  const tip = stage.querySelector<HTMLElement>(".map-tip") as HTMLElement;
  const tools = stage.querySelector<HTMLElement>(".map-tools") as HTMLElement;
  const rowsEl = root.querySelector<HTMLElement>(".map-rows") as HTMLElement;
  const summary = root.querySelector<HTMLElement>(".map-summary") as HTMLElement;
  const announce = root.querySelector<HTMLElement>(".map-announce") as HTMLElement;

  const canvas = new MapCanvas(canvasEl, tokens, { keepFrame: opts.keepFrame ?? true });
  canvas.setMesh(mesh);

  const state: AppState = {
    lens: opts.initial?.lens ?? "everything",
    kind: opts.initial?.kind ?? 2,
    chain: opts.initial?.chain ?? "cascade",
    at: opts.initial?.at ?? fx.span.to,
    from: opts.initial?.from ?? startOfDay(Date.UTC(2026, 10, 23, 12), fx.utcOffsetMinutes),
    playing: false,
    speed: 100,
    view: {
      viewport: { k: 1, x: 0, y: 0 },
      camera: clampCamera({ pitch: opts.initial?.pitch ?? 0, yaw: opts.initial?.yaw ?? 0 }),
    },
    selected: opts.initial?.selected,
    hover: -1,
    snapshot: foldAll(fx.events, mesh.n, countAt(fx.events, opts.initial?.at ?? fx.span.to)),
    lit: { all: true, strength: new Float32Array(mesh.n) },
  };
  const keys = buildKeyframes(fx.events, mesh.n);
  const withTime = opts.time ?? true;
  const clock = opts.clock ?? browserClock;
  let before = foldFrom(keys, fx.events, countAt(fx.events, state.from));
  let size = { width: 640, height: 420 };
  let fitted: Viewport = state.view.viewport;
  let userMoved = false;

  const bounds = boundsOf(mesh.x, mesh.y);
  const compute = () => {
    fitted = fitBounds(bounds, size);
    if (!userMoved) state.view = { ...state.view, viewport: fitted };
  };

  // ------------------------------------------------------------------------------ the lens
  const chainEvent = (id: ChainId): number => {
    const ends = (CHAINS.find((c) => c.id === id) as (typeof CHAINS)[number]).ends;
    const at = fx.events.findIndex((e) => e.label === ends);
    // A context without the two chains (the synthetic one) follows its last recorded cause.
    return at >= 0 ? at : fx.events.findLastIndex((e) => e.causes.length > 0);
  };
  let trace: Trace | undefined;
  /** The item a lens that needs one asks about: the chosen one, else the most referred to. */
  const referrers = new Uint32Array(mesh.n);
  for (let r = 1; r < mesh.refs.length; r += 2)
    referrers[mesh.refs[r] as number] = (referrers[mesh.refs[r] as number] as number) + 1;
  const mostReferred = referrers.reduce(
    (best, n, i) => (n > (referrers[best] as number) ? i : best),
    0,
  );
  const subject = (): number | undefined => state.selected ?? mostReferred;
  const light = () => {
    trace = state.lens === "trace" ? traceOf(fx.events, chainEvent(state.chain)) : undefined;
    const selected = state.lens === "rests" ? subject() : undefined;
    state.lit = lens(state.lens, {
      mesh,
      snapshot: state.snapshot,
      kind: state.kind,
      ...(selected === undefined ? {} : { selected }),
      ...(trace ? { trace } : {}),
      ...(state.lens === "compare" ? { before } : {}),
    });
  };
  /** The trace as the moment shows it: an arrow is there once its effect has happened. */
  const shownTrace = (): Trace | undefined =>
    trace
      ? { ...trace, arrows: trace.arrows.filter((a) => a.event < state.snapshot.events) }
      : undefined;
  /** The faint lines between lit neighbours: none under everything. */
  const edgePairs = (): Uint32Array => {
    if (state.lit.all) return new Uint32Array(0);
    const out: number[] = [];
    for (let r = 0; r < mesh.refs.length; r += 2) {
      const a = mesh.refs[r] as number;
      const b = mesh.refs[r + 1] as number;
      if ((state.lit.strength[a] as number) > 0 && (state.lit.strength[b] as number) > 0)
        out.push(a, b);
    }
    return Uint32Array.from(out);
  };

  let tiltBox: HTMLElement | undefined;
  // -------------------------------------------------------------------------------- pills
  const mark = (kind: number): string =>
    `<svg class="kmark" width="10" height="10" aria-hidden="true"><use href="#${KIND_MARK[KINDS[kind] as string]}"/></svg>`;
  /** An open loop is a dashed ring a 4px dot has no room for: the pill that names it carries it. */
  const loopRing = (i: number): string =>
    state.snapshot.loop[i]
      ? '<svg class="loopring" width="12" height="12" aria-hidden="true"><circle cx="6" cy="6" r="4.8"/></svg>'
      : "";
  const chip = (st: number): string =>
    `<span class="chip ${CHIP_CLASS[st]}">${STATE_WORDS[st]}</span>`;
  /** The state a pill names: in a trace, the state the chain's own event gave the item. */
  const stateIn = (i: number): number => {
    if (!trace) return state.snapshot.state[i] as number;
    const e = [...trace.events]
      .reverse()
      .find((x) => x < state.snapshot.events && (fx.events[x] as { item: number }).item === i);
    return e === undefined
      ? (state.snapshot.state[i] as number)
      : (fx.events[e] as { state: number }).state;
  };

  const drawOverlay = () => {
    const items = pillsOf(mesh, state.snapshot, state.lit, 7, trace);
    pillBox.replaceChildren();
    leaders.replaceChildren();
    const dayBoxes = drawDays();
    leaders.setAttribute("width", String(size.width));
    leaders.setAttribute("height", String(size.height));
    const nodes = items.map((i) => {
      const p = el("div", "pill", "", pillBox);
      p.innerHTML = `${loopRing(i)}${mark(mesh.kind[i] as number)}<span class="pname"></span>${chip(stateIn(i))}`;
      (p.querySelector(".pname") as HTMLElement).textContent = mesh.names[i] as string;
      p.dataset.item = String(i);
      p.style.maxWidth = "260px";
      return p;
    });
    const anchors = items.map((i, n) => {
      const at = canvas.project(i) ?? { x: -999, y: -999, visible: false };
      const node = nodes[n] as HTMLElement;
      return { x: at.x, y: at.y, w: node.offsetWidth, h: node.offsetHeight, visible: at.visible };
    });
    const shown = anchors.map(
      (a) => a.visible && a.x > -4 && a.x < size.width + 4 && a.y > -4 && a.y < size.height + 4,
    );
    const t = tools.getBoundingClientRect();
    const s = stage.getBoundingClientRect();
    const toolBox = {
      l: t.left - s.left - 4,
      t: t.top - s.top - 4,
      r: t.right - s.left + 4,
      b: t.bottom - s.top + 4,
    };
    const box = (e: HTMLElement) => {
      const r = e.getBoundingClientRect();
      return {
        l: r.left - s.left - 4,
        t: r.top - s.top - 4,
        r: r.right - s.left + 4,
        b: r.bottom - s.top + 4,
      };
    };
    const placed: Placed[] = placePills(
      anchors.filter((_, n) => shown[n]),
      size,
      [toolBox, ...(tiltBox ? [box(tiltBox)] : []), ...dayBoxes],
    );
    let p = 0;
    anchors.forEach((a, n) => {
      const node = nodes[n] as HTMLElement;
      if (!shown[n]) {
        node.hidden = true;
        return;
      }
      const at = placed[p++] as Placed;
      node.style.left = `${at.left}px`;
      node.style.top = `${at.top}px`;
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", String(a.x));
      line.setAttribute("y1", String(a.y));
      line.setAttribute("x2", String(at.tx));
      line.setAttribute("y2", String(at.ty));
      line.setAttribute("class", "leader");
      leaders.append(line);
    });
    // A command is a cause, not an item: a small mark on the arrow it caused.
    for (const arrow of shownTrace()?.arrows ?? []) {
      if (!arrow.command) continue;
      const to = canvas.project(arrow.to);
      const from = arrow.from < 0 ? null : canvas.project(arrow.from);
      if (!to) continue;
      const x = from ? (from.x + to.x) / 2 : to.x - 13;
      const y = from ? (from.y + to.y) / 2 : to.y - 7;
      const m = el("span", "cmd", "›", pillBox);
      m.style.left = `${x - 8}px`;
      m.style.top = `${y - 8}px`;
      m.title = arrow.command;
      m.setAttribute("role", "img");
      m.setAttribute("aria-label", `command: ${arrow.command.replace("› ", "")}`);
    }
  };

  // --------------------------------------------------------------------------------- the list
  const ROW_CAP = 200;
  const drawList = () => {
    const rows = listOf(
      mesh,
      state.snapshot,
      state.lit,
      state.lens === "compare" ? before : undefined,
    );
    const cmds = (shownTrace()?.arrows ?? [])
      .filter((a) => a.command)
      .map((a) => a.command as string);
    summary.textContent = `${rows.length} of ${mesh.n} items lit${cmds.length ? `; commands on the way: ${[...new Set(cmds)].join(", ")}` : ""}`;
    rowsEl.replaceChildren();
    for (const r of rows.slice(0, ROW_CAP)) {
      const li = el("li", "", "", rowsEl);
      const b = el("button", "row", "", li);
      b.type = "button";
      b.dataset.item = String(r.index);
      b.innerHTML = `${loopRing(r.index)}${mark(mesh.kind[r.index] as number)}<span class="rname"></span>${chip(stateIn(r.index))}`;
      (b.querySelector(".rname") as HTMLElement).textContent = r.name;
      b.title = `${r.name}: ${wordsOf(r.state, r.loop)}`;
      if (r.was !== undefined) {
        const was = el("span", "was", `was ${STATE_WORDS[r.was]}`, b);
        was.setAttribute("aria-hidden", "true");
        b.setAttribute(
          "aria-label",
          `${r.name}: was ${STATE_WORDS[r.was]}, now ${STATE_WORDS[r.state]}`,
        );
      }
      b.setAttribute("aria-pressed", state.selected === r.index ? "true" : "false");
    }
    if (rows.length > ROW_CAP) {
      const li = el("li", "more", `and ${rows.length - ROW_CAP} more`, rowsEl);
      li.setAttribute("aria-hidden", "true");
    }
  };

  // ---------------------------------------------------------------------------------- redraw
  const redrawDots = () => {
    light();
    canvas.setDots({
      snapshot: state.snapshot,
      lit: state.lit,
      ...(state.selected === undefined ? {} : { selected: state.selected }),
    });
    canvas.setLines({
      edges: edgePairs(),
      ...(trace ? { trace: shownTrace() as Trace } : {}),
      pulses: livePulses(),
    });
    stackDirty = true;
    syncStack(!state.playing);
  };
  const redrawView = () => {
    canvas.setView(state.view.viewport, state.view.camera);
    canvas.render();
    drawOverlay();
  };
  const refresh = () => {
    redrawDots();
    redrawView();
    drawList();
  };

  // ------------------------------------------------------------------------ zoom, pan, fit
  const say = (text: string) => {
    announce.textContent = text;
  };
  const input = (i: Parameters<typeof applyInput>[1]) => {
    if (i.type === "tilt" || i.type === "home") {
      setCamera(applyInput(state.view, i, size, fitted).camera, true);
      return;
    }
    state.view = applyInput(state.view, i, size, fitted);
    userMoved = i.type !== "fit";
    redrawView();
  };

  const toolButton = (label: string, text: string, run: () => void) => {
    const b = el("button", "tool", text, tools);
    b.type = "button";
    b.setAttribute("aria-label", label);
    b.title = label;
    b.addEventListener("click", run);
    return b;
  };
  toolButton("Zoom in", "+", () => input({ type: "zoom", factor: 1.25 }));
  toolButton("Zoom out", "−", () => input({ type: "zoom", factor: 1 / 1.25 }));
  toolButton("Fit the whole mesh", "Fit", () => input({ type: "fit" }));
  /** Brings what the lens lights into view. An action of the person's, never a side effect. */
  const fitLit = () => {
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < mesh.n; i++) {
      if ((state.lit.strength[i] as number) > 0) {
        xs.push(mesh.x[i] as number);
        ys.push(mesh.y[i] as number);
      }
    }
    if (xs.length === 0) return;
    state.view = { ...state.view, viewport: fitBounds(boundsOf(xs, ys), size, 110) };
    userMoved = true;
    redrawView();
  };
  toolButton("Zoom to what is lit (L)", "Lit", fitLit);

  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = canvasEl.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  canvasEl.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (e.shiftKey || (e.deltaX !== 0 && !e.ctrlKey)) {
        input({
          type: "pan",
          dx: -(e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX),
          dy: e.shiftKey ? 0 : -e.deltaY,
        });
      } else {
        input({ type: "zoom", factor: wheelFactor(e.deltaY, e.deltaMode), at: local(e) });
      }
    },
    { passive: false },
  );
  let drag: { x: number; y: number; moved: boolean } | null = null;
  canvasEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    canvasEl.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, moved: false };
  });
  canvasEl.addEventListener("pointermove", (e) => {
    if (drag) {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (drag.moved) {
        drag.x = e.clientX;
        drag.y = e.clientY;
        if (e.shiftKey)
          setCamera(
            { pitch: state.view.camera.pitch - dy * 0.3, yaw: state.view.camera.yaw + dx * 0.3 },
            false,
            false,
          );
        else input({ type: "pan", dx, dy });
      }
      return;
    }
    const hit = canvas.pick(local(e), state.snapshot);
    if (hit !== state.hover) {
      state.hover = hit;
      canvasEl.style.cursor = hit >= 0 ? "pointer" : "";
      if (hit >= 0) {
        const at = canvas.project(hit);
        tip.hidden = false;
        tip.textContent = `${mesh.names[hit]}: ${STATE_WORDS[state.snapshot.state[hit] as number]}`;
        tip.style.left = `${(at?.x ?? 0) + 10}px`;
        tip.style.top = `${(at?.y ?? 0) + 12}px`;
      } else tip.hidden = true;
    }
  });
  canvasEl.addEventListener("pointerleave", () => {
    tip.hidden = true;
    state.hover = -1;
  });
  const hitAt = (e: { clientX: number; clientY: number }): number | undefined => {
    const hit = canvas.pick(local(e), state.snapshot);
    return hit >= 0 ? hit : undefined;
  };
  canvasEl.addEventListener("pointerup", (e) => {
    const wasDrag = drag?.moved ?? false;
    drag = null;
    if (!wasDrag) select(hitAt(e));
  });
  canvasEl.addEventListener("keydown", (e) => {
    if (e.key === " " && withTime) {
      e.preventDefault();
      togglePlay();
      return;
    }
    if (e.key.toLowerCase() === "l" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      fitLit();
      return;
    }
    const i = keyInput(e);
    if (!i) return;
    e.preventDefault();
    input(i);
  });

  // ----------------------------------------------------------------------------- the lenses
  const top = root.querySelector<HTMLElement>("[data-slot=top]") as HTMLElement;
  interface Radio {
    el: HTMLElement;
    update(): void;
  }
  const radio = (
    label: string,
    options: readonly { id: string; label: string }[],
    current: () => string,
    pick: (id: string) => void,
  ): Radio => {
    const group = el("div", "seg", "", top);
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", label);
    const buttons = options.map((o) => {
      const b = el("button", "", o.label, group);
      b.type = "button";
      b.setAttribute("role", "radio");
      b.dataset.id = o.id;
      b.addEventListener("click", () => pick(o.id));
      return b;
    });
    group.addEventListener("keydown", (e) => {
      const step =
        e.key === "ArrowRight" || e.key === "ArrowDown"
          ? 1
          : e.key === "ArrowLeft" || e.key === "ArrowUp"
            ? -1
            : 0;
      if (!step) return;
      e.preventDefault();
      const at = options.findIndex((o) => o.id === current());
      const next = options[
        (at + step + options.length) % options.length
      ] as (typeof options)[number];
      pick(next.id);
      buttons.find((b) => b.dataset.id === next.id)?.focus();
    });
    const update = () => {
      for (const b of buttons) {
        const on = b.dataset.id === current();
        b.setAttribute("aria-checked", String(on));
        b.tabIndex = on ? 0 : -1;
      }
    };
    update();
    return { el: group, update };
  };
  const lensOptions = LENSES.filter((l) => l.id !== "compare" || withTime);
  const lensBar = radio(
    "Lens",
    lensOptions,
    () => state.lens,
    (id) => setLens(id as LensId),
  );
  const kindBar = radio(
    "Kind",
    KINDS.map((k, i) => ({ id: String(i), label: `${k}s` })),
    () => String(state.kind),
    (id) => {
      state.kind = Number(id);
      changed();
    },
  );
  const chainBar = radio(
    "Which chain",
    CHAINS,
    () => state.chain,
    (id) => {
      state.chain = id as ChainId;
      changed();
    },
  );
  const showBars = () => {
    kindBar.el.hidden = state.lens !== "kind";
    chainBar.el.hidden = state.lens !== "trace";
    for (const b of [lensBar, kindBar, chainBar]) b.update();
  };
  /** The lens, the kind or the chain changed: redraw, and say it. */
  const changed = () => {
    showBars();
    refresh();
    timeBar?.update();
    say(describe(state.lens, state.lit, mesh, state.kind));
  };
  function setLens(id: LensId) {
    state.lens = id;
    changed();
  }
  showBars();

  // ------------------------------------------------------------------------- the time stack
  /** How many days the stack shows by default (spec, open question 15). */
  const STACK_DAYS = 14;
  const dayShots = fx.days.map((d) => unpack(d.states, d.at));
  const layerGap = Math.max(mesh.width, mesh.height) * 0.05;
  let stackOn = false;
  let lastStack = 0;
  /** The days before the moment, then the moment itself on top: each day's mesh is its own input. */
  const layers = () => {
    const before = dayShots.filter((d) => d.at < state.at);
    const days = [...before.slice(-(STACK_DAYS - 1)), state.snapshot];
    return { days, first: before.length - (days.length - 1), before };
  };
  const stackInput = (): StackInput => {
    const { days, first, before } = layers();
    const input: StackInput = { days, gap: layerGap };
    if (trace) {
      const dayOf = (t: number) =>
        Math.max(0, Math.min(days.length - 1, before.filter((d) => d.at < t).length - first));
      input.thread = trace.events
        .map((e) => fx.events[e] as { item: number; t: number })
        .filter((e) => e.item >= 0)
        .map((e) => ({ item: e.item, day: dayOf(e.t) }));
    }
    return input;
  };
  /** The stack's data changed (the lens, the moment, the chain): it is built again when next shown. */
  let stackDirty = true;
  /** Builds the stack when it is shown and its data changed; the camera alone never rebuilds it. */
  const syncStack = (force: boolean) => {
    if (state.view.camera.pitch <= 0) {
      if (stackOn) canvas.setStack(null);
      stackOn = false;
      stackDirty = true;
      return;
    }
    if (stackOn && !stackDirty) return;
    const t = clock.now();
    if (!force && stackOn && t - lastStack < 250) return;
    lastStack = t;
    stackOn = true;
    stackDirty = false;
    canvas.setStack(stackInput(), standing(state.lit, state.snapshot), state.snapshot);
  };
  const drawDays = (): { l: number; t: number; r: number; b: number }[] => {
    const boxes: { l: number; t: number; r: number; b: number }[] = [];
    if (!stackOn || state.view.camera.pitch <= 0) return boxes;
    const { days } = layers();
    const b = boundsOf(mesh.x, mesh.y);
    days.forEach((d, i) => {
      const at = canvas.projectPoint(b.left - 12, b.top - 12, i);
      if (!at.visible) return;
      const top = i === days.length - 1;
      const label = el(
        "span",
        "day",
        top
          ? state.at >= fx.span.to
            ? "now"
            : dayWords(state.at, fx.utcOffsetMinutes)
          : dayWords(d.at, fx.utcOffsetMinutes),
        pillBox,
      );
      const l = Math.max(2, at.x - label.offsetWidth - 4);
      label.style.left = `${l}px`;
      label.style.top = `${at.y - 8}px`;
      boxes.push({ l, t: at.y - 8, r: l + label.offsetWidth, b: at.y + 8 });
    });
    return boxes;
  };
  const sliders: { sync(): void }[] = [];
  let stopGlide: () => void = () => {};
  /** Moves the camera to a pose: a glide, or a jump under reduced motion. */
  const setCamera = (target: Camera, animate: boolean, final = true) => {
    stopGlide();
    const from = state.view.camera;
    const to = clampCamera(target);
    const run = (v: Camera) => {
      state.view = { ...state.view, camera: v };
      syncStack(true);
      redrawView();
      for (const sl of sliders) sl.sync();
    };
    if (!animate) run(to);
    else {
      stopGlide = glide(
        0,
        1,
        (p) =>
          run({
            pitch: from.pitch + (to.pitch - from.pitch) * p,
            yaw: from.yaw + (to.yaw - from.yaw) * p,
          }),
        { clock },
      );
    }
    if (final)
      say(
        to.pitch === 0 && to.yaw === 0
          ? "Flat: the mesh of now."
          : `Tilted ${Math.round(to.pitch)} degrees, turned ${Math.round(to.yaw)} degrees: the time stack of the last ${layers().days.length} days.`,
      );
  };
  const tilt = el("div", "map-tilt", "", stage);
  tiltBox = tilt;
  tilt.setAttribute("role", "group");
  tilt.setAttribute("aria-label", "Tilt the mesh into the time stack");
  const slider = (
    label: string,
    min: number,
    max: number,
    get: () => number,
    set: (v: number) => void,
  ) => {
    const wrap = el("label", "tilt-field", "", tilt);
    el("span", "", label, wrap);
    const input = el("input", "", "", wrap);
    input.type = "range";
    input.min = String(min);
    input.max = String(max);
    input.step = "1";
    input.setAttribute("aria-label", `${label}, degrees`);
    const out = el("output", "", "", wrap);
    const sync = () => {
      input.value = String(Math.round(get()));
      out.textContent = `${Math.round(get())}°`;
      input.setAttribute("aria-valuetext", `${Math.round(get())} degrees`);
    };
    input.addEventListener("input", () => {
      set(Number(input.value));
      out.textContent = `${input.value}°`;
    });
    input.addEventListener("change", () => setCamera(state.view.camera, false));
    sliders.push({ sync });
    sync();
  };
  slider(
    "Tilt",
    0,
    70,
    () => state.view.camera.pitch,
    (v) => {
      state.view = { ...state.view, camera: clampCamera({ ...state.view.camera, pitch: v }) };
      syncStack(true);
      redrawView();
    },
  );
  slider(
    "Turn",
    -60,
    60,
    () => state.view.camera.yaw,
    (v) => {
      state.view = { ...state.view, camera: clampCamera({ ...state.view.camera, yaw: v }) };
      redrawView();
    },
  );
  const home = el("button", "tool", "Home", tilt);
  home.type = "button";
  home.title = "Back to flat (Home or H)";
  home.setAttribute("aria-label", "Back to flat: Home or H");
  home.addEventListener("click", () => setCamera(HOME, true));

  // ------------------------------------------------------------------- the time bar, replay
  const pulses: Pulse[] = [];
  function livePulses() {
    const t = clock.now();
    const out: { from: number; to: number; progress: number; alpha: number }[] = [];
    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i] as Pulse;
      const st = pulseState(p, t);
      if (st) out.push({ from: p.from, to: p.to, ...st });
      else if (t - p.born > 1300) pulses.splice(i, 1);
    }
    return out;
  }
  /** A pulse runs along each causal edge that an event of the last step completed. */
  const addPulses = (prev: number, next: number) => {
    const reduced = prefersReducedMotion();
    const t = clock.now();
    for (let e = Math.max(prev, next - 40); e < next; e++) {
      const ev = fx.events[e];
      if (!ev || ev.item < 0) continue;
      for (const c of ev.causes) {
        let from = (fx.events[c] as { item: number }).item;
        if (from < 0) {
          // A command is a cause, not an item: the pulse runs from where the command came from.
          const cc = (fx.events[c] as { causes: number[] }).causes[0];
          from = cc === undefined ? -1 : (fx.events[cc] as { item: number }).item;
        }
        if (from >= 0 && from !== ev.item) pulses.push({ from, to: ev.item, born: t, reduced });
      }
    }
  };
  let lastDom = 0;
  const redrawMoment = (final: boolean) => {
    redrawDots();
    canvas.setView(state.view.viewport, state.view.camera);
    canvas.render();
    const t = clock.now();
    if (final || t - lastDom > 220) {
      drawOverlay();
      drawList();
      lastDom = t;
    }
    timeBar?.update();
  };
  const sayMoment = () => {
    say(
      `${momentWords(state.at, fx.utcOffsetMinutes)}${state.at >= fx.span.to ? ", now" : ""}. ${describe(state.lens, state.lit, mesh, state.kind)}`,
    );
  };
  /** Sets the moment: the mesh is the log folded up to it. Dots appear and recolour, none moves. */
  function setMoment(t: number, final: boolean) {
    const prev = state.snapshot.events;
    state.at = Math.max(fx.span.from, Math.min(fx.span.to, t));
    foldFrom(keys, fx.events, countAt(fx.events, state.at), state.snapshot);
    if (state.playing && final) pause();
    addPulses(prev, state.snapshot.events);
    redrawMoment(final);
    if (final) sayMoment();
    ensureLoop();
  }
  function setFrom(t: number, final: boolean) {
    state.from = Math.max(fx.span.from, Math.min(fx.span.to, t));
    before = foldFrom(keys, fx.events, countAt(fx.events, state.from));
    redrawMoment(final);
    if (final)
      say(
        `Comparing since ${momentWords(state.from, fx.utcOffsetMinutes)}. ${describe(state.lens, state.lit, mesh, state.kind)}`,
      );
  }
  let raf = 0;
  let last = 0;
  let held = 0;
  const ensureLoop = () => {
    if (raf || !(state.playing || pulses.length)) return;
    last = clock.now();
    raf = clock.request(frame);
  };
  function frame(ts: number) {
    raf = 0;
    const dt = Math.min(100, ts - last);
    last = ts;
    if (state.playing) {
      const prev = state.snapshot.events;
      if (prefersReducedMotion()) {
        // Replay steps from event to event, holding each a moment.
        held += dt;
        if (held >= stepHold(state.speed)) {
          held = 0;
          const next = fx.events[state.snapshot.events];
          state.at = next ? next.t : fx.span.to;
        }
      } else {
        state.at = Math.min(fx.span.to, state.at + logAdvance(dt, state.speed));
      }
      foldFrom(keys, fx.events, countAt(fx.events, state.at), state.snapshot);
      addPulses(prev, state.snapshot.events);
      if (state.at >= fx.span.to) pause(false);
    }
    redrawMoment(false);
    if (!state.playing && !livePulses().length) {
      redrawMoment(true);
      return;
    }
    ensureLoop();
  }
  function pause(final = true) {
    if (!state.playing) return;
    state.playing = false;
    timeBar?.update();
    if (final) sayMoment();
  }
  function togglePlay() {
    if (state.playing) {
      pause();
      return;
    }
    if (state.at >= fx.span.to) {
      state.at = fx.span.from;
      foldFrom(keys, fx.events, 0, state.snapshot);
    }
    state.playing = true;
    held = 0;
    say("Replay playing.");
    timeBar?.update();
    ensureLoop();
  }
  const timeBar = withTime
    ? mountTimeBar(root.querySelector<HTMLElement>("[data-slot=under]") as HTMLElement, {
        events: fx.events,
        span: fx.span,
        utcOffsetMinutes: fx.utcOffsetMinutes,
        compare: () => state.lens === "compare",
        moment: () => state.at,
        from: () => state.from,
        setMoment,
        setFrom,
        playing: () => state.playing,
        speed: () => state.speed,
        togglePlay,
        setSpeed: (sp) => {
          state.speed = sp;
          timeBar?.update();
          say(`Replay speed ${sp}x.`);
        },
        goLive: () => setMoment(fx.span.to, true),
      })
    : undefined;

  // ---------------------------------------------------------------------------- selection
  function select(i: number | undefined) {
    state.selected = i;
    if (i !== undefined)
      say(`${mesh.names[i]}: ${STATE_WORDS[state.snapshot.state[i] as number]}.`);
    refresh();
  }
  rowsEl.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button.row");
    if (b) select(Number(b.dataset.item));
  });

  // ------------------------------------------------------------------------------- legend
  const legend = root.querySelector<HTMLElement>("[data-slot=legend]") as HTMLElement;
  legend.innerHTML = `
<span><svg width="8" height="8" aria-hidden="true"><circle class="dot-moved" cx="4" cy="4" r="2"/></svg>moved</span>
<span><svg width="8" height="8" aria-hidden="true"><circle class="dot-waiting" cx="4" cy="4" r="2"/></svg>waits on you</span>
<span><svg width="8" height="8" aria-hidden="true"><circle class="dot-review" cx="4" cy="4" r="2"/></svg>under way elsewhere</span>
<span><svg width="8" height="8" aria-hidden="true"><circle class="dot-settled" cx="4" cy="4" r="2"/></svg>done, paler</span>
<span><svg width="8" height="8" aria-hidden="true"><circle class="dot-idle" cx="4" cy="4" r="2"/></svg>not started, paler</span>
<span><svg class="loopring" width="12" height="12" aria-hidden="true"><circle cx="6" cy="6" r="4.8"/></svg>an open loop</span>
<span><svg width="34" height="10" aria-hidden="true"><path class="lg-edge" d="M2 5H30"/></svg>a reference between lit items</span>
<span><svg width="34" height="10" aria-hidden="true"><path class="lg-cause" d="M2 5H30M24 2L30 5L24 8"/></svg>a recorded cause</span>
<span><span class="cmd lg-cmd" aria-hidden="true">›</span>a command, a cause that is no item</span>
<span><svg width="14" height="14" aria-hidden="true"><circle class="lg-ring" cx="7" cy="7" r="5.2"/></svg>compare: its state at the earlier moment</span>`;

  // ------------------------------------------------------------------------------- resize
  const onResize = () => {
    const r = stage.getBoundingClientRect();
    size = {
      width: Math.max(200, Math.round(r.width)),
      height: Math.max(200, Math.round(r.height)),
    };
    canvas.resize(size);
    compute();
    redrawView();
  };
  new ResizeObserver(onResize).observe(stage);
  onResize();
  refresh();

  return {
    canvas,
    mesh,
    checksum: () => canvas.positionsChecksum(),
    refresh,
    state,
    setLens,
    changed,
    fitLit,
    setMoment,
    setFrom,
    togglePlay,
    setCamera,
    input,
    span: fx.span,
  };
}
