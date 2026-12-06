import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";
import type { GrowthCase } from "./growth-cases.js";

/**
 * Make values that paste into more text than the file holds (pasted-values.ts). Before step 5
 * review round 2 the paste built all of it: values that double at each level took 49 s at 15
 * levels (rc.16 0.34 s), and a long value on each of many lines grew 14 times on 4 times the
 * lines. Round 2 bounded all pasted text of a file, which gave false steps on ordinary files;
 * since round 3 each value is read once and a use pastes only its first and last pipeline
 * (value-nodes.ts, shared-lists.ts), so each of these is linear with no step.
 */

const DOUBLING_LEVELS = 15;
/** Deeper than `MAX_PASTE_DEPTH`: the reference stays a hole, with a step at each use. */
const DEEP_DOUBLING_LEVELS = 40;
/** As deep as a value is pasted (`MAX_PASTE_DEPTH` levels of reference below the line). */
const CHAIN_DEPTH = 15;
/** A command of no effect that no list of programs names (step 5 review round 4). */
const UNLISTED = "grep -q x f ; ";
const UNSHARED_LEVELS = 12;
const CONFIG_COPIES = 40;
const use = (name: string): string => ["$(", name, ")"].join("");

/** Values that double at each of `levels` levels, the last run on each of `size` lines. */
function doubling(levels: number, size: number): string {
  const lines = Array.from(
    { length: levels },
    (_, index) => `V${index + 1} = ${use(`V${index}`)} ; ${use(`V${index}`)}\n`,
  );
  const line = `\t${use(`V${levels}`)} a.yaml -it\n`;
  return `V0 = cd . ; npx openapi-typescript\n${lines.join("")}gen:\n${line.repeat(size)}`;
}

const changesOf = (text: string): number =>
  migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES).changes.length;

/** A value of `size` commands, run on each of `size` recipe lines. */
function longValueUses(size: number): number {
  const line = `\t${use("GEN")} a.yaml -it\n`;
  return changesOf(
    `GEN = ${"cd . ; ".repeat(size)}npx openapi-typescript\ngen:\n${line.repeat(size)}`,
  );
}

/** A check of `size` pipelines joined by `&&` and `||`, before the generator on `size` lines. */
function longListUses(size: number): number {
  const check = Array.from(
    { length: size },
    (_, index) => `test -d m/p${index} || echo "missing p${index}" >&2`,
  );
  const line = `\t${use("SETUP")} && npx openapi-typescript a.yaml -it\n`;
  return changesOf(`SETUP = ${check.join(" && ")}\ngen:\n${line.repeat(size)}`);
}

/** A chain of values 15 deep that each paste the next twice, its head run on `size` lines. */
function chainUses(size: number): number {
  const lines = Array.from(
    { length: CHAIN_DEPTH },
    (_, index) => `A${index} = cd . ; ${use(`A${index + 1}`)} ; cd ${use(`A${index + 1}`)}\n`,
  );
  const line = `\t${use("A0")} a.yaml -it\n`;
  return changesOf(
    `${lines.join("")}A${CHAIN_DEPTH} = npx openapi-typescript\ngen:\n${line.repeat(size)}`,
  );
}

/** A value of `size` greps, which no list of programs names, run on each of `size` lines. */
function longUnsharedUses(size: number): number {
  const line = `\t${use("GEN")} a.yaml -it\n`;
  return changesOf(
    `GEN = ${UNLISTED.repeat(size)}npx openapi-typescript\ngen:\n${line.repeat(size)}`,
  );
}

/** The same value run once in each of `size` rules. */
function unsharedRules(size: number): number {
  const rules = Array.from(
    { length: size },
    (_, index) => `t${index}:\n\t${use("GEN")} a.yaml -it\n`,
  );
  return changesOf(`GEN = ${UNLISTED.repeat(size)}npx openapi-typescript\n${rules.join("")}`);
}

/** Values of greps that double 12 levels, the last run on each of `size` lines. */
function unsharedDoublingUses(size: number): number {
  const lines = Array.from(
    { length: UNSHARED_LEVELS },
    (_, index) => `V${index + 1} = ${use(`V${index}`)} ; ${use(`V${index}`)}\n`,
  );
  const line = `\t${use(`V${UNSHARED_LEVELS}`)} a.yaml -it\n`;
  return changesOf(
    `V0 = ${UNLISTED}npx openapi-typescript\n${lines.join("")}gen:\n${line.repeat(size)}`,
  );
}

/** A value of `size` commands in a `sh -c` line, run on each of `size` lines. */
function quotedUses(size: number): number {
  const line = `\tsh -c "${use("GEN")} a.yaml -it"\n`;
  return changesOf(
    `GEN = ${"cd . ; ".repeat(size)}npx openapi-typescript\ngen:\n${line.repeat(size)}`,
  );
}

/**
 * A value of `size` copies run in `size` rules, each of which reads the file the copies write,
 * `before` or after the value (step 5 review round 5): each use joins the copy once.
 */
function copyRules(size: number, before: boolean): number {
  const value = `GEN = ${"cp a.yaml b.yaml ; ".repeat(size)}npx openapi-typescript\n`;
  const line = before
    ? `cat b.yaml; ${use("GEN")} a.yaml -it`
    : `${use("GEN")} a.yaml -it; cat b.yaml`;
  const rules = Array.from({ length: size }, (_, index) => `t${index}:\n\t${line}\n`);
  return changesOf(`${value}${rules.join("")}`);
}

/** A `define` of 40 config copies, used in `size` rules that each read one of the copies. */
function configCopyUses(size: number): number {
  const copies = Array.from(
    { length: CONFIG_COPIES },
    (_, index) => `cp cfg${index}.example cfg${index} ; \\`,
  );
  const value = `define GEN\n${copies.join("\n")}\nnpx openapi-typescript\nendef\n`;
  const rules = Array.from(
    { length: size },
    (_, index) => `t${index}:\n\t${use("GEN")} a.yaml -it; cat cfg1\n`,
  );
  return changesOf(`${value}${rules.join("")}`);
}

export const PASTE_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "paste-doubling-uses": { base: 500, run: (size) => changesOf(doubling(DOUBLING_LEVELS, size)) },
  "paste-deep-doubling-uses": {
    base: 500,
    run: (size) =>
      migrateMakefile(doubling(DEEP_DOUBLING_LEVELS, size), "Makefile", NO_CALLED_MAKEFILES)
        .manualSteps.length,
  },
  "paste-long-value": { base: 300, run: longValueUses },
  "paste-long-list-uses": { base: 300, run: longListUses },
  "paste-chain-uses": { base: 500, run: chainUses },
  "paste-long-unshared": { base: 300, run: longUnsharedUses },
  "paste-unshared-rules": { base: 300, run: unsharedRules },
  "paste-unshared-doubling-uses": { base: 500, run: unsharedDoublingUses },
  "paste-quoted-uses": { base: 300, run: quotedUses },
  "paste-cp-rules": { base: 300, run: (size) => copyRules(size, true) },
  "paste-cp-readafter": { base: 300, run: (size) => copyRules(size, false) },
  "paste-cp-1k-uses": { base: 500, run: configCopyUses },
};
