import {
  BufferAttribute,
  BufferGeometry,
  Color,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  PerspectiveCamera,
  Points,
  Quaternion,
  Scene,
  ShaderMaterial,
  Mesh as ThreeMesh,
  Vector3,
  WebGLRenderer,
} from "three";
import type { Rgb, Tokens } from "./tokens.ts";
import {
  ABSENT,
  FAILED,
  IDLE,
  type Lit,
  type Mesh,
  MOVED,
  REVIEW,
  SETTLED,
  type Snapshot,
  type Trace,
  WAITING,
} from "./types.ts";
import type { Camera, Point, Size, Viewport } from "./view.ts";

/**
 * Draws a mesh. It takes a layout (the mesh), a snapshot, which dots are lit and a viewport and
 * draws them; it knows nothing of the fixture, the preview page or any lens, so the app can
 * import it (issue rar92694). One scene serves the flat mesh and the tilted stack: flat is the
 * same scene seen from straight above, so tilting is a camera move.
 *
 * The positions are written once, in `setMesh`, and never again: every other call changes colour,
 * strength, lines or the camera. `positionsChecksum` lets a test prove it.
 */

/** A dot is 4px across for every state (spec, open question 12). */
export const DOT_PX = 4;
/** A line under a lens, the hairline of a plane, a cause, the thread, a line through the stack. */
export const LINE_PX = { edge: 0.75, plane: 0.75, cause: 1.6, thread: 1.6, life: 1.5, pulse: 2.4 };
const FOV = 30;

/** One day of the stack: the mesh at that day's end. */
export interface StackInput {
  /** Oldest first; the last is now, on top. */
  days: Snapshot[];
  /** Distance between two layers, in world units. */
  gap: number;
  /** The trace's thread: the item and the day (an index into `days`) of each step, in order. */
  thread?: { item: number; day: number }[];
}

export interface DotState {
  snapshot: Snapshot;
  lit: Lit;
  /** Compare: the mesh at the earlier moment; a changed dot gets a ring in its earlier state. */
  before?: Snapshot;
  selected?: number;
}

export interface Lines {
  /** Pairs of items joined by a faint line: the lit neighbours under a lens. */
  edges?: ArrayLike<number>;
  trace?: Trace;
  /** Pulses in flight: along an edge from one item to another. */
  pulses?: { from: number; to: number; progress: number; alpha: number }[];
}

export interface Frame extends DotState, Lines {
  mesh: Mesh;
  viewport: Viewport;
  camera: Camera;
  size: Size;
  stack?: StackInput;
}

const stateColor = (t: Tokens, state: number): Rgb => {
  switch (state) {
    case MOVED:
      return t["moved-mark"];
    case WAITING:
    case FAILED:
      return t["waiting-mark"];
    case REVIEW:
      return t["review-mark"];
    case SETTLED:
      return t["done-mark"];
    default:
      return t["idle-line"];
  }
};
/** Moved, waiting and under way are full strength; settled and not started are paler. */
const baseAlpha = (state: number): number => (state === SETTLED || state === IDLE ? 0.4 : 1);
export const stateAlpha = baseAlpha;
export const stateMark = stateColor;

const DOT_VERT = /* glsl */ `
attribute vec3 aColor; attribute float aAlpha; uniform float uSize; varying vec4 vC;
void main(){ vC = vec4(aColor, aAlpha); gl_PointSize = uSize; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const DOT_FRAG = /* glsl */ `
varying vec4 vC; uniform float uRing; uniform float uSize; uniform float uDpr;
void main(){
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a;
  if (uRing < 0.5) { a = 1.0 - smoothstep(0.7, 1.0, d); }
  else { float w = 2.0 * 0.75 * uDpr / uSize; a = smoothstep(1.0 - w - 0.12, 1.0 - w, d) * (1.0 - smoothstep(0.9, 1.0, d)); }
  if (a <= 0.01 || vC.a <= 0.0) discard;
  gl_FragColor = vec4(vC.rgb, vC.a * a);
}`;
const LINE_VERT = /* glsl */ `
attribute vec2 corner; attribute vec3 aA; attribute vec3 aB; attribute vec4 aColor; attribute float aWidth;
uniform vec2 uRes; uniform float uDpr; varying vec4 vC;
void main(){
  vec4 ca = projectionMatrix * modelViewMatrix * vec4(aA, 1.0);
  vec4 cb = projectionMatrix * modelViewMatrix * vec4(aB, 1.0);
  vec2 pa = ca.xy / ca.w * uRes * 0.5; vec2 pb = cb.xy / cb.w * uRes * 0.5;
  vec2 d = pb - pa; float len = length(d);
  vec2 dir = len > 0.0001 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  float w = max(aWidth * uDpr, 1.0 * uDpr);
  vec2 p = mix(pa, pb, corner.x) + n * corner.y * w * 0.5;
  float depth = mix(ca.z / ca.w, cb.z / cb.w, corner.x);
  float cw = mix(ca.w, cb.w, corner.x);
  gl_Position = vec4(p / (uRes * 0.5) * cw, depth * cw, cw);
  vC = vec4(aColor.rgb, aColor.a * min(aWidth, 1.0));
}`;
const LINE_FRAG = /* glsl */ `varying vec4 vC; void main(){ gl_FragColor = vC; }`;

/** A set of lines drawn as screen-width quads, so a width below a pixel reads as a fainter line. */
function setUniform(m: ShaderMaterial, name: string, value: unknown) {
  const u = m.uniforms[name];
  if (u) u.value = value;
}

/** A set of lines drawn as screen-width quads. */
class LineLayer {
  readonly object: ThreeMesh;
  private capacity = 0;
  private geometry = new InstancedBufferGeometry();
  private a!: InstancedBufferAttribute;
  private b!: InstancedBufferAttribute;
  private color!: InstancedBufferAttribute;
  private width!: InstancedBufferAttribute;
  private data = {
    a: new Float32Array(0),
    b: new Float32Array(0),
    c: new Float32Array(0),
    w: new Float32Array(0),
  };
  count = 0;

  constructor(material: ShaderMaterial, order: number) {
    this.geometry.setAttribute(
      "corner",
      new BufferAttribute(new Float32Array([0, -1, 1, -1, 1, 1, 0, 1]), 2),
    );
    this.geometry.setAttribute("position", new BufferAttribute(new Float32Array(12), 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.object = new ThreeMesh(this.geometry, material);
    this.object.frustumCulled = false;
    this.object.renderOrder = order;
    this.grow(64);
  }

  private grow(n: number) {
    if (n <= this.capacity) return;
    this.capacity = Math.max(n, this.capacity * 2);
    this.data = {
      a: new Float32Array(this.capacity * 3),
      b: new Float32Array(this.capacity * 3),
      c: new Float32Array(this.capacity * 4),
      w: new Float32Array(this.capacity),
    };
    this.a = new InstancedBufferAttribute(this.data.a, 3);
    this.b = new InstancedBufferAttribute(this.data.b, 3);
    this.color = new InstancedBufferAttribute(this.data.c, 4);
    this.width = new InstancedBufferAttribute(this.data.w, 1);
    for (const at of [this.a, this.b, this.color, this.width]) at.setUsage(35048);
    this.geometry.setAttribute("aA", this.a);
    this.geometry.setAttribute("aB", this.b);
    this.geometry.setAttribute("aColor", this.color);
    this.geometry.setAttribute("aWidth", this.width);
  }

  begin(n: number) {
    this.grow(n);
    this.count = 0;
  }

  push(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    rgb: Rgb,
    alpha: number,
    width: number,
  ) {
    const i = this.count++;
    this.grow(i + 1);
    const { a, b, c, w } = this.data;
    a.set([ax, ay, az], i * 3);
    b.set([bx, by, bz], i * 3);
    c.set([rgb[0], rgb[1], rgb[2], alpha], i * 4);
    w[i] = width;
  }

  end() {
    this.geometry.instanceCount = this.count;
    for (const at of [this.a, this.b, this.color, this.width]) at.needsUpdate = true;
    this.object.visible = this.count > 0;
  }

  dispose() {
    this.geometry.dispose();
  }
}

export interface CanvasOptions {
  dpr?: number;
  /** Keep the drawn frame, so a screenshot of the page shows the canvas. */
  keepFrame?: boolean;
}

export class MapCanvas {
  readonly renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(FOV, 1, 0.1, 1e5);
  private dots = new Points();
  private rings = new Points();
  private stackDots = new Points();
  private dotMaterial: ShaderMaterial;
  private ringMaterial: ShaderMaterial;
  private lineMaterial: ShaderMaterial;
  private planes: LineLayer;
  private edges: LineLayer;
  private causes: LineLayer;
  private life: LineLayer;
  private thread: LineLayer;
  private mesh: Mesh | null = null;
  private positions = new Float32Array(0);
  private colors = new Float32Array(0);
  private alphas = new Float32Array(0);
  private ringColors = new Float32Array(0);
  private ringAlphas = new Float32Array(0);
  private size: Size = { width: 1, height: 1 };
  private viewport: Viewport = { k: 1, x: 0, y: 0 };
  private cam: Camera = { pitch: 0, yaw: 0 };
  private stack: StackInput | null = null;
  private stackFade = 0;
  private dpr: number;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private tokens: Tokens,
    {
      dpr = typeof devicePixelRatio === "number" ? devicePixelRatio : 1,
      keepFrame = true,
    }: CanvasOptions = {},
  ) {
    this.dpr = dpr;
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: keepFrame,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(dpr);
    this.renderer.setClearColor(new Color(...tokens.raised));
    const dotUniforms = () => ({ uSize: { value: DOT_PX * dpr }, uDpr: { value: dpr } });
    this.dotMaterial = new ShaderMaterial({
      vertexShader: DOT_VERT,
      fragmentShader: DOT_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { ...dotUniforms(), uRing: { value: 0 } },
    });
    this.ringMaterial = new ShaderMaterial({
      vertexShader: DOT_VERT,
      fragmentShader: DOT_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { uSize: { value: 11 * dpr }, uDpr: { value: dpr }, uRing: { value: 1 } },
    });
    this.lineMaterial = new ShaderMaterial({
      vertexShader: LINE_VERT,
      fragmentShader: LINE_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { uRes: { value: [1, 1] }, uDpr: { value: dpr } },
    });
    this.planes = new LineLayer(this.lineMaterial, 0);
    this.edges = new LineLayer(this.lineMaterial, 1);
    this.life = new LineLayer(this.lineMaterial, 2);
    this.causes = new LineLayer(this.lineMaterial, 5);
    this.thread = new LineLayer(this.lineMaterial, 6);
    this.dots.material = this.dotMaterial;
    this.dots.renderOrder = 3;
    this.dots.frustumCulled = false;
    this.stackDots.material = this.dotMaterial;
    this.stackDots.renderOrder = 3;
    this.stackDots.frustumCulled = false;
    this.rings.material = this.ringMaterial;
    this.rings.renderOrder = 4;
    this.rings.frustumCulled = false;
    this.scene.add(
      this.planes.object,
      this.edges.object,
      this.life.object,
      this.dots,
      this.stackDots,
      this.rings,
      this.causes.object,
      this.thread.object,
    );
  }

  // ---------------------------------------------------------------------------------- the mesh

  /** Writes the positions. Called once for a mesh; nothing else ever writes them. */
  setMesh(mesh: Mesh) {
    this.mesh = mesh;
    const n = mesh.n;
    this.positions = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      this.positions[i * 3] = mesh.x[i] as number;
      this.positions[i * 3 + 1] = -(mesh.y[i] as number);
      this.positions[i * 3 + 2] = 0;
    }
    this.colors = new Float32Array(n * 3);
    this.alphas = new Float32Array(n);
    this.ringColors = new Float32Array(n * 3);
    this.ringAlphas = new Float32Array(n);
    const geo = new BufferGeometry();
    geo.setAttribute("position", new BufferAttribute(this.positions, 3));
    geo.setAttribute("aColor", new BufferAttribute(this.colors, 3).setUsage(35048));
    geo.setAttribute("aAlpha", new BufferAttribute(this.alphas, 1).setUsage(35048));
    this.dots.geometry.dispose();
    this.dots.geometry = geo;
    const ringGeo = new BufferGeometry();
    ringGeo.setAttribute("position", new BufferAttribute(this.positions, 3));
    ringGeo.setAttribute("aColor", new BufferAttribute(this.ringColors, 3).setUsage(35048));
    ringGeo.setAttribute("aAlpha", new BufferAttribute(this.ringAlphas, 1).setUsage(35048));
    this.rings.geometry.dispose();
    this.rings.geometry = ringGeo;
  }

  /** A sum of every position: it is the same before and after any lens, moment or tilt. */
  positionsChecksum(): number {
    let sum = 0;
    for (let i = 0; i < this.positions.length; i++)
      sum = (sum * 31 + (this.positions[i] as number) * (i + 1)) % 1e9;
    return sum;
  }

  // ----------------------------------------------------------------------------- strengths

  /** Colour and strength of every dot. A lit dot is at full strength whatever its state. */
  setDots({ snapshot: s, lit, before, selected }: DotState) {
    const t = this.tokens;
    const n = this.mesh?.n ?? 0;
    for (let i = 0; i < n; i++) {
      const st = s.state[i] as number;
      const c = stateColor(t, st);
      this.colors.set(c, i * 3);
      let alpha = 0;
      if (st !== ABSENT) {
        const own = baseAlpha(st);
        const strength = lit.strength[i] as number;
        alpha = lit.all
          ? own
          : strength > 0
            ? 0.25 * own + (1 - 0.25 * own) * strength
            : 0.25 * own;
      }
      this.alphas[i] = alpha;
      let ring = 0;
      if (before && lit.strength[i] && before.state[i] !== s.state[i]) {
        const was = before.state[i] as number;
        this.ringColors.set(was === ABSENT ? t.ink : stateColor(t, was), i * 3);
        ring = 1;
      }
      if (selected === i) {
        this.ringColors.set(t.ink, i * 3);
        ring = 1;
      }
      this.ringAlphas[i] = ring;
    }
    const attrs = [
      this.dots.geometry.getAttribute("aColor"),
      this.dots.geometry.getAttribute("aAlpha"),
      this.rings.geometry.getAttribute("aColor"),
      this.rings.geometry.getAttribute("aAlpha"),
    ];
    for (const a of attrs) if (a) a.needsUpdate = true;
  }

  // ------------------------------------------------------------------------------------ lines

  /** The lines of the flat view: lit neighbours, the trace's arrows, pulses in flight. */
  setLines({ edges, trace, pulses }: Lines) {
    const t = this.tokens;
    const m = this.mesh;
    this.edges.begin(0);
    this.causes.begin(0);
    if (m && edges) {
      for (let r = 0; r + 1 < edges.length; r += 2) {
        const a = edges[r] as number;
        const b = edges[r + 1] as number;
        this.edges.push(
          m.x[a] as number,
          -(m.y[a] as number),
          0,
          m.x[b] as number,
          -(m.y[b] as number),
          0,
          t.edge,
          1,
          LINE_PX.edge,
        );
      }
    }
    if (m && trace) {
      for (const arrow of trace.arrows) this.arrow(arrow.from, arrow.to);
    }
    if (m && pulses) {
      for (const p of pulses) {
        const ax = m.x[p.from] as number;
        const ay = -(m.y[p.from] as number);
        const bx = m.x[p.to] as number;
        const by = -(m.y[p.to] as number);
        this.causes.push(ax, ay, 0, bx, by, 0, t["moved-mark"], p.alpha * 0.45, LINE_PX.cause);
        const f0 = Math.max(0, p.progress - 0.28);
        this.causes.push(
          ax + (bx - ax) * f0,
          ay + (by - ay) * f0,
          0,
          ax + (bx - ax) * p.progress,
          ay + (by - ay) * p.progress,
          0,
          t["moved-mark"],
          p.alpha,
          LINE_PX.pulse,
        );
      }
    }
    this.edges.end();
    this.causes.end();
  }

  /** A `moved-mark` arrow from one dot to another, 1.6px, with a head of two short strokes. */
  private arrow(from: number, to: number) {
    const m = this.mesh as Mesh;
    const k = Math.max(this.viewport.k, 0.01);
    const bx = m.x[to] as number;
    const by = -(m.y[to] as number);
    // A command with no cause before it arrives from a short stub, not from a dot.
    const ax = from < 0 ? bx - 26 / k : (m.x[from] as number);
    const ay = from < 0 ? by + 14 / k : -(m.y[from] as number);
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const gap = 5 / k;
    const sx = from < 0 ? ax : ax + ux * gap;
    const sy = from < 0 ? ay : ay + uy * gap;
    const ex = bx - ux * gap;
    const ey = by - uy * gap;
    const c = this.tokens["moved-mark"];
    this.causes.push(sx, sy, 0, ex, ey, 0, c, 1, LINE_PX.cause);
    const head = 7 / k;
    for (const side of [1, -1]) {
      const ang = Math.atan2(-uy, -ux) + side * 0.5;
      this.causes.push(
        ex,
        ey,
        0,
        ex + Math.cos(ang) * head,
        ey + Math.sin(ang) * head,
        0,
        c,
        1,
        LINE_PX.cause,
      );
    }
  }

  // ------------------------------------------------------------------------------------ stack

  /** The time stack: a layer for each day, a line through the days for each lit item, a thread. */
  setStack(stack: StackInput | null, lit?: Lit, now?: Snapshot) {
    this.stack = stack;
    const m = this.mesh;
    const t = this.tokens;
    this.planes.begin(0);
    this.life.begin(0);
    this.thread.begin(0);
    if (!stack || !m || !lit || !now) {
      this.planes.end();
      this.life.end();
      this.thread.end();
      this.stackDots.visible = false;
      this.placeCamera();
      return;
    }
    const D = stack.days.length;
    const z = (d: number) => -(D - 1 - d) * stack.gap;
    const pad = 12;
    let l = Infinity;
    let r = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (let i = 0; i < m.n; i++) {
      l = Math.min(l, m.x[i] as number);
      r = Math.max(r, m.x[i] as number);
      top = Math.min(top, m.y[i] as number);
      bottom = Math.max(bottom, m.y[i] as number);
    }
    l -= pad;
    r += pad;
    top -= pad;
    bottom += pad;
    for (let d = 0; d < D; d++) {
      const zz = z(d);
      const corners: [number, number][] = [
        [l, -top],
        [r, -top],
        [r, -bottom],
        [l, -bottom],
      ];
      for (let c = 0; c < 4; c++) {
        const [x0, y0] = corners[c] as [number, number];
        const [x1, y1] = corners[(c + 1) % 4] as [number, number];
        this.planes.push(x0, y0, zz, x1, y1, zz, t.line, 1, LINE_PX.plane);
      }
    }
    // The dots of the stack: lit items on every day they exist; the rest on the floor at 25%.
    const pos: number[] = [];
    const col: number[] = [];
    const alp: number[] = [];
    for (let i = 0; i < m.n; i++) {
      const x = m.x[i] as number;
      const y = -(m.y[i] as number);
      if ((lit.strength[i] as number) > 0) {
        // A line through the days: one stroke for each run of days in the same state.
        let runFrom = -1;
        let runState = ABSENT;
        const close = (end: number) => {
          if (runFrom >= 0 && end > runFrom) {
            this.life.push(
              x,
              y,
              z(runFrom),
              x,
              y,
              z(end),
              stateColor(t, runState),
              1,
              LINE_PX.life,
            );
          }
        };
        for (let d = 0; d < D; d++) {
          const st = (stack.days[d] as Snapshot).state[i] as number;
          if (st === ABSENT) {
            close(d - 1);
            runFrom = -1;
            runState = ABSENT;
            continue;
          }
          pos.push(x, y, z(d));
          col.push(...stateColor(t, st));
          alp.push(1);
          if (st !== runState) {
            // A run in one state ends where the next begins, so the strokes join.
            close(d);
            runFrom = d;
            runState = st;
          }
        }
        close(D - 1);
      } else {
        const st = now.state[i] as number;
        if (st === ABSENT) continue;
        pos.push(x, y, z(0));
        col.push(...stateColor(t, st));
        alp.push(0.25 * baseAlpha(st));
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute("aColor", new BufferAttribute(new Float32Array(col), 3));
    geo.setAttribute("aAlpha", new BufferAttribute(new Float32Array(alp), 1));
    this.stackDots.geometry.dispose();
    this.stackDots.geometry = geo;
    this.stackDots.visible = true;
    this.planes.end();
    this.life.end();
    // The thread of a trace: a `moved-mark` line from step to step, climbing through the days.
    const thread = stack.thread ?? [];
    for (let s = 1; s < thread.length; s++) {
      const a = thread[s - 1] as { item: number; day: number };
      const b = thread[s] as { item: number; day: number };
      this.thread.push(
        m.x[a.item] as number,
        -(m.y[a.item] as number),
        z(a.day),
        m.x[b.item] as number,
        -(m.y[b.item] as number),
        z(b.day),
        t["moved-mark"],
        1,
        LINE_PX.thread,
      );
    }
    this.thread.end();
    this.placeCamera();
  }

  // ------------------------------------------------------------------------------------ view

  resize(size: Size, dpr = this.dpr) {
    this.size = size;
    this.dpr = dpr;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(size.width, size.height, false);
    this.camera.aspect = size.width / size.height;
    setUniform(this.lineMaterial, "uRes", [size.width * dpr, size.height * dpr]);
    setUniform(this.lineMaterial, "uDpr", dpr);
    setUniform(this.dotMaterial, "uSize", DOT_PX * dpr);
    setUniform(this.dotMaterial, "uDpr", dpr);
    setUniform(this.ringMaterial, "uSize", 11 * dpr);
    setUniform(this.ringMaterial, "uDpr", dpr);
    this.placeCamera();
  }

  setView(viewport: Viewport, camera: Camera) {
    this.viewport = viewport;
    this.cam = camera;
    this.placeCamera();
  }

  /** The camera: above the world point at the middle of the canvas, tilted and turned about it. */
  private placeCamera() {
    const { width, height } = this.size;
    const k = this.viewport.k;
    const cx = (width / 2 - this.viewport.x) / k;
    const cy = (height / 2 - this.viewport.y) / k;
    const half = height / 2 / k;
    const pitch = (this.cam.pitch * Math.PI) / 180;
    const depth = this.stack ? (this.stack.days.length - 1) * this.stack.gap : 0;
    // Tilted, the camera draws back so the layers fit; straight above it is exactly the flat view.
    const back = 1 + Math.sin(pitch) * (0.55 + (0.35 * depth) / Math.max(1, half * 2));
    const dist = (half * back) / Math.tan((FOV * Math.PI) / 360);
    const yaw = (this.cam.yaw * Math.PI) / 180;
    const pivotZ = -depth * 0.45 * Math.sin(pitch);
    const q = new Quaternion()
      .setFromAxisAngle(new Vector3(0, 0, 1), -yaw)
      .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), pitch));
    const offset = new Vector3(0, 0, dist).applyQuaternion(q);
    this.camera.position.set(cx + offset.x, -cy + offset.y, pivotZ + offset.z);
    this.camera.quaternion.copy(q);
    this.camera.near = dist * 0.05;
    this.camera.far = dist * 6 + depth * 4;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);
    // The stack is drawn only once the camera leaves straight above; the flat mesh is its top.
    this.stackFade = this.stack ? Math.min(1, this.cam.pitch / 6) : 0;
    const tilted = this.stackFade > 0;
    this.dots.visible = !tilted;
    this.stackDots.visible = tilted && this.stack !== null;
    this.planes.object.visible = tilted && this.planes.count > 0;
    this.life.object.visible = tilted && this.life.count > 0;
    this.edges.object.visible = !tilted && this.edges.count > 0;
    this.causes.object.visible = !tilted && this.causes.count > 0;
    this.thread.object.visible = tilted && this.thread.count > 0;
  }

  /** Where a point of the world is on the canvas, on the layer of a day (the top layer if none). */
  projectPoint(wx: number, wy: number, day?: number): Point & { visible: boolean } {
    const z =
      day !== undefined && this.stack ? -(this.stack.days.length - 1 - day) * this.stack.gap : 0;
    const v = new Vector3(wx, -wy, z).project(this.camera);
    return {
      x: ((v.x + 1) / 2) * this.size.width,
      y: ((1 - v.y) / 2) * this.size.height,
      visible: v.z > -1 && v.z < 1,
    };
  }

  /** Where an item's dot is on the canvas, in CSS pixels, and whether it is in front of the camera. */
  project(item: number, day?: number): (Point & { visible: boolean }) | null {
    if (!this.mesh || item < 0 || item >= this.mesh.n) return null;
    const stackZ =
      day !== undefined && this.stack ? -(this.stack.days.length - 1 - day) * this.stack.gap : 0;
    const v = new Vector3(
      this.mesh.x[item] as number,
      -(this.mesh.y[item] as number),
      stackZ,
    ).project(this.camera);
    return {
      x: ((v.x + 1) / 2) * this.size.width,
      y: ((1 - v.y) / 2) * this.size.height,
      visible: v.z > -1 && v.z < 1,
    };
  }

  /** The nearest present dot within `radius` pixels of a point, or -1. */
  pick(at: Point, present: Snapshot, radius = 9): number {
    if (!this.mesh) return -1;
    let best = -1;
    let bestD = radius * radius;
    const v = new Vector3();
    for (let i = 0; i < this.mesh.n; i++) {
      if (present.state[i] === ABSENT) continue;
      v.set(this.mesh.x[i] as number, -(this.mesh.y[i] as number), 0).project(this.camera);
      const dx = ((v.x + 1) / 2) * this.size.width - at.x;
      const dy = ((1 - v.y) / 2) * this.size.height - at.y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    for (const l of [this.planes, this.edges, this.causes, this.life, this.thread]) l.dispose();
    this.dots.geometry.dispose();
    this.rings.geometry.dispose();
    this.stackDots.geometry.dispose();
    this.renderer.dispose();
  }
}

/** Draws a whole frame: the one call a static render, a test or the app makes. */
export function drawFrame(canvas: MapCanvas, frame: Frame): void {
  canvas.setMesh(frame.mesh);
  canvas.resize(frame.size);
  canvas.setView(frame.viewport, frame.camera);
  canvas.setDots(frame);
  canvas.setLines(frame);
  canvas.setStack(frame.stack ?? null, frame.lit, frame.snapshot);
  canvas.setView(frame.viewport, frame.camera);
  canvas.render();
}
