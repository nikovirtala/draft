import { MapCanvas } from "./canvas.ts";
import { foldAll } from "./fold.ts";
import {
  describe,
  LENSES,
  type LensId,
  lens,
  listOf,
  pillsOf,
  restsOn,
  traceOf,
  wordsOf,
} from "./lenses.ts";
import { type Placed, placePills } from "./overlay.ts";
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
  fit,
  HOME,
  keyInput,
  type Point,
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
  initial?: { lens?: LensId; kind?: number; chain?: ChainId; selected?: number };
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
  /** The lens, the kind or the chain was set on the state: redraw and say it. */
  changed(): void;
}

export interface AppState {
  lens: LensId;
  /** The kind the kind lens lights: an index into `KINDS`. */
  kind: number;
  /** Which chain the trace lens follows. */
  chain: ChainId;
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
    view: { viewport: { k: 1, x: 0, y: 0 }, camera: HOME },
    selected: opts.initial?.selected,
    hover: -1,
    snapshot: foldAll(fx.events, mesh.n),
    lit: { all: true, strength: new Float32Array(mesh.n) },
  };
  let size = { width: 640, height: 420 };
  let fitted: Viewport = state.view.viewport;
  let userMoved = false;

  const bounds = boundsOf(mesh.x, mesh.y);
  const compute = () => {
    fitted = fit(bounds, size);
    if (!userMoved) state.view = { ...state.view, viewport: fitted };
  };

  // ------------------------------------------------------------------------------ the lens
  const chainEvent = (id: ChainId): number => {
    const ends = (CHAINS.find((c) => c.id === id) as (typeof CHAINS)[number]).ends;
    return fx.events.findIndex((e) => e.label === ends);
  };
  let trace: Trace | undefined;
  /** The item a lens that needs one asks about: the chosen one, else the most referred to. */
  const subject = (): number | undefined => {
    if (state.selected !== undefined) return state.selected;
    let best = -1;
    let most = -1;
    for (let i = 0; i < mesh.n; i++) {
      const n = restsOn(mesh, i).size;
      if (n > most && state.snapshot.state[i] !== 0) {
        most = n;
        best = i;
      }
    }
    return best < 0 ? undefined : best;
  };
  const light = () => {
    trace = state.lens === "trace" ? traceOf(fx.events, chainEvent(state.chain)) : undefined;
    const selected = state.lens === "rests" ? subject() : undefined;
    state.lit = lens(state.lens, {
      mesh,
      snapshot: state.snapshot,
      kind: state.kind,
      ...(selected === undefined ? {} : { selected }),
      ...(trace ? { trace } : {}),
    });
  };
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

  // -------------------------------------------------------------------------------- pills
  const mark = (kind: number): string =>
    `<svg class="kmark" width="10" height="10" aria-hidden="true"><use href="#${KIND_MARK[KINDS[kind] as string]}"/></svg>`;
  const chip = (st: number): string =>
    `<span class="chip ${CHIP_CLASS[st]}">${STATE_WORDS[st]}</span>`;
  /** The state a pill names: in a trace, the state the chain's own event gave the item. */
  const stateIn = (i: number): number => {
    if (!trace) return state.snapshot.state[i] as number;
    const e = [...trace.events]
      .reverse()
      .find((x) => (fx.events[x] as { item: number }).item === i);
    return e === undefined
      ? (state.snapshot.state[i] as number)
      : (fx.events[e] as { state: number }).state;
  };

  const drawOverlay = () => {
    const items = pillsOf(mesh, state.snapshot, state.lit, 7, trace);
    pillBox.replaceChildren();
    leaders.replaceChildren();
    leaders.setAttribute("width", String(size.width));
    leaders.setAttribute("height", String(size.height));
    const nodes = items.map((i) => {
      const p = el("div", "pill", "", pillBox);
      p.innerHTML = `${mark(mesh.kind[i] as number)}<span class="pname"></span>${chip(stateIn(i))}`;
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
    const placed: Placed[] = placePills(
      anchors.filter((_, n) => shown[n]),
      size,
      [toolBox],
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
    for (const arrow of trace?.arrows ?? []) {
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
    const rows = listOf(mesh, state.snapshot, state.lit);
    const cmds = (trace?.arrows ?? []).filter((a) => a.command).map((a) => a.command as string);
    summary.textContent = `${rows.length} of ${mesh.n} items lit${cmds.length ? `; commands on the way: ${[...new Set(cmds)].join(", ")}` : ""}`;
    rowsEl.replaceChildren();
    for (const r of rows.slice(0, ROW_CAP)) {
      const li = el("li", "", "", rowsEl);
      const b = el("button", "row", "", li);
      b.type = "button";
      b.dataset.item = String(r.index);
      b.innerHTML = `${mark(mesh.kind[r.index] as number)}<span class="rname"></span>${chip(stateIn(r.index))}`;
      (b.querySelector(".rname") as HTMLElement).textContent = r.name;
      b.title = `${r.name}: ${wordsOf(r.state, r.loop)}`;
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
    canvas.setLines({ edges: edgePairs(), ...(trace ? { trace } : {}) });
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
    state.view = { ...state.view, viewport: fit(boundsOf(xs, ys), size, 110) };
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
        input({ type: "pan", dx, dy });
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
  canvasEl.addEventListener("pointerup", (e) => {
    const wasDrag = drag?.moved ?? false;
    drag = null;
    if (!wasDrag)
      select(
        canvas.pick(local(e), state.snapshot) >= 0
          ? canvas.pick(local(e), state.snapshot)
          : undefined,
      );
  });
  canvasEl.addEventListener("keydown", (e) => {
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
  const lensOptions = LENSES.filter((l) => l.id !== "compare" || opts.time);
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
    say(describe(state.lens, state.lit, mesh, state.kind));
  };
  function setLens(id: LensId) {
    state.lens = id;
    changed();
  }
  showBars();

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
  };
}
