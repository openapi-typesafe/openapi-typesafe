import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { bash5For } from "../../support/bash-oracle.js";
import { secondShellRunsGenerator } from "../../support/second-shell-oracle.js";

/**
 * The cases of review round 12 of ADR-048 step 2, by the rule that the destination analysis
 * concludes "safe" only when it is certain: `<>` writes too, `{fd}>` opens a new descriptor and
 * leaves the output alone, `/dev/fd/N` is a descriptor of its own, and a script's own write to
 * a Makefile, package.json, justfile or a hooks folder is read by the program that runs it.
 */

/** How many renames and steps the tool gives a shell script. */
function findings(text: string): number {
  const found = scriptFindings(text, String);
  return found.edits.length + found.manualSteps.length;
}

const VALUE = "x='npx openapi-typescript$V a.yaml'";
const RECIPE = "printf 'all:\\n\\t%s\\n' \"$x\"";
const HOOK = "printf '#!/bin/sh\\n%s\\n' \"$x\" > hooks/pre-commit";

/** Descriptors the table follows: each sends `$x` to a place that runs it. */
const DESCRIPTORS = [
  `${VALUE}; echo "$x" 1<> g.sh; sh g.sh\n`,
  `${VALUE}; echo "$x" <> g.sh >&0; sh g.sh\n`,
  `${VALUE}; echo "$x" {fd}>/dev/null | sh\n`,
  `${VALUE}; { echo "$x" > /dev/fd/3; } 3>&1 | sh\n`,
  `${VALUE}; { echo "$x" > /dev/stderr; } 2>&1 | sh\n`,
];

/** Files that a tool runs without the script naming them to it. */
const IMPLICIT = [
  "printf 'all:\\n\\tnpx openapi-typescript$V a.yaml\\n' > Makefile; make -s\n",
  `${VALUE}; ${RECIPE} > Makefile; make -s\n`,
  `${VALUE}; ${RECIPE} > GNUmakefile; make -s\n`,
  `${VALUE}; printf '{"scripts":{"gen":"%s"}}' "$x" > package.json; npm run -s gen\n`,
  'printf \'{"scripts":{"gen":"npx openapi-typescript$V a.yaml"}}\' > package.json\n',
  `${VALUE}; echo "$x" > .zshenv; ZDOTDIR=. zsh -c true\n`,
  `${VALUE}; printf 'gen:\\n\\t%s\\n' "$x" > justfile; just gen\n`,
  `${VALUE}; printf 'tasks:\\n  gen:\\n    cmds: [%s]\\n' "$x" > Taskfile.yml; task gen\n`,
  "git config core.hooksPath .husky; echo npx 'openapi-typescript$V' a.yaml > .husky/pre-commit\n",
  `${VALUE}; git config core.hooksPath hooks; mkdir -p hooks; ${HOOK}; git commit -m m\n`,
  `${VALUE}; ${HOOK}; git -c core.hooksPath=hooks/ commit -m m\n`,
];

/** Texts that bash runs no generator for, whose holders are used only in proven safe ways. */
const QUIET = [
  `${VALUE}; { echo "$x"; } 3>&1 1>&2 2>&3 | sh\n`,
  `${VALUE}; echo "$x" >&- | sh\n`,
  `${VALUE}; echo "$x" 1>&- 2>&1 | sh\n`,
  `${VALUE}; echo "$x" 2>&1 >/dev/null | sh\n`,
  `${VALUE}; echo "$x" > /dev/stderr 2>&1 | sh\n`,
  `${VALUE}; exec > g.sh; exec > /dev/null || true; echo "$x"; sh g.sh\n`,
  `${VALUE}; echo "$x" {fd}> /dev/null > /dev/null | sh\n`,
  `${VALUE}; echo "$x" > Makefile.md; echo "$x" > hooks/pre-commit\n`,
];

describe("scriptFindings on the uses of round 12", () => {
  it.for([...DESCRIPTORS, ...IMPLICIT])("decides %j once", (text) => {
    expect(findings(text)).toBe(1);
  });

  it.for(QUIET)("decides nothing for %j, where bash runs no generator", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(false);
    expect(findings(text)).toBe(0);
  });
});
