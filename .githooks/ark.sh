#!/bin/sh
# Runs one git hook's step for each ark tool this repository uses (adr for docs/adr, issues for docs/issues), from
# node_modules, the version the root package.json pins. The tools' own `hooks install` writes nothing here, because
# core.hooksPath points at .githooks, so these hooks run what `<tool> hooks print` lists. Sourced by the hooks in this
# directory: `ark_step <hook> <args...>`.
ark_root=$(git rev-parse --show-toplevel) || exit 1

ark_step() {
  hook=$1
  shift
  status=0
  for tool in adr issues; do
    case "$tool" in
      adr) config="$ark_root/docs/adr/adr.toml" ;;
      issues) config="$ark_root/docs/issues/issues.toml" ;;
    esac
    [ -f "$config" ] || continue
    bin="$ark_root/node_modules/.bin/$tool"
    if [ ! -x "$bin" ]; then
      echo "$hook: $tool is not installed here (run pnpm install), so its $hook step did not run" >&2
      continue
    fi
    case "$hook" in
      pre-commit) "$bin" hooks run pre-commit || status=$? ;;
      commit-msg) "$bin" hooks trailers "$@" || status=$? ;;
      pre-push) "$bin" verify --base '@{upstream}' --ref HEAD --fetch-sources || status=$? ;;
      post-merge) "$bin" list --since ORIG_HEAD || true ;;
    esac
    [ "$status" -eq 0 ] || return "$status"
  done
  return 0
}
