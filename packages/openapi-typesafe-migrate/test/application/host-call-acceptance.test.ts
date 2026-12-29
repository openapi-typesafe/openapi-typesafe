import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";
import {
  HOST_CALL_FILES,
  HOST_CALLEES,
  type HostCallee,
  type HostCallFile,
} from "../support/host-call-cases.js";

/**
 * Every kind of calling file against every kind of callee (host-call-cases.ts): the generator's
 * new name with an old flag at the call and no step there is the silent defect the table guards.
 */

const NEW_NAME = "openapi-typesafe";

/** Whether the generator got its new name, and whether a step names a line of the calling file. */
async function outcome(host: HostCallFile, callee: HostCallee) {
  const files = { ...callee.files, [host.path]: host.textOf(callee.command) };
  const result = await migratedMakefile(files, {});
  const [path, before] = callee.generator;
  const isRenamed = result.files[path]?.includes(`${before}${NEW_NAME}`) === true;
  const hasCallStep = result.allSteps.some(
    (step) => "location" in step && step.location.startsWith(`${host.path}:`),
  );
  return { isRenamed, hasCallStep };
}

describe("migrateProject and an old flag that a file gives to what the project defines", () => {
  for (const callee of HOST_CALLEES) {
    for (const host of HOST_CALL_FILES) {
      it(`migrateProject: ${host.name} calls ${callee.name}`, async () => {
        const { isRenamed, hasCallStep } = await outcome(host, callee);

        const isMixed = isRenamed && !hasCallStep;
        expect({ isMixed, isRenamed, hasCallStep }).toMatchObject({ isMixed: false });
      });
    }
  }
});
