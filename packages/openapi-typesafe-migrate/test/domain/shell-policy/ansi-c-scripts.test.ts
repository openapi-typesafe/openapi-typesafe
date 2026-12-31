import { describe, expect, it } from "vitest";
import { ansiCPieces } from "../../../src/domain/shell-lexer/ansi-c.js";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";

/**
 * A `$'…'` word that a second shell reads as its script (a here-string, `sh -c`, eval) is read
 * as bash decodes it: each escape writes its character at its place in the Source. A rename is
 * made only where the replaced text is written as it is; a word that holds a decoded character
 * gets a step (step 5 review round 7, r7 hs-ansi-*).
 */

/** The renames (`old→new`) and the steps of a script. */
function findingsOf(text: string): readonly string[] {
  const found = scriptFindings(text, String);
  const renames = found.edits.map((edit) => `${text.slice(edit.start, edit.end)}→${edit.text}`);
  const steps = found.manualSteps.map((step) => step.kind);
  return [...renames, ...steps];
}

const RENAMED = ["openapi-typescript→openapi-typesafe", "-it→--immutable"];

describe("scripts in ANSI-C quotes", () => {
  it.each([
    ["hs-ansi-nl", "bash <<< $'npx openapi-typescript a.yaml -it\\n'\n"],
    ["hs-ansi-mid", "bash <<< $'echo a\\nnpx openapi-typescript a.yaml -it'\n"],
    ["hs-ansi-tab", "bash <<< $'npx openapi-typescript\\ta.yaml -it'\n"],
    ["sh -c", "sh -c $'npx openapi-typescript a.yaml -it\\n'\n"],
    ["eval", "eval $'npx openapi-typescript\\ta.yaml -it'\n"],
    ["a NUL that ends the text", "bash <<< $'npx openapi-typescript a.yaml -it\\0junk'\n"],
    ["an escape bash keeps", "sh -c $'npx openapi-typescript a.yaml -it -o \\q.ts'\n"],
  ])("scriptFindings renames the command of %s", (_, text) => {
    expect(findingsOf(text)).toEqual(RENAMED);
  });

  // Atomic renames: the split flag blocks the rename, so the name is kept too.
  it("scriptFindings keeps the name before a flag written with an escape (hs-ansi-esc-flag)", () => {
    const text = "bash <<< $'npx openapi-typescript a.yaml \\x2dit'\n";

    expect(findingsOf(text)).toEqual(["old-name-in-command"]);
  });

  it("scriptFindings steps on a name written with an escape", () => {
    const text = "sh -c $'npx openapi-\\x74ypescript a.yaml -it'\n";

    expect(findingsOf(text)).toEqual(["old-name-in-command"]);
  });
});

describe("ansiCPieces", () => {
  it.each([
    ["a\\tb", ["copy:a", "write:\t@1+2", "copy:b"]],
    ["a\\qb", ["copy:a\\qb"]],
    ["a\\0b", ["copy:a"]],
    ["\\x2dit", ["copy:", "write:-@0+4", "copy:it"]],
  ])("ansiCPieces of %j", (body, pieces) => {
    const found = ansiCPieces(body, 0, body.length).map((piece) =>
      piece.kind === "copy"
        ? `copy:${body.slice(piece.start, piece.end)}`
        : `write:${piece.text}@${piece.at}+${piece.width}`,
    );

    expect(found).toEqual(pieces);
  });
});
