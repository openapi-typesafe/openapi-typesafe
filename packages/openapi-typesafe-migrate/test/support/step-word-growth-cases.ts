import { migrateJustfile } from "../../src/domain/justfile-migration.js";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";
import { migrateCommand } from "../../src/domain/script-migration.js";

/**
 * Inputs whose steps name words, which a reader that masks expansions names by the text of the
 * file (written-step-words.ts). The first version read each word again from its offset in the
 * masked text; inside a quoted `-c` line the closing quote opened a new quote there, so each
 * read ran to the end of the file: square work, 67 s for 2,000 lines. Each case gives one step
 * per line, or two for the mixed line.
 */

const recipe = (size: number, line: string): string =>
  `gen:\n${Array.from({ length: size }, () => `\t${line}\n`).join("")}`;

/** A Makefile whose every recipe line runs the binary in a quoted `sh -c` line. */
export const quotedMakefileLines = (size: number): number =>
  migrateMakefile(
    recipe(size, 'sh -c "/opt/bin/openapi-typescript"'),
    "Makefile",
    NO_CALLED_MAKEFILES,
  ).manualSteps.length;

/** A justfile whose every recipe line runs the binary from an interpolated folder. */
export const quotedJustfileLines = (size: number): number => {
  const lines = Array.from({ length: size }, () => '    sh -c "{{B}}/openapi-typescript"\n');
  return migrateJustfile(`gen:\n${lines.join("")}`, "justfile").manualSteps.length;
};

/**
 * A recipe under one attribute line of many `script(` items that never end. One regular
 * expression for the whole item read the rest of the line from each of them: square work that
 * only linear-regexes.test.ts sees, as the native count stops at the end of a match. This case
 * keeps the loop that replaced it from searching or copying the rest of the line per item.
 */
export const openScriptAttributes = (size: number): number => {
  const attributes = `[${"script('a' x, ".repeat(size)}private]`;
  return migrateJustfile(`${attributes}\ngen:\n    npx openapi-typescript a.yaml\n`, "justfile")
    .manualSteps.length;
};

/**
 * Items whose unquoted arguments are closed by one `)` at the end of the line: each item that
 * looked up that `)` again from its own name scanned the rest of the line.
 */
export const farClosedScriptAttributes = (size: number): number => {
  const attributes = `[${"script(a x, ".repeat(size)})]`;
  return migrateJustfile(`${attributes}\ngen:\n    npx openapi-typescript a.yaml\n`, "justfile")
    .manualSteps.length;
};

/** A Makefile whose every line has a glued name and a quoted `sh -c` line. */
export const mixedMakefileLines = (size: number): number => {
  const line = 'foo $(B1)/openapi-typescript$(V) a.yaml && sh -c "$(B)/openapi-typescript"';
  return migrateMakefile(recipe(size, line), "Makefile", NO_CALLED_MAKEFILES).manualSteps.length;
};

/**
 * A one-line script whose every word follows a `)` that no `(` opens: each word is checked for
 * a command substitution before it, which must not read the line back from each.
 */
export const wordsAfterUnmatchedParentheses = (size: number): number =>
  migrateCommand("x)/opt/bin/openapi-typescript ".repeat(size), "scripts.gen").manualSteps.length;
