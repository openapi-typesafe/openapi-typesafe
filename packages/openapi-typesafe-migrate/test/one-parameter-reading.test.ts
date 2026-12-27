import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * One module says what a positional parameter form means (docs/architecture/
 * migrate-call-graph.md, "One reading of words"): `shell-lexer/parameter-forms.ts`. A regular
 * expression elsewhere that matches `$1`, `${2}`, `$@` or `$*` would be a second reading, which
 * the third review of stage 1 found five times; this test keeps it out of the source.
 */
const SOURCE_FOLDER = fileURLToPath(new URL("../src", import.meta.url));
const READERS: ReadonlySet<string> = new Set([
  join(SOURCE_FOLDER, "domain", "shell-lexer", "parameter-forms.ts"),
  // make's `$@` and `$*` are its automatic variables (the target, the stem): no parameters.
  join(SOURCE_FOLDER, "domain", "make-automatic-variables.ts"),
]);
/** A regular expression literal that reads `$`, a brace or a group, then a digit, `@` or `*`. */
const POSITIONAL_PATTERN_RE =
  /\/[^/\n]*\\\$(?:\\\{\??|\[\(\{\]\??)?(?:\((?:\?:)?)*(?:\[1-9|\\d|\[@|@|\\\*)[^/\n]*\//;
const SCRIPT_RE = /\.ts$/;

/** The script files under a folder, however deep. */
function scriptsUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      return scriptsUnder(path);
    }
    return SCRIPT_RE.test(entry.name) ? [path] : [];
  });
}

describe("the source of the package", () => {
  it("the source reads positional parameter forms only in parameter-forms.ts", () => {
    const readers = scriptsUnder(SOURCE_FOLDER).filter(
      (path) => !READERS.has(path) && POSITIONAL_PATTERN_RE.test(readFileSync(path, "utf8")),
    );

    expect(readers).toEqual([]);
  });
});
