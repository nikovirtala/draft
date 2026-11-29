/**
 * The repository's git hooks (AGENTS.md, "Setting up"): `pnpm install` makes git use `.githooks`, and its `commit-msg` hook runs
 * commitlint with the rules the pull request checks apply, so a message they would refuse is refused at the commit.
 */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

const REPO = path.resolve(import.meta.dirname, "..");
const HOOK = path.join(REPO, ".githooks", "commit-msg");
const INSTALL = path.join(REPO, "scripts", "install-git-hooks.sh");

function commitMsg(message: string): { status: number | null; out: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "commit-msg-"));
  const file = path.join(dir, "COMMIT_EDITMSG");
  fs.writeFileSync(file, message);
  const r = spawnSync("sh", [HOOK, file], { cwd: REPO, encoding: "utf8" });
  fs.rmSync(dir, { recursive: true, force: true });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  return r.stdout.trim();
}

describe("the commit-msg hook", () => {
  it("is executable, so git runs it", () => {
    expect(fs.statSync(HOOK).mode & 0o111).not.toBe(0);
  });
  it("accepts a message the pull request checks accept", () => {
    expect(commitMsg("feat(map): add the time bar to the map\n\nWhy it is needed.\n").status).toBe(
      0,
    );
  });
  it.each([
    [
      "a header over the length limit",
      `ci(e2e): ${"run the screenshots and the design checks after every end-to-end test, ".repeat(2)}and more\n`,
    ],
    ["a type that is not allowed", "update: change the map\n"],
    ["a subject in Start Case", "fix(map): Change The Arc Colours\n"],
    ["no type at all", "change the arc colours\n"],
  ])("refuses %s, as the pull request checks do", (_name, message) => {
    const r = commitMsg(message);
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/✖/);
  });
  it.each([
    "fixup! feat(map): add the time bar",
    "squash! feat(map): add the time bar",
    "amend! feat(map): add the time bar",
  ])("lets %s through, so git commit --fixup works (CI refuses them)", (message) => {
    expect(commitMsg(`${message}\n`).status).toBe(0);
  });
});

describe("scripts/install-git-hooks.sh, the root prepare script", () => {
  const repo = (): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hooks-repo-"));
    spawnSync("git", ["init", "--quiet", dir]);
    return dir;
  };
  it("is what pnpm install runs", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts.prepare).toBe("sh scripts/install-git-hooks.sh");
  });
  it("points git at .githooks, and again when it already does", () => {
    const dir = repo();
    for (let i = 0; i < 2; i++) expect(spawnSync("sh", [INSTALL], { cwd: dir }).status).toBe(0);
    expect(git(dir, "config", "--get", "core.hooksPath")).toBe(".githooks");
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it("leaves a hooks path someone set to something else, and says so", () => {
    const dir = repo();
    git(dir, "config", "core.hooksPath", ".husky");
    const r = spawnSync("sh", [INSTALL], { cwd: dir, encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("core.hooksPath is .husky");
    expect(git(dir, "config", "--get", "core.hooksPath")).toBe(".husky");
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it("does nothing outside a git work tree (a Docker build)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "no-repo-"));
    const r = spawnSync("sh", [INSTALL], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(dir) },
    });
    expect(r.status).toBe(0);
    expect(r.stderr).toBe("");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

/** A scratch repository with this repository's hooks and stub tools in node_modules/.bin that record their command lines. */
function hooksRepo(opts: { tools?: string[]; fail?: string } = {}): {
  dir: string;
  calls: () => string[];
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ark-hooks-"));
  spawnSync("git", ["init", "--quiet", dir]);
  fs.cpSync(path.join(REPO, ".githooks"), path.join(dir, ".githooks"), { recursive: true });
  const bin = path.join(dir, "node_modules", ".bin");
  fs.mkdirSync(bin, { recursive: true });
  const log = path.join(dir, "calls.log");
  for (const tool of ["adr", "issues", "commitlint"]) {
    const fail = opts.fail === tool ? "exit 1" : "exit 0";
    fs.writeFileSync(path.join(bin, tool), `#!/bin/sh\necho "${tool} $*" >> "${log}"\n${fail}\n`, {
      mode: 0o755,
    });
  }
  for (const tool of opts.tools ?? ["adr", "issues"]) {
    fs.mkdirSync(path.join(dir, "docs", tool), { recursive: true });
    fs.writeFileSync(path.join(dir, "docs", tool, `${tool}.toml`), "");
  }
  return {
    dir,
    calls: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []),
  };
}

function runHook(
  dir: string,
  hook: string,
  ...args: string[]
): { status: number | null; out: string } {
  const r = spawnSync("sh", [path.join(dir, ".githooks", hook), ...args], {
    cwd: dir,
    encoding: "utf8",
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

describe("adr's and issues' steps in .githooks (their own hooks install refuses, because core.hooksPath is set)", () => {
  it.each(["pre-commit", "pre-push", "post-merge"])("%s is executable, so git runs it", (hook) => {
    expect(fs.statSync(path.join(REPO, ".githooks", hook)).mode & 0o111).not.toBe(0);
  });
  it("runs each tool's step, as `<tool> hooks print` lists it", () => {
    const { dir, calls } = hooksRepo();
    for (const hook of ["pre-commit", "pre-push", "post-merge"])
      expect(runHook(dir, hook).status).toBe(0);
    expect(runHook(dir, "commit-msg", ".git/COMMIT_EDITMSG").status).toBe(0);
    expect(calls()).toEqual([
      "adr hooks run pre-commit",
      "issues hooks run pre-commit",
      "adr verify --base @{upstream} --ref HEAD --fetch-sources",
      "issues verify --base @{upstream} --ref HEAD --fetch-sources",
      "adr list --since ORIG_HEAD",
      "issues list --since ORIG_HEAD",
      "adr hooks trailers .git/COMMIT_EDITMSG",
      "issues hooks trailers .git/COMMIT_EDITMSG",
      `commitlint --cwd ${fs.realpathSync(dir)} --edit .git/COMMIT_EDITMSG`,
    ]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it("stops the commit when a tool's pre-commit step fails, and the message before commitlint when trailers fail", () => {
    const { dir, calls } = hooksRepo({ fail: "adr" });
    expect(runHook(dir, "pre-commit").status).not.toBe(0);
    expect(runHook(dir, "commit-msg", ".git/COMMIT_EDITMSG").status).not.toBe(0);
    expect(calls()).toEqual(["adr hooks run pre-commit", "adr hooks trailers .git/COMMIT_EDITMSG"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it("skips a tool whose log the repository doesn't have", () => {
    const { dir, calls } = hooksRepo({ tools: ["adr"] });
    expect(runHook(dir, "pre-commit").status).toBe(0);
    expect(calls()).toEqual(["adr hooks run pre-commit"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it("says so, and lets the commit through, when a tool isn't installed", () => {
    const { dir, calls } = hooksRepo();
    fs.rmSync(path.join(dir, "node_modules", ".bin", "issues"));
    const r = runHook(dir, "pre-commit");
    expect(r.status).toBe(0);
    expect(r.out).toContain(
      "issues is not installed here (run pnpm install), so its pre-commit step did not run",
    );
    expect(calls()).toEqual(["adr hooks run pre-commit"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("scripts/install-git-hooks.sh and the index merge drivers", () => {
  /** A repository whose .gitattributes names adr-index, with a stub adr whose doctor writes the driver unless told not to. */
  const driverRepo = (writes: boolean): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "driver-repo-"));
    spawnSync("git", ["init", "--quiet", dir]);
    fs.writeFileSync(path.join(dir, ".gitattributes"), "docs/adr/index.md merge=adr-index\n");
    const bin = path.join(dir, "node_modules", ".bin");
    fs.mkdirSync(bin, { recursive: true });
    const set = writes ? 'git config merge.adr-index.driver "adr index --merge"' : "true";
    fs.writeFileSync(
      path.join(bin, "adr"),
      `#!/bin/sh\necho "adr $*" >> calls.log\necho "adr: warning: core.hooksPath is set" >&2\n${set}\n`,
      { mode: 0o755 },
    );
    fs.writeFileSync(path.join(bin, "issues"), '#!/bin/sh\necho "issues $*" >> calls.log\n', {
      mode: 0o755,
    });
    return dir;
  };
  it("installs the driver .gitattributes names, quietly, and only that one", () => {
    const dir = driverRepo(true);
    const r = spawnSync("sh", [INSTALL], { cwd: dir, encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stderr).toBe("");
    expect(git(dir, "config", "--get", "merge.adr-index.driver")).toBe("adr index --merge");
    expect(fs.readFileSync(path.join(dir, "calls.log"), "utf8")).toBe("adr doctor --fix-clone\n");
    // A second install finds the driver and runs nothing.
    spawnSync("sh", [INSTALL], { cwd: dir });
    expect(fs.readFileSync(path.join(dir, "calls.log"), "utf8")).toBe("adr doctor --fix-clone\n");
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it("shows doctor's own words when the driver is still missing", () => {
    const dir = driverRepo(false);
    const r = spawnSync("sh", [INSTALL], { cwd: dir, encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("adr doctor --fix-clone did not install the merge driver adr-index");
    expect(r.stderr).toContain("adr: warning: core.hooksPath is set");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
