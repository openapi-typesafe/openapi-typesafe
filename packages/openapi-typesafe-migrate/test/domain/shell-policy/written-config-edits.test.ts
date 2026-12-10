import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";

/**
 * A command line written to a file that a program reads on its own (ADR-048 item 6): the text
 * runs later where the tool does not read it, so its old names are steps. An earlier version
 * also renamed the command line in the quoted word, and the rename won over the step: the text
 * written to the Makefile was changed with no step.
 */

const WRITTEN = "echo 'npx openapi-typescript a.yaml -it'";

describe("scriptFindings and a command line written to a config file", () => {
  it("scriptFindings gives a step, not a rename, for a command line written to a Makefile", () => {
    const found = scriptFindings(`${WRITTEN} > Makefile\n`, String);

    expect(found.edits).toEqual([]);
    expect(found.manualSteps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", word: "openapi-typescript" }),
    ]);
  });

  // What a writer writes is text, not a command (round 21): nothing runs it, so it stays as is.
  it("scriptFindings keeps a command line written to a file that nothing runs", () => {
    const found = scriptFindings(`${WRITTEN} > notes.txt\n`, String);

    expect(found.edits).toEqual([]);
    expect(found.manualSteps).toEqual([]);
  });
});
