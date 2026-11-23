#!/usr/bin/env bash
# Full compatibility run (ENGINEERING_PLAN 2.2-2.5): generate with the two golden generators and the
# current workspace build, compare, and render the reports. With option sets "all", the opt-in
# flags are checked too (roadmap plan §4): their output must not compile worse than without them.
#
# Usage: scripts/run-compat.sh [corpus] [option-sets] [shard]
#        defaults: 200 all, no shard  (corpus: a number or "all"; shard: <index>/<count>)
# Needs: scripts/prepare-generators.sh, `pnpm harness fetch --corpus <corpus>`, and a built
#        packages/openapi-typesafe. Every harness command writes its own log to .logs/harness.
#
# With a shard (the CI full run, ADR-038), only that shard of the corpus is generated and compared,
# and the reports are left out: scripts/merge-compat.sh renders them from the results of every
# shard. The exit code still says whether this shard passed the gate.
set -euo pipefail

HARNESS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly HARNESS_DIR
readonly GENERATORS_DIR="${HARNESS_DIR}/.cache/compat/generators"
readonly CURRENT_CLI="../../packages/openapi-typesafe/bin/cli.js"
readonly FORK_BASE_CLI="${GENERATORS_DIR}/fork-base/packages/openapi-typescript/bin/cli.js"
readonly CORPUS="${1:-200}"
readonly OPTION_SETS="${2:-all}"
readonly SHARD="${3:-}"
# Heap of the harness process, set so the type checks do not depend on the machine's default
# (about a quarter of its memory). The largest check, Microsoft Graph beta with --enum, runs out of
# memory with 3 GB and passes with 4 GB (2026-11-23); 8 GB doubles that and fits the 16 GB runner,
# where only one TypeScript program is built at a time. Generator runs are child processes with
# their own heap.
readonly HARNESS_HEAP_MB=8192
# shellcheck source=compat-labels.sh
source "${HARNESS_DIR}/scripts/compat-labels.sh"
# shellcheck source=compat-exit.sh
source "${HARNESS_DIR}/scripts/compat-exit.sh"

cd "${HARNESS_DIR}"

harness() {
  node --max-old-space-size="${HARNESS_HEAP_MB}" src/cli/main.ts "$@"
}

# generate <label> <cli> <option-sets> [extra generate options]
generate() {
  if [[ -n "${SHARD}" ]]; then
    harness generate --label "$1" --cli "$2" --corpus "${CORPUS}" --option-sets "$3" \
      --shard "${SHARD}" "${@:4}"
  else
    harness generate --label "$1" --cli "$2" --corpus "${CORPUS}" --option-sets "$3" "${@:4}"
  fi
}

# The reports need every case, so a shard leaves them to merge-compat.sh.
# report <golden> <candidate> [extra report options]
report() {
  if [[ -z "${SHARD}" ]]; then
    harness report --golden "$1" --candidate "$2" "${@:3}"
  fi
}

generate "${FORK_BASE_LABEL}" "${FORK_BASE_CLI}" "${OPTION_SETS}"
generate "${UPSTREAM_LABEL}" \
  "${GENERATORS_DIR}/upstream-7.13.0/node_modules/openapi-typescript/bin/cli.js" "${OPTION_SETS}"
# The fork-base run of each case, earlier in this job on the same runner, sets the time limit of
# the current build's run of that case (ADR-038, 2026-11-23).
generate "${CURRENT_LABEL}" "${CURRENT_CLI}" "${OPTION_SETS}" --reference "${FORK_BASE_LABEL}"
# The runs above share the runner with each other, so one ratio can double on a busy night. Each
# case the current build ran more than twice as slow as the fork base is timed again here, both
# generators one after the other with nothing else running; compare fails it only if that agrees.
harness remeasure --golden "${FORK_BASE_LABEL}" --golden-cli "${FORK_BASE_CLI}" \
  --candidate "${CURRENT_LABEL}" --cli "${CURRENT_CLI}"

status=0
# Release gate: the current code must match the fork base. Findings are reported, not fatal, so the
# report is still rendered; a harness error ends the run.
harness compare --golden "${FORK_BASE_LABEL}" --candidate "${CURRENT_LABEL}" --types \
  || { accept_findings $?; status=1; }
report "${FORK_BASE_LABEL}" "${CURRENT_LABEL}"
# Documentation only: changes between the fork base and the last published upstream release, so
# findings do not fail the run. Exact: the intentional differences are fixes of openapi-typesafe,
# which neither generator has, so applied to the 7.13.0 text they would invent a difference where
# the bytes are the same.
harness compare --golden "${UPSTREAM_LABEL}" --candidate "${FORK_BASE_LABEL}" --types --exact \
  || accept_findings $?
report "${UPSTREAM_LABEL}" "${FORK_BASE_LABEL}" --exact
# Opt-in flags: the golden generators do not have them, so the current build is checked against its
# own output without the flag. Only with the whole matrix, to keep the per-PR run short.
if [[ "${OPTION_SETS}" == "all" ]]; then
  generate "${OPT_IN_LABEL}" "${CURRENT_CLI}" opt-in --reference "${FORK_BASE_LABEL}"
  harness check-opt-in --label "${OPT_IN_LABEL}" || { accept_findings $?; status=1; }
fi
exit "${status}"
