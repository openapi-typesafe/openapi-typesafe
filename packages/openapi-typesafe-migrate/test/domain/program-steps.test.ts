import { describe, expect, it } from "vitest";
import type { Finding } from "../../src/domain/argument-findings.js";
import type { ManualStep } from "../../src/domain/migration-findings.js";
import { oneStepPerProgram } from "../../src/domain/program-steps.js";

const LOCATION = "ci.yml:3";
const at = (offset: number, manualStep: ManualStep): Finding => ({ offset, manualStep });
const pinned = (...flags: readonly string[]): ManualStep => ({
  kind: "versioned-command",
  location: LOCATION,
  ...(flags.length === 0 ? {} : { flags }),
});
const named = (word: string, ...keptFlags: readonly string[]): ManualStep => ({
  kind: "old-name-in-command",
  location: LOCATION,
  word,
  ...(keptFlags.length === 0 ? {} : { keptFlags }),
});

describe("oneStepPerProgram", () => {
  it("oneStepPerProgram keeps the first step of a place with the flags of every reading", () => {
    const found = [at(4, pinned()), at(4, pinned("-it")), at(4, pinned("-ap", "-it"))];

    expect(oneStepPerProgram(found)).toEqual([at(4, pinned("-it", "-ap"))]);
  });

  it("oneStepPerProgram keeps the word that the first reading names", () => {
    const found = [at(4, named("$(GEN)")), at(4, named("openapi-typescript", "-it"))];

    expect(oneStepPerProgram(found)).toEqual([at(4, named("$(GEN)", "-it"))]);
  });

  it("oneStepPerProgram keeps steps of two places, of two kinds and of no program", () => {
    const flag: ManualStep = { kind: "old-flag-left", location: LOCATION, flag: "-it=true" };
    const found = [at(4, pinned("-it")), at(9, pinned()), at(4, named("x")), at(4, flag)];

    expect(oneStepPerProgram(found)).toEqual(found);
  });
});
