import { describe, expect, it } from "vitest";
import { bash5For } from "../support/bash-oracle.js";
import { caseFile, type FuzzKind } from "../support/shell-fuzz.js";
import { brokenProperties, oraclePrograms } from "../support/shell-fuzz-oracle.js";
import { toolResult } from "../support/shell-fuzz-tool.js";

/**
 * Fuzz seed 2027, ci kind (step 3, review round 4): an array list that never closes (`A=(x`)
 * with an operator on a later line is a syntax error after which bash drops that line, a
 * here-document it opens too, and runs the next lines. The tool read the list as one word to
 * the end, so the generator line after `cat <<EOF | sh` was text for `sh`, where a Windows path
 * (`node_modules\.bin\openapi-typescript`) loses its backslashes: no step, a silent miss.
 */

const WINDOWS_GENERATOR = "npx node_modules\\.bin\\openapi-typescript a.yaml -it";

describe("an array list that never closes, with an operator on a later line", () => {
  it.for([
    ["script", WINDOWS_GENERATOR, ["A=(x", "cat <<EOF | sh"]],
    ["script", WINDOWS_GENERATOR, ["A=(x", "echo <<EOF; echo y"]],
    ["script", WINDOWS_GENERATOR, ["A=(x", "y | z"]],
    [
      "ci",
      `chronic ${WINDOWS_GENERATOR.replace(" a.yaml", "$V''.exe a.yaml")}`,
      ["A=(x", "cat <<EOF | sh"],
    ],
  ] as const)(
    "gives the generator after it a step: %s %s %j",
    async ([kind, generator, noise], context) => {
      const fuzz = caseFile(kind as FuzzKind, { generator, noise });
      const programs = oraclePrograms(fuzz, { bash: bash5For(context), make: undefined });

      const tool = await toolResult(fuzz);

      expect(programs).toBeDefined();
      expect(brokenProperties(fuzz, programs ?? [], tool)).toEqual([]);
      expect(tool.words).toHaveLength(1);
    },
  );
});
