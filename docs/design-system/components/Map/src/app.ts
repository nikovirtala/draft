import { MapCanvas } from "./canvas.ts";
import { foldAll } from "./fold.ts";
import { type Placed, placePills } from "./overlay.ts";
import { readTokens, type Tokens } from "./tokens.ts";
import {
  ABSENT,
  type Fixture,
  KINDS,
  type Lit,
  type Mesh,
  meshOf,
  type Snapshot,
  STATE_WORDS,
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

export interface AppOptions {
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
}

export interface AppState {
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
    <canvas class="map-canvas" tabindex="0" role="application" aria-label="The map: one mesh of dots. Arrow keys pan, plus and minus zoom, 0 fits."></canvas>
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
    view: { viewport: { k: 1, x: 0, y: 0 }, camera: HOME },
    selected: undefined,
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
  // Step one has the one lens, everything; the lens switch comes next.
  const light = () => {
    const s = state.snapshot;
    state.lit = {
      all: true,
      strength: Float32Array.from(s.state, (st) => (st === ABSENT ? 0 : 1)),
    };
  };

  // -------------------------------------------------------------------------------- pills
  const pillItems = (): number[] => {
    const s = state.snapshot;
    const out: number[] = [];
    for (let i = 0; i < mesh.n; i++) {
      const st = s.state[i] as number;
      if (st === 4 || st === 6 || st === 2) out.push(i);
    }
    out.sort(
      (a, b) =>
        (s.state[b] === 4 || s.state[b] === 6 ? 1 : 0) -
          (s.state[a] === 4 || s.state[a] === 6 ? 1 : 0) ||
        (s.changed[b] as number) - (s.changed[a] as number) ||
        a - b,
    );
    return out.slice(0, 7);
  };

  const mark = (kind: number): string =>
    `<svg class="kmark" width="10" height="10" aria-hidden="true"><use href="#${KIND_MARK[KINDS[kind] as string]}"/></svg>`;

  const drawOverlay = () => {
    const items = pillItems();
    pillBox.replaceChildren();
    leaders.replaceChildren();
    leaders.setAttribute("width", String(size.width));
    leaders.setAttribute("height", String(size.height));
    const nodes = items.map((i) => {
      const p = el("div", "pill", "", pillBox);
      p.innerHTML = `${mark(mesh.kind[i] as number)}<span class="pname"></span><span class="chip ${CHIP_CLASS[state.snapshot.state[i] as number]}"></span>`;
      (p.querySelector(".pname") as HTMLElement).textContent = mesh.names[i] as string;
      (p.querySelector(".chip") as HTMLElement).textContent = STATE_WORDS[
        state.snapshot.state[i] as number
      ] as string;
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
  };

  // --------------------------------------------------------------------------------- the list
  const ROW_CAP = 200;
  const drawList = () => {
    const band = mesh.height / 18;
    const idx: number[] = [];
    for (let i = 0; i < mesh.n; i++) if ((state.lit.strength[i] as number) > 0) idx.push(i);
    idx.sort(
      (a, b) =>
        Math.floor((mesh.y[a] as number) / band) - Math.floor((mesh.y[b] as number) / band) ||
        (mesh.x[a] as number) - (mesh.x[b] as number) ||
        a - b,
    );
    summary.textContent = `${idx.length} of ${mesh.n} items lit`;
    rowsEl.replaceChildren();
    for (const i of idx.slice(0, ROW_CAP)) {
      const li = el("li", "", "", rowsEl);
      const b = el("button", "row", "", li);
      b.type = "button";
      b.dataset.item = String(i);
      b.innerHTML = `${mark(mesh.kind[i] as number)}<span class="rname"></span><span class="chip ${CHIP_CLASS[state.snapshot.state[i] as number]}"></span>`;
      (b.querySelector(".rname") as HTMLElement).textContent = mesh.names[i] as string;
      (b.querySelector(".chip") as HTMLElement).textContent = STATE_WORDS[
        state.snapshot.state[i] as number
      ] as string;
      if (state.selected === i) b.setAttribute("aria-pressed", "true");
      else b.setAttribute("aria-pressed", "false");
    }
    if (idx.length > ROW_CAP) {
      const li = el("li", "more", `and ${idx.length - ROW_CAP} more`, rowsEl);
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
    canvas.setLines({});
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
    const i = keyInput(e);
    if (!i) return;
    e.preventDefault();
    input(i);
  });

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

  return { canvas, mesh, checksum: () => canvas.positionsChecksum(), refresh, state };
}
