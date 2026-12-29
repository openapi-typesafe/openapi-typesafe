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

describe("migrateProject and a program that gives what it runs in a variable", () => {
  it.each([
    ["a script", 'spawn("pnpm", args);\n'],
    ["a script after run", 'spawn("bun", ["run", join(dir, "a.ts")]);\n'],
    ["a folder", 'spawn("npm", ["--prefix", dir, "run", "gen"]);\n'],
    ["a make folder", 'spawn("make", ["-C", dir, "gen"]);\n'],
  ])("migrateProject gives no step for %s", async (_name, text) => {
    const files = {
      "package.json": HOST_CALLEES[0]?.files["package.json"] ?? "",
      Makefile: "F = --enum\ngen:\n\tnpx openapi-typescript a.yaml $(F)\n",
      "run.mjs": text,
    };

    const { allSteps } = await migratedMakefile(files, {});

    expect(allSteps).toEqual([]);
  });

  it("migrateProject gives a step for the words of a script it names", async () => {
    const files = { ...HOST_CALLEES[0]?.files, "run.mjs": 'exec("npm run gen -- " + flags);\n' };

    const { allSteps } = await migratedMakefile(files, {});

    expect(allSteps).toMatchObject([{ kind: "caller-arguments", location: "run.mjs:1" }]);
  });
});
