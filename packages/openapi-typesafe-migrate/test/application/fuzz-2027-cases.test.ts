import { describe, expect, it } from "vitest";
import { bash5For } from "../support/bash-oracle.js";
import { caseFile, type FuzzKind } from "../support/shell-fuzz.js";
import { oraclePrograms } from "../support/shell-fuzz-oracle.js";
import { checkedProperties, decisionOf, toolResult } from "../support/shell-fuzz-tool.js";

/**
 * Fuzz seed 2027, ci kind (step 3, review round 4): an array list that never closes (`A=(x`)
 * with an operator on a later line is a syntax error after which bash drops that line, a
 * here-document it opens too, and runs the next lines. The tool read the list as one word to
 * the end, so the generator line after `cat <<EOF | sh` was text for `sh`, where a Windows path
 * (`node_modules\.bin\openapi-typescript`) loses its backslashes: no step, a silent miss. Now
 * the lines after the operator's line are read as the script bash runs (review round 5).
 */

const WINDOWS_GENERATOR = "npx node_modules\\.bin\\openapi-typescript a.yaml -it";

describe("an array list that never closes, with an operator on a later line", () => {
  // The operator's line is dropped and the generator line after it runs: it is read as anywhere
  // else. A shell script runs in bash, which takes each unquoted `\` of the Windows path off, so
  // only cmd.exe would run that bin: a step, not a rename (program-paths.ts, review 1 of step 5).
  it.for([
    ["script", WINDOWS_GENERATOR, ["A=(x", "cat <<EOF | sh"], "reported"],
    ["script", WINDOWS_GENERATOR, ["A=(x", "echo <<EOF; echo y"], "reported"],
    ["script", WINDOWS_GENERATOR, ["A=(x", "y | z"], "reported"],
    [
      "ci",
      `chronic ${WINDOWS_GENERATOR.replace(" a.yaml", "$V''.exe a.yaml")}`,
      ["A=(x", "cat <<EOF | sh"],
      "reported",
    ],
  ] as const)(
    "reads the generator after it as bash runs it: %s %s %j",
    async ([kind, generator, noise, decision], context) => {
      const fuzz = caseFile(kind as FuzzKind, { generator, noise });
      const programs = oraclePrograms(fuzz, { bash: bash5For(context), make: undefined });

      const tool = await toolResult(fuzz);

      expect(programs).toBeDefined();
      expect(checkedProperties(fuzz, programs ?? [], tool)).toEqual([]);
      expect(decisionOf(tool)).toBe(decision);
    },
  );
});
