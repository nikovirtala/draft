import { countAt } from "./fold.ts";
import { SPEEDS, type Speed } from "./motion.ts";
import type { FixtureEvent } from "./types.ts";

/**
 * The time bar. Pure parts first (the words for a moment, the strip's ticks, what a key does to
 * the moment), then the DOM: a strip under the canvas on `surface` with how much happened when
 * as ticks, now at the right, the chosen moment a line, a span a band, and Play, the one primary
 * button. The strip is a slider that says its moment in words.
 */

const DAY = 86_400_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const parts = (t: number, offsetMinutes: number) => new Date(t + offsetMinutes * 60_000);
const two = (n: number) => String(n).padStart(2, "0");

/** "Monday 23 November, 21:09", in the fixture's own time zone. */
export function momentWords(t: number, offsetMinutes: number): string {
  const d = parts(t, offsetMinutes);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}

/** "Mon 23 Nov": a day on the strip's axis. */
export function dayWords(t: number, offsetMinutes: number): string {
  const d = parts(t, offsetMinutes);
  return `${(WEEKDAYS[d.getUTCDay()] as string).slice(0, 3)} ${d.getUTCDate()} ${(MONTHS[d.getUTCMonth()] as string).slice(0, 3)}`;
}

/** The start of the day a moment is in, in the fixture's time zone. */
export const startOfDay = (t: number, offsetMinutes: number): number => {
  const off = offsetMinutes * 60_000;
  return Math.floor((t + off) / DAY) * DAY - off;
};

/** How many events fall in each of `buckets` equal slices of the span: the strip's ticks. */
export function histogram(
  events: readonly FixtureEvent[],
  from: number,
  to: number,
  buckets: number,
): number[] {
  const out = new Array<number>(buckets).fill(0);
  const width = (to - from) / buckets || 1;
  for (const e of events) {
    const b = Math.min(buckets - 1, Math.max(0, Math.floor((e.t - from) / width)));
    out[b] = (out[b] as number) + 1;
  }
  return out;
}

/**
 * What a key does to the moment, or null: the arrows go one event (Shift: ten), Page Up and Page
 * Down one day, Home the first moment and End now.
 */
export function stepMoment(
  events: readonly FixtureEvent[],
  t: number,
  key: string,
  shift: boolean,
  span: { from: number; to: number },
): number | null {
  const times = [...new Set(events.map((e) => e.t))];
  const many = shift ? 10 : 1;
  const later = (from: number, n: number) => {
    let at = from;
    for (let i = 0; i < n; i++) at = times.find((x) => x > at) ?? span.to;
    return at;
  };
  const earlier = (from: number, n: number) => {
    let at = from;
    for (let i = 0; i < n; i++) at = [...times].reverse().find((x) => x < at) ?? span.from;
    return at;
  };
  switch (key) {
    case "ArrowLeft":
    case "ArrowDown":
      return earlier(t, many);
    case "ArrowRight":
    case "ArrowUp":
      return Math.min(span.to, later(t, many));
    case "PageUp":
      return Math.min(span.to, t + DAY);
    case "PageDown":
      return Math.max(span.from, t - DAY);
    case "Home":
      return span.from;
    case "End":
      return span.to;
    default:
      return null;
  }
}

export interface TimeBarDeps {
  events: readonly FixtureEvent[];
  span: { from: number; to: number };
  utcOffsetMinutes: number;
  /** Whether the compare handle is shown. */
  compare(): boolean;
  moment(): number;
  from(): number;
  setMoment(t: number, final: boolean): void;
  setFrom(t: number, final: boolean): void;
  playing(): boolean;
  speed(): Speed;
  togglePlay(): void;
  setSpeed(s: Speed): void;
  goLive(): void;
}

export interface TimeBar {
  el: HTMLElement;
  update(): void;
  /** Which part of the page is the strip, for scripts and tests. */
  strip: HTMLElement;
}

const NS = "http://www.w3.org/2000/svg";

export function mountTimeBar(slot: HTMLElement, d: TimeBarDeps): TimeBar {
  const root = document.createElement("section");
  root.className = "map-time";
  root.setAttribute("aria-label", "Time");
  root.innerHTML = `
<div class="time-row">
  <button type="button" class="primary-button" data-fill="action" data-role="play"></button>
  <div class="seg" role="radiogroup" aria-label="Replay speed"></div>
  <p class="time-words" data-role="words"></p>
  <button type="button" class="tool" data-role="live">Now</button>
</div>
<div class="time-strip" data-role="strip">
  <div class="time-band" hidden></div>
  <svg class="time-ticks" preserveAspectRatio="none" viewBox="0 0 1000 40" aria-hidden="true"></svg>
  <div class="time-line" data-role="from" role="slider" tabindex="0" aria-label="Compare from" hidden><i></i></div>
  <div class="time-line now" data-role="at" role="slider" tabindex="0" aria-label="Moment"><i></i></div>
</div>
<div class="time-axis" aria-hidden="true"></div>`;
  slot.append(root);
  const q = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const strip = q<HTMLElement>("[data-role=strip]");
  const play = q<HTMLButtonElement>("[data-role=play]");
  const words = q<HTMLElement>("[data-role=words]");
  const live = q<HTMLButtonElement>("[data-role=live]");
  const at = q<HTMLElement>("[data-role=at]");
  const from = q<HTMLElement>("[data-role=from]");
  const band = q<HTMLElement>(".time-band");
  const speeds = q<HTMLElement>(".seg");
  const axis = q<HTMLElement>(".time-axis");
  const ticks = root.querySelector("svg") as SVGSVGElement;
  const { span, events, utcOffsetMinutes: off } = d;
  const range = Math.max(1, span.to - span.from);
  const frac = (t: number) => (t - span.from) / range;
  const timeAt = (clientX: number) => {
    const r = strip.getBoundingClientRect();
    return span.from + Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * range;
  };

  // Ticks: how much happened when. Heights follow the square root of the count.
  const buckets = 200;
  const counts = histogram(events, span.from, span.to, buckets);
  const peak = Math.max(1, ...counts);
  counts.forEach((c, i) => {
    if (!c) return;
    const line = document.createElementNS(NS, "line");
    const x = ((i + 0.5) / buckets) * 1000;
    const h = 4 + 34 * Math.sqrt(c / peak);
    line.setAttribute("x1", String(x));
    line.setAttribute("x2", String(x));
    line.setAttribute("y1", "40");
    line.setAttribute("y2", String(40 - h));
    ticks.append(line);
  });
  // The axis: a label at the start of a day, as many as fit.
  const drawAxis = () => {
    axis.replaceChildren();
    const width = strip.clientWidth || 600;
    const dayPx = (86_400_000 / range) * width;
    const every = Math.max(1, Math.ceil(66 / Math.max(1, dayPx)));
    const first = startOfDay(span.from, off);
    let n = 0;
    for (let day = first + 86_400_000; day < span.to; day += 86_400_000, n++) {
      if (n % every !== 0 || frac(day) > 0.93) continue;
      const s = document.createElement("span");
      s.textContent = dayWords(day, off);
      s.style.left = `${frac(day) * 100}%`;
      axis.append(s);
    }
    if (frac(first + 86_400_000) > 0.1) {
      const s = document.createElement("span");
      s.textContent = dayWords(span.from, off);
      s.style.left = "0%";
      axis.append(s);
    }
  };
  drawAxis();
  new ResizeObserver(drawAxis).observe(strip);

  SPEEDS.forEach((s) => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "radio");
    b.dataset.id = String(s);
    b.textContent = `${s}x`;
    b.addEventListener("click", () => d.setSpeed(s));
    speeds.append(b);
  });
  speeds.addEventListener("keydown", (e) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = SPEEDS.indexOf(d.speed());
    const next = SPEEDS[(i + step + SPEEDS.length) % SPEEDS.length] as Speed;
    d.setSpeed(next);
    (speeds.querySelector(`[data-id="${next}"]`) as HTMLElement).focus();
  });
  play.addEventListener("click", () => d.togglePlay());
  live.addEventListener("click", () => d.goLive());

  // The strip is a slider: a press or a drag sets the moment (or the compare handle).
  let dragging: "at" | "from" | null = null;
  strip.addEventListener("pointerdown", (e) => {
    const t = timeAt(e.clientX);
    const which: "at" | "from" =
      d.compare() && Math.abs(t - d.from()) < Math.abs(t - d.moment()) ? "from" : "at";
    dragging = which;
    strip.setPointerCapture(e.pointerId);
    (which === "from" ? d.setFrom : d.setMoment)(t, false);
  });
  strip.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    (dragging === "from" ? d.setFrom : d.setMoment)(timeAt(e.clientX), false);
  });
  strip.addEventListener("pointerup", (e) => {
    if (!dragging) return;
    (dragging === "from" ? d.setFrom : d.setMoment)(timeAt(e.clientX), true);
    dragging = null;
  });
  for (const [handle, get, set] of [
    [at, d.moment, d.setMoment],
    [from, d.from, d.setFrom],
  ] as const) {
    handle.addEventListener("keydown", (e) => {
      if (e.key === " ") {
        e.preventDefault();
        d.togglePlay();
        return;
      }
      const t = stepMoment(events, get(), e.key, e.shiftKey, span);
      if (t === null) return;
      e.preventDefault();
      set(Math.max(span.from, Math.min(span.to, t)), true);
    });
  }

  const update = () => {
    const t = d.moment();
    const isLive = t >= span.to;
    const n = countAt(events, t);
    const text = `${momentWords(t, off)}${isLive ? ", now" : ""}`;
    words.textContent = isLive ? `Now: ${text.replace(", now", "")}` : text;
    at.style.left = `${frac(t) * 100}%`;
    at.setAttribute("aria-valuemin", String(span.from));
    at.setAttribute("aria-valuemax", String(span.to));
    at.setAttribute("aria-valuenow", String(Math.round(t)));
    at.setAttribute("aria-valuetext", `${text}; ${n} of ${events.length} events`);
    const comparing = d.compare();
    from.hidden = !comparing;
    band.hidden = !comparing;
    if (comparing) {
      const f = d.from();
      from.style.left = `${frac(f) * 100}%`;
      from.setAttribute("aria-valuemin", String(span.from));
      from.setAttribute("aria-valuemax", String(span.to));
      from.setAttribute("aria-valuenow", String(Math.round(f)));
      from.setAttribute("aria-valuetext", `since ${momentWords(f, off)}`);
      band.style.left = `${Math.min(frac(f), frac(t)) * 100}%`;
      band.style.width = `${Math.abs(frac(t) - frac(f)) * 100}%`;
      words.textContent = `${momentWords(Math.min(f, t), off)} to ${momentWords(Math.max(f, t), off)}${isLive ? " (now)" : ""}`;
    }
    play.textContent = d.playing() ? "Pause" : "Play";
    play.setAttribute("aria-label", d.playing() ? "Pause the replay" : "Play the replay");
    live.hidden = isLive;
    for (const b of speeds.querySelectorAll("button")) {
      const on = b.dataset.id === String(d.speed());
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = on ? 0 : -1;
    }
  };
  update();
  return { el: root, update, strip };
}
