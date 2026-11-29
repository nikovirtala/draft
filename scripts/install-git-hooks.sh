#!/bin/sh
# Makes git use the repository's hooks (.githooks: commitlint, and adr's and issues' steps through .githooks/ark.sh), and
# installs the index merge drivers that .gitattributes names (adr-index, issues-index), so a rebase resolves the committed
# index.md files instead of stopping on them. Run by `pnpm install` (the root `prepare` script), so every clone and every
# worktree with its packages installed has them. Does nothing outside a git work tree (a Docker build, a tarball), and
# leaves a core.hooksPath that someone set to something else as it is, with a warning.
set -eu
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || exit 0
current=$(git config --get core.hooksPath || true)
case "$current" in
  "" | .githooks)
    git config core.hooksPath .githooks
    ;;
  *)
    echo "install-git-hooks: core.hooksPath is $current, not .githooks; left as it is, so the commit-msg hook (commitlint) does not run" >&2
    ;;
esac

# The merge drivers live in the clone's .git/config, which no commit carries. `<tool> doctor --fix-clone` writes them; it
# also warns that it can't install the tool's own hooks, because core.hooksPath is set, which is expected here (the hooks
# above run the tools' steps), so its output is shown only when the driver is still missing afterwards.
root=$(git rev-parse --show-toplevel)
for tool in adr issues; do
  bin="$root/node_modules/.bin/$tool"
  [ -x "$bin" ] || continue
  grep -q "merge=$tool-index" "$root/.gitattributes" 2>/dev/null || continue
  [ -n "$(git config --get "merge.$tool-index.driver" || true)" ] && continue
  out=$("$bin" doctor --fix-clone 2>&1 || true)
  if [ -z "$(git config --get "merge.$tool-index.driver" || true)" ]; then
    echo "install-git-hooks: $tool doctor --fix-clone did not install the merge driver $tool-index, so a rebase stops on its index.md:" >&2
    printf '%s\n' "$out" >&2
  fi
done
