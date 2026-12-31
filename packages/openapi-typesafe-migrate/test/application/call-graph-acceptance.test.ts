import { describe, expect, it } from "vitest";
import { manualStepMessage } from "../../src/application/manual-step-messages.js";
import { CALL_GRAPH_CASES, type CallGraphCase } from "../support/call-graph-cases.js";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The acceptance cases of the call graph (docs/architecture/migrate-call-graph.md): no old flag
 * reaches the new generator without a step that names its place.
 */

const OLD_NAME = "openapi-typescript";
const CALLER_STEP = "caller-arguments";

/** What a case gives: the files that keep the old name, the caller steps, the final texts. */
async function outcome({ files }: CallGraphCase) {
  const result = await migratedMakefile(files, {});
  const kept = Object.keys(files)
    .filter((path) => path !== "package.json" || files[path]?.includes(`"${OLD_NAME} `))
    .filter((path) => result.files[path]?.includes(OLD_NAME) === true)
    .sort();
  const callers = result.allSteps
    .filter((step) => step.kind === CALLER_STEP)
    .map((step) => ("location" in step ? step.location : ""))
    .sort();
  return { kept, callers: [...new Set(callers)], texts: result.files, steps: result.allSteps };
}

describe("migrateProject and the call graph acceptance cases", () => {
  for (const one of CALL_GRAPH_CASES) {
    it(`migrateProject: ${one.name}`, async () => {
      const { kept, callers, texts, steps } = await outcome(one);

      expect({ kept, callers }).toEqual({ kept: [...one.kept].sort(), callers: one.callers });
      for (const [path, text] of Object.entries(one.unchanged ?? {})) {
        expect(texts[path]).toContain(text);
      }
      for (const [location, advice] of Object.entries(one.advice ?? {})) {
        const messages = steps
          .filter((step) => "location" in step && step.location === location)
          .map(manualStepMessage);
        expect(messages).toEqual([expect.stringContaining(advice)]);
      }
    });
  }
});
