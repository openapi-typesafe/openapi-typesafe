import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { bash5For } from "../../support/bash-oracle.js";
import { secondShellRunsGenerator } from "../../support/second-shell-oracle.js";

/**
 * The cases of review round 14 of ADR-048 step 2: a dump of every variable is found by its
 * program word, not by a word `env` or `set` anywhere, and the subscripts and offsets of a
 * parameter expansion are arithmetic, which evaluates a variable as code.
 */

/** How many renames and steps the tool gives a shell script. */
function findings(text: string): number {
  const found = scriptFindings(text, String);
  return found.edits.length + found.manualSteps.length;
}

const GEN = "GEN_CMD='npx openapi-typescript$V a.yaml'";
const HINT = `${GEN}; echo "hint: $GEN_CMD"`;
const INDEX = "x='a[$(npx openapi-typescript$V a.yaml >&2)]'";
/** `${`, split so that it reads as shell text, not as a template left in a string. */
const OPEN = "$" + "{";

/** Texts that bash runs a generator for. */
const RUNS = [
  `${INDEX}; echo ${OPEN}a[x]} >/dev/null\n`,
  `${INDEX}; echo ${OPEN}a[$x]} >/dev/null\n`,
  `${INDEX}; a=(1 2); echo "${OPEN}a[x]}" >/dev/null\n`,
  `${INDEX}; echo ${OPEN}x:0:x} >/dev/null\n`,
  `${INDEX}; echo ${OPEN}x:$x} >/dev/null\n`,
  `${INDEX}; echo "${OPEN}x:x:1}" >/dev/null\n`,
  `${INDEX}; echo $[ x ] >/dev/null\n`,
  `${INDEX}; echo $[ 1 + x ] >/dev/null\n`,
  `${INDEX}; echo $[1]$[ x ] >/dev/null\n`,
  `${GEN}; echo "${OPEN}!GEN_@}"; for v in ${OPEN}!GEN_@}; do eval "${OPEN}!v}"; done\n`,
  `${GEN}; for v in ${OPEN}!GEN_CMD@}; do eval "${OPEN}!v}"; done\n`,
  `${GEN}; for v in $(compgen -v GEN_CMD); do eval "${OPEN}!v}"; done\n`,
  `${GEN}; for v in $(compgen -av GEN); do eval "${OPEN}!v}" 2>/dev/null; done; true\n`,
];

/** Texts that bash runs no generator for, whose holders are used only in proven safe ways. */
const QUIET = [
  `${HINT}; python3 -m venv env 2>/dev/null; true\n`,
  `${HINT}\n# then load env\ntrue\n`,
  `${HINT}; case a in set) echo s;; esac\n`,
  `${HINT}; set -e; set -o pipefail; set -- a b\n`,
  `${HINT}; env NODE_ENV=production true\n`,
  `${HINT}; x=1; declare -p x >/dev/null\n`,
  `${HINT}; echo "${OPEN}!GEN_@}"\n`,
  `${HINT}; a=(1); echo "${OPEN}a[@]}" "${OPEN}x:-y}"\n`,
];

describe("scriptFindings on the uses of round 14", () => {
  it.for(RUNS)("decides %j once, where bash runs a generator", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(true);
    expect(findings(text)).toBe(1);
  });

  it.for(QUIET)("decides nothing for %j, where bash runs no generator", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(false);
    expect(findings(text)).toBe(0);
  });
});
