import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { bash5For } from "../../support/bash-oracle.js";
import { secondShellRunsGenerator } from "../../support/second-shell-oracle.js";

/**
 * The cases of review round 15 of ADR-048 step 2: an offset after a whole array is arithmetic,
 * an indirect or prompt expansion evaluates the value, an offset of numbers evaluates nothing,
 * and a dump written in the word of an expansion (`${GEN_CMD:+set}`) is text.
 */

/** How many renames and steps the tool gives a shell script. */
function findings(text: string): number {
  const found = scriptFindings(text, String);
  return found.edits.length + found.manualSteps.length;
}

const GEN = "GEN_CMD='npx openapi-typescript$V a.yaml'";
const INDEX = "x='a[$(npx openapi-typescript$V a.yaml >&2)]'";
/** `${`, split so that it reads as shell text, not as a template left in a string. */
const OPEN = "$" + "{";

/** Texts that bash runs a generator for. */
const RUNS = [
  `${INDEX}; a=(1 2 3); echo ${OPEN}a[@]:x} >/dev/null 2>&1; true\n`,
  `${INDEX}; a=(1 2 3); echo "${OPEN}a[*]:1:x}" >/dev/null 2>&1; true\n`,
  `${INDEX}; set -- 1 2; echo "${OPEN}@:x}" >/dev/null 2>&1; true\n`,
  `${INDEX}; echo "${OPEN}!x}" >/dev/null 2>&1; true\n`,
  `${INDEX}; echo "${OPEN}x@P}" >/dev/null 2>&1; true\n`,
];

/** Texts that bash runs no generator for, whose holders are used only in proven safe ways. */
const QUIET = [
  `${GEN}\necho "${OPEN}GEN_CMD: -5}"\n`,
  `${GEN}\necho "${OPEN}GEN_CMD:0:20}"\n`,
  `${GEN}\necho "${OPEN}GEN_CMD:4}"\n`,
  `${GEN}\necho "${OPEN}GEN_CMD:+set}"\n`,
  `${GEN}\necho "${OPEN}GEN_CMD+set}"\n`,
  `${INDEX}; echo "${OPEN}!x@}" "${OPEN}!a[@]}"\n`,
];

describe("scriptFindings on the uses of round 15", () => {
  it.for(RUNS)("decides %j once, where bash runs a generator", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(true);
    expect(findings(text)).toBe(1);
  });

  it.for(QUIET)("decides nothing for %j, where bash runs no generator", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(false);
    expect(findings(text)).toBe(0);
  });
});
