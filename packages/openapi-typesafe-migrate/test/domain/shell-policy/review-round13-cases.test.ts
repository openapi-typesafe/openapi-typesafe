import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { bash5For } from "../../support/bash-oracle.js";
import { secondShellRunsGenerator } from "../../support/second-shell-oracle.js";

/**
 * The cases of review round 13 of ADR-048 step 2, by the rule that the destination analysis
 * concludes "safe" only when it is certain: a list of names by a prefix or a dump of every
 * variable names a variable without spelling it, arithmetic evaluates a variable as code, and
 * more files are read by the tools that run them.
 */

/** How many renames and steps the tool gives a shell script. */
function findings(text: string): number {
  const found = scriptFindings(text, String);
  return found.edits.length + found.manualSteps.length;
}

const GEN = "GEN_CMD='npx openapi-typescript$V a.yaml'";
const VALUE = "x='npx openapi-typescript$V a.yaml'";
const INDEX = "x='a[$(npx openapi-typescript$V a.yaml)]'";

/** Variables named by a list of names or a dump, which bash runs. */
const ENUMERATED = [
  `${GEN}; for v in $(compgen -v GEN_); do eval "\${!v}"; done\n`,
  `${GEN}; for v in $(compgen -A variable G); do eval "\${!v}"; done\n`,
  `${GEN}; for v in \${!GEN_@}; do eval "\${!v}"; done\n`,
  `${GEN}; for v in \${!GE*}; do eval "\${!v}"; done\n`,
  `${GEN}; set | sed -n "s/^GEN_CMD='\\(.*\\)'$/\\1/p" | sh\n`,
  `${GEN}; set | sed -n "s/^GEN_[A-Z]*='\\(.*\\)'$/\\1/p" | sh\n`,
  `${GEN}; p=G; for v in $(compgen -v "$p"); do eval "\${!v}"; done\n`,
  `${GEN}; declare -p | grep -q x; set | sed -n "s/^GEN_CMD='\\(.*\\)'$/\\1/p" | sh\n`,
];

/** Arithmetic that evaluates the value of `$x`, whose index runs a command. */
const ARITHMETIC = [
  `${INDEX}; echo $((x))\n`,
  `${INDEX}; echo $[x]\n`,
  `${INDEX}; rm -f "$((x + 1))"\n`,
];

/** Files that a tool runs without the script naming them to it. */
const IMPLICIT = [
  `${VALUE}; printf 'FROM alpine\\nRUN %s\\n' "$x" > Dockerfile; docker build -q .\n`,
  `${VALUE}; printf 'FROM alpine\\nRUN %s\\n' "$x" > Containerfile\n`,
  `${VALUE}; printf 'gen: %s\\n' "$x" > Procfile; true\n`,
  `${VALUE}; printf 'repos:\\n- hooks:\\n  - entry: %s\\n' "$x" > .pre-commit-config.yaml\n`,
  `${VALUE}; printf 'pre-commit:\\n  commands: {g: {run: %s}}\\n' "$x" > lefthook.yml\n`,
  `${VALUE}; printf 'services: {g: {command: %s}}\\n' "$x" > d/compose.yaml\n`,
  `${VALUE}; printf 'services: {g: {command: %s}}\\n' "$x" > docker-compose.yml\n`,
  `${VALUE}; mkdir -p .ssh; printf 'Host h\\n  ProxyCommand %s\\n' "$x" > .ssh/config\n`,
  `${VALUE}; git config core.hooksPath hooks; echo "$x" > hooks/d/pre-commit\n`,
  `${VALUE}; git config core.hooksPath "$D"; echo "$x" > g.txt\n`,
  // Files of one name are decided once for all their folders, by the places of that name.
  `${VALUE}; echo "$x" > d/g.sh; echo "$x" > e/g.sh; cd d; "$SH" g.sh\n`,
];

/** Texts that bash runs no generator for, whose holders are used only in proven safe ways. */
const QUIET = [
  `${GEN}; for v in $(compgen -v OTHER_); do eval "\${!v}"; done\n`,
  `${GEN}; for v in \${!OTHER_@}; do eval "\${!v}"; done\n`,
  `${GEN}; compgen -c GEN | sh\n`,
  `${GEN}; echo "\${!GEN_@}"\n`,
  `${GEN}; set -e; echo "$GEN_CMD" > /dev/null\n`,
  `${VALUE}; echo $((1 + 2)) "$x"\n`,
  `${VALUE}; echo "$x" > Dockerfile.md\n`,
  `${VALUE}; echo "$x" > d/g.sh; echo "$x" > e/g.sh; rm d/g.sh e/g.sh\n`,
  `${VALUE}; git config core.hooksPath hooks; echo "$x" > hooksx/pre-commit\n`,
];

describe("scriptFindings on the uses of round 13", () => {
  it.for([...ENUMERATED, ...ARITHMETIC, ...IMPLICIT])("decides %j once", (text) => {
    expect(findings(text)).toBe(1);
  });

  it.for([...ENUMERATED, ...ARITHMETIC])(
    "finds that bash runs a generator for %j",
    (text, context) => {
      expect(secondShellRunsGenerator(bash5For(context), text)).toBe(true);
    },
  );

  it.for(QUIET)("decides nothing for %j, where bash runs no generator", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(false);
    expect(findings(text)).toBe(0);
  });
});
