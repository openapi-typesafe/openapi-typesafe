import { describe, expect, it } from "vitest";
import {
  isTemporaryName,
  TemporaryNames,
} from "../../src/adapters/node-project-files/temporary-names.js";
import {
  fixedRunIdentity,
  GONE_PID,
  HOST,
  RUNNING_PID,
  STARTED_AT,
  temporaryNameOf,
} from "../fakes/fixed-run-identity.js";

const names = new TemporaryNames(fixedRunIdentity());

describe("TemporaryNames", () => {
  it("own tells the host, its start, the process and the run", () => {
    expect(names.own).toBe(`.${HOST}-${STARTED_AT}-42-own.openapi-typesafe-migrate.tmp`);
    expect(isTemporaryName(names.own)).toBe(true);
  });

  it("own of two runs of one process id differs", () => {
    expect(new TemporaryNames(fixedRunIdentity({ run: "next" })).own).not.toBe(names.own);
  });

  it("ownerOf a file of a process that is gone is a finished run", () => {
    expect(names.ownerOf(temporaryNameOf(GONE_PID))).toBe("finished-run");
  });

  it("ownerOf allows for the rounding of the system's start", () => {
    const rounded = temporaryNameOf(GONE_PID, { startedAt: STARTED_AT + 1 });

    expect(names.ownerOf(rounded)).toBe("finished-run");
  });

  it.each([
    ["a process id that runs, also a reused one", temporaryNameOf(RUNNING_PID)],
    ["another host or container", temporaryNameOf(GONE_PID, { host: "ffffff" })],
    ["another start of the system", temporaryNameOf(GONE_PID, { startedAt: STARTED_AT - 900 })],
    ["the name of an older version", ".a.ts.openapi-typesafe-migrate.tmp"],
    ["a file name with as many parts", ".a1b2c3-1000000-b-c.ts.openapi-typesafe-migrate.tmp"],
  ])("ownerOf is unsure of %s", (_, name) => {
    expect(isTemporaryName(name)).toBe(true);
    expect(names.ownerOf(name)).toBe("unsure");
  });

  it("ownerOf is unsure of every file where the system is not known", () => {
    const unknown = new TemporaryNames(
      fixedRunIdentity({ system: undefined, isRunning: () => false }),
    );

    expect(unknown.ownerOf(unknown.own)).toBe("unsure");
    expect(unknown.ownerOf(temporaryNameOf(GONE_PID))).toBe("unsure");
  });

  it.each(["a.ts", ".env", "a.openapi-typesafe-migrate.tmp", ".a.ts.tmp"])(
    "isTemporaryName leaves %s to the user",
    (name) => {
      expect(isTemporaryName(name)).toBe(false);
    },
  );
});
