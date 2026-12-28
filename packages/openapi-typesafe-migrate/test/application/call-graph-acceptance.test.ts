import { describe, expect, it } from "vitest";
import { CALL_GRAPH_CASES, type CallGraphCase } from "../support/call-graph-cases.js";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The acceptance cases of the call graph (docs/architecture/migrate-call-graph.md, stage 0). A
 * case that a later stage fixes is an expected failure until then: the stage that fixes it
 * raises `BUILT_STAGE`, and a case that passes before its stage fails here, so its mark must go.
 */

/** The last stage of the call graph that is built. */
const BUILT_STAGE = 1;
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
  return { kept, callers: [...new Set(callers)], texts: result.files };
}

describe("migrateProject and the call graph acceptance cases", () => {
  for (const one of CALL_GRAPH_CASES) {
    const test = one.fixedIn > BUILT_STAGE && one.isBuilt !== true ? it.fails : it;
    test(`migrateProject: ${one.name} (stage ${one.fixedIn})`, async () => {
      const { kept, callers, texts } = await outcome(one);

      expect({ kept, callers }).toEqual({ kept: [...one.kept].sort(), callers: one.callers });
      for (const [path, text] of Object.entries(one.unchanged ?? {})) {
        expect(texts[path]).toContain(text);
      }
    });
  }
});
