/**
 * Folds the map preview's fixture from draft's own records: the issues' and the decisions' event
 * logs (docs/issues/events, docs/adr/events) and the commits of this repository, plus the two
 * chains of the evening of 23 November that the CausalTrace preview draws (the cascade and the
 * lost notes). Run it with `pnpm --filter @nikovirtala/draft-desktop map:fixture`.
 *
 * Nothing personal is kept: no author, no e-mail, no actor. A commit's author is dropped and a
 * record's titles are kept because they are the work's own words. The layout is run to rest here
 * and stored, so the canvas never lays anything out.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { daysOf, foldAll, pack } from "../../../docs/design-system/components/Map/src/fold.ts";
import { layoutIds } from "../../../docs/design-system/components/Map/src/layout.ts";
import {
  FAILED,
  type Fixture,
  type FixtureEvent,
  IDLE,
  KINDS,
  MOVED,
  REVIEW,
  SETTLED,
  WAITING,
} from "../../../docs/design-system/components/Map/src/types.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const out = `${root}docs/design-system/components/Map/fixture.json`;
/** The last commit the fold reads, so the fixture stays the same as the repository grows. */
const LOG_END = "d839547123f3851fb884780776a9aca8560aa17c";
const OFFSET = 120;
const WORLD = { width: 900, height: 540 };
const kindIndex = (name: (typeof KINDS)[number]): number => KINDS.indexOf(name);

interface Draft {
  id: string;
  name: string;
  kind: number;
  events: { t: number; state: number; loop: 0 | 1; src: string; label: string; key: string }[];
}

const items = new Map<string, Draft>();
const refs: [string, string][] = [];
const causeKeys: [string, string][] = []; // [cause event key, effect event key]
const commands: {
  key: string;
  t: number;
  label: string;
  src: string;
  effect: string[];
  cause: string[];
}[] = [];

/** A name is the work's own words; a person's or an owner's name in it is dropped. */
const scrub = (text: string): string =>
  text.replace(/\b[\w.-]*(niko|virtala)[\w.-]*\//gi, "").replace(/[\w.+-]+@[\w.-]+/g, "");

function item(id: string, name: string, kind: (typeof KINDS)[number]): Draft {
  let d = items.get(id);
  if (!d) {
    d = { id, name: scrub(name), kind: kindIndex(kind), events: [] };
    items.set(id, d);
  }
  return d;
}
function event(
  d: Draft,
  key: string,
  t: number,
  state: number,
  label: string,
  src: string,
  loop: 0 | 1 = 0,
) {
  d.events.push({ t, state, loop, src, label, key });
}

// ---------------------------------------------------------------- the records (issues, decisions)

interface Rec {
  subject: string;
  type: string;
  at: string;
  data?: Record<string, unknown>;
}
/** The event files of a log as they were at `LOG_END`, so the fixture never changes as the repository grows. */
function records(dir: string): Rec[] {
  const base = `docs/${dir}/events/`;
  const names = execFileSync("git", ["ls-tree", "-r", "--name-only", LOG_END, base], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\n")
    .filter((n) => n.endsWith(".yaml"));
  const all = names.map(
    (name) =>
      parse(
        execFileSync("git", ["show", `${LOG_END}:${name}`], { cwd: root, encoding: "utf8" }),
      ) as Rec,
  );
  return all.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}
const ms = (at: unknown): number => Date.parse(String(at));
const DAY = 86_400_000;

const issueRecords = records("issues");
const openedOrder = issueRecords.filter((r) => r.type === "opened");
const number = new Map(openedOrder.map((r, i) => [r.subject, i + 1]));
for (const r of issueRecords) {
  const title = String(r.data?.title ?? "");
  if (r.type === "opened") {
    const d = item(`issue/${r.subject}`, `?${number.get(r.subject)} ${title}`, "issue");
    event(d, `issue/${r.subject}:opened`, ms(r.at), IDLE, "opened", "issues");
    event(d, `issue/${r.subject}:quiet`, ms(r.at) + DAY, IDLE, "quiet for a day", "issues", 1);
  }
}
for (const r of issueRecords) {
  const d = items.get(`issue/${r.subject}`);
  if (!d) continue;
  if (r.type === "started") {
    dropQuiet(d, ms(r.at));
    event(d, `issue/${r.subject}:started`, ms(r.at), MOVED, "started", "issues");
  }
  if (r.type === "closed") {
    dropQuiet(d, ms(r.at));
    event(d, `issue/${r.subject}:closed`, ms(r.at), SETTLED, "closed", "issues");
  }
  if (r.type === "linked" && r.data?.to)
    refs.push([`issue/${r.subject}`, `issue/${String(r.data.to)}`]);
}
function dropQuiet(d: Draft, t: number) {
  d.events = d.events.filter((e) => !(e.label === "quiet for a day" && e.t >= t));
}

const adrRecords = records("adr");
for (const r of adrRecords) {
  if (r.type === "proposed") {
    const d = item(`adr/${r.subject}`, String(r.data?.title ?? ""), "decision");
    event(d, `adr/${r.subject}:proposed`, ms(r.at), WAITING, "proposed", "adr");
  }
}
for (const r of adrRecords) {
  const d = items.get(`adr/${r.subject}`);
  if (!d) continue;
  if (r.type === "accepted")
    event(d, `adr/${r.subject}:accepted`, ms(r.at), SETTLED, "accepted", "adr");
  if (r.type === "superseded")
    event(d, `adr/${r.subject}:superseded`, ms(r.at), SETTLED, "superseded", "adr");
  if (r.type === "linked" && r.data?.to)
    refs.push([`adr/${r.subject}`, `adr/${String(r.data.to)}`]);
}

// ---------------------------------------------------------------- the commits: changes and sessions

interface Commit {
  t: number;
  subject: string;
  session: string | null;
  issues: string[];
  adrs: string[];
  closes: string[];
  accepts: string[];
}
const raw = execFileSync(
  "git",
  ["log", LOG_END, "--reverse", "--format=%x1e%at%x1f%s%x1f%B", "--no-merges"],
  { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
);
const commits: Commit[] = raw
  .split("\x1e")
  .filter(Boolean)
  .map((chunk) => {
    const [ct, subject, body] = chunk.split("\x1f") as [string, string, string];
    const lines = body.split("\n");
    const val = (key: string) =>
      lines.filter((l) => l.startsWith(`${key}: `)).map((l) => l.slice(key.length + 2).trim());
    const issueIds = val("Issue");
    const issueEvents = val("Issue-Event");
    const adrIds = val("ADR");
    const adrEvents = val("ADR-Event");
    return {
      t: Number(ct) * 1000,
      subject,
      session: val("Claude-Session")[0]?.split("/").pop() ?? null,
      issues: issueIds,
      adrs: adrIds,
      closes: issueIds.filter((_, i) => issueEvents[i] === "closed"),
      accepts: adrIds.filter((_, i) => adrEvents[i] === "accepted"),
    };
  });

const GAP = 45 * 60_000;
const groups: Commit[][] = [];
for (const c of commits) {
  const last = groups[groups.length - 1];
  if (last && c.t - (last[last.length - 1] as Commit).t <= GAP) last.push(c);
  else groups.push([c]);
}
const sessions = new Map<string, { first: number; last: number; groups: Set<string> }>();
groups.forEach((g, gi) => {
  const first = g[0] as Commit;
  const last = g[g.length - 1] as Commit;
  const id = `change:${gi}`;
  const name = last.subject.replace(/^[a-z]+(\([^)]*\))?!?: /, "");
  const d = item(id, name, "pull request");
  event(d, `${id}:open`, first.t, MOVED, "work began", "git");
  event(d, `${id}:review`, last.t, REVIEW, "pushed", "git");
  event(d, `${id}:merged`, last.t + 20 * 60_000, SETTLED, "landed", "GitHub");
  causeKeys.push([`${id}:open`, `${id}:review`], [`${id}:review`, `${id}:merged`]);
  for (const c of g) {
    for (const i of c.issues) {
      if (items.has(`issue/${i}`)) refs.push([id, `issue/${i}`]);
    }
    for (const a of c.adrs) {
      if (items.has(`adr/${a}`)) refs.push([id, `adr/${a}`]);
    }
    for (const i of c.closes) {
      if (items.has(`issue/${i}`)) causeKeys.push([`${id}:merged`, `issue/${i}:closed`]);
    }
    for (const a of c.accepts) {
      if (items.has(`adr/${a}`)) causeKeys.push([`${id}:merged`, `adr/${a}:accepted`]);
    }
    if (c.session) {
      const s = sessions.get(c.session) ?? { first: c.t, last: c.t, groups: new Set() };
      s.first = Math.min(s.first, c.t);
      s.last = Math.max(s.last, c.t);
      s.groups.add(id);
      sessions.set(c.session, s);
    }
  }
});
let sessionNo = 0;
for (const [, s] of [...sessions].sort((a, b) => a[1].first - b[1].first)) {
  sessionNo++;
  const id = `session:${sessionNo}`;
  const d = item(id, `Claude session ${sessionNo}`, "session");
  event(d, `${id}:start`, s.first, MOVED, "session started", "Claude");
  event(d, `${id}:end`, s.last + 15 * 60_000, SETTLED, "session ended", "Claude");
  for (const g of s.groups) refs.push([id, g]);
}

// ---------------------------------------------------------------- the evening of 23 November

const at = (hh: number, mm: number): number => Date.UTC(2026, 10, 23, hh, mm) - OFFSET * 60_000;
{
  const pr50 = item("chain:pr50", "#50 prompt and interrupt previews", "pull request");
  const wait = item("chain:wait", "wait for #50", "signal");
  const session = item("chain:session", "Kiro session (rebase)", "session");
  const pr51 = item("chain:pr51", "#51 show Kiro Remote's change feed", "pull request");
  const issue = item("chain:issue", "issue closed by #51", "issue");
  event(pr50, "c:50merged", at(20, 25), SETTLED, "#50 merged", "GitHub");
  event(wait, "c:waitfired", at(20, 25), MOVED, "wait fired", "kiro-remote");
  event(session, "c:woke", at(20, 26), MOVED, "woke, rebased", "Kiro session");
  event(pr51, "c:checks", at(20, 40), REVIEW, "checks passed", "CI");
  event(pr51, "c:51merged", at(21, 9), SETTLED, "#51 merged", "GitHub");
  event(issue, "c:issueclosed", at(21, 9), SETTLED, "issue closed", "issues");
  causeKeys.push(
    ["c:50merged", "c:waitfired"],
    ["c:waitfired", "c:woke"],
    ["c:woke", "c:checks"],
    ["c:checks", "c:51merged"],
    ["c:51merged", "c:issueclosed"],
  );
  commands.push({
    key: "c:merge51",
    t: at(21, 9) - 1000,
    label: "› merge",
    src: "you",
    cause: ["c:checks"],
    effect: ["c:51merged"],
  });
  refs.push(
    ["chain:pr51", "chain:pr50"],
    ["chain:wait", "chain:pr50"],
    ["chain:session", "chain:wait"],
    ["chain:pr51", "chain:session"],
    ["chain:issue", "chain:pr51"],
  );

  const pr52 = item("chain:pr52", "#52 map graph, three bugs fixed", "pull request");
  const kiro = item("chain:kiro", "Kiro session (3 bugs)", "session");
  const bugs = item("chain:bugs", "3 bugs opened", "issue");
  const notes = item("chain:notes", "3 notes to the session", "thread");
  event(kiro, "l:launched", at(20, 31), MOVED, "session launched", "Claude");
  event(pr52, "l:52opened", at(20, 44), REVIEW, "#52 opened", "Kiro session");
  event(bugs, "l:bugs", at(20, 44), MOVED, "3 bugs opened", "Kiro session");
  event(notes, "l:queued", at(21, 2), WAITING, "3 queued", "kiro-remote");
  event(pr52, "l:52merged", at(21, 13), SETTLED, "#52 merged", "GitHub");
  event(kiro, "l:deleted", at(21, 14), IDLE, "deleted", "Kiro session");
  event(notes, "l:lost", at(21, 14) + 1000, FAILED, "3 lost", "kiro-remote", 1);
  causeKeys.push(
    ["l:launched", "l:52opened"],
    ["l:launched", "l:bugs"],
    ["l:52opened", "l:52merged"],
    ["l:queued", "l:lost"],
    ["l:deleted", "l:lost"],
  );
  commands.push(
    {
      key: "l:screenshot",
      t: at(20, 30),
      label: "› send screenshot",
      src: "you",
      cause: [],
      effect: ["l:launched"],
    },
    {
      key: "l:launch",
      t: at(20, 31) - 1000,
      label: "› launch session",
      src: "Claude",
      cause: [],
      effect: ["l:launched"],
    },
    {
      key: "l:send",
      t: at(21, 2) - 1000,
      label: "› send 3 notes",
      src: "Claude",
      cause: [],
      effect: ["l:queued"],
    },
    {
      key: "l:merge",
      t: at(21, 13) - 1000,
      label: "› merge",
      src: "you",
      cause: [],
      effect: ["l:52merged"],
    },
  );
  refs.push(
    ["chain:pr52", "chain:kiro"],
    ["chain:bugs", "chain:pr52"],
    ["chain:notes", "chain:kiro"],
    ["chain:kiro", "chain:bugs"],
  );
}

// ---------------------------------------------------------------- fold

const drafts = [...items.values()]
  .filter((d) => d.events.length > 0)
  .sort(
    (a, b) =>
      (a.events[0] as { t: number }).t - (b.events[0] as { t: number }).t ||
      a.id.localeCompare(b.id),
  );
const index = new Map(drafts.map((d, i) => [d.id, i]));
type Flat = {
  t: number;
  item: number;
  state: number;
  loop: 0 | 1;
  src: string;
  label: string;
  key: string;
  order: number;
};
const flat: Flat[] = [];
drafts.forEach((d, i) => {
  d.events.forEach((e, k) => {
    flat.push({ ...e, item: i, order: k });
  });
});
for (const c of commands)
  flat.push({
    t: c.t,
    item: -1,
    state: 0,
    loop: 0,
    src: c.src,
    label: c.label,
    key: c.key,
    order: 0,
  });
flat.sort((a, b) => a.t - b.t || a.item - b.item || a.order - b.order);
const eventIndex = new Map(flat.map((e, i) => [e.key, i]));
const causes: number[][] = flat.map(() => []);
const link = (from: string, to: string) => {
  const a = eventIndex.get(from);
  const b = eventIndex.get(to);
  if (a !== undefined && b !== undefined && a < b) (causes[b] as number[]).push(a);
};
for (const [a, b] of causeKeys) link(a, b);
for (const c of commands) {
  for (const x of c.cause) link(x, c.key);
  for (const y of c.effect) link(c.key, y);
}
const events: FixtureEvent[] = flat.map((e, i) => ({
  t: e.t,
  item: e.item,
  state: e.state,
  loop: e.loop,
  causes: [...new Set(causes[i])].sort((a, b) => a - b),
  src: e.src,
  label: e.label,
}));

const pairs = new Map<string, [number, number]>();
for (const [a, b] of refs) {
  const x = index.get(a);
  const y = index.get(b);
  if (x === undefined || y === undefined || x === y) continue;
  pairs.set(x < y ? `${x}:${y}` : `${y}:${x}`, [x, y]);
}
const refList = [...pairs.values()].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
const placed = layoutIds(
  drafts.map((d) => d.id),
  refList,
  WORLD,
);
const from = (events[0] as FixtureEvent).t;
const to = (events[events.length - 1] as FixtureEvent).t;
const n = drafts.length;
const snapshots: string[] = [];
for (let i = 0; i < events.length; i++) snapshots.push(pack(foldAll(events, n, i + 1)));

const fixture: Fixture = {
  version: 1,
  source:
    "docs/issues and docs/adr event logs, this repository's commits grouped into changes and sessions, and the two chains of 23 November 2026 from the CausalTrace preview",
  span: { from, to },
  now: to,
  utcOffsetMinutes: OFFSET,
  world: WORLD,
  kinds: KINDS,
  items: drafts.map((d, i) => ({
    id: d.id,
    name: d.name,
    kind: d.kind,
    x: placed.x[i] as number,
    y: placed.y[i] as number,
  })),
  refs: refList,
  events,
  snapshots,
  days: daysOf(events, n, from, to, OFFSET),
};
writeFileSync(out, `${JSON.stringify(fixture)}\n`);
const dayCount = Math.round((to - from) / DAY);
console.log(
  `${n} items, ${refList.length} refs, ${events.length} events over ${dayCount} days -> ${out}`,
);
