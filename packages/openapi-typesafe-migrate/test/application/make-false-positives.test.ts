import { describe, expect, it } from "vitest";
import { recordedProjects } from "../support/decision-changes.js";
import { makeFor } from "../support/gnu-make.js";
import { MAKE_FALSE_POSITIVES } from "../support/intended-differences.js";
import { doesMakeRunGenerator } from "../support/make-generator-oracle.js";

/**
 * The lost reports of rc.16 that intended-differences.ts calls false positives, checked with
 * GNU make 4 (ADR-048, loss policy): for each listed case no goal of its Makefile runs the
 * generator. A control project whose included file sets the generator shows the check can fail.
 */
/** About 135 cases, each a few runs of make, slower on a loaded machine. */
const MAKE_CHECKS_TIMEOUT_MS = 120_000;
const CONTROL = {
  files: { Makefile: "-include .env\nsh:\n\techo hi\ngen:\n\t$(GEN) a.yaml\n" },
  unlisted: { ".env": "GEN := npx openapi-typescript\n" },
};

describe("the lost reports that GNU make does not confirm", () => {
  it("run the generator in no goal of their Makefile", {
    timeout: MAKE_CHECKS_TIMEOUT_MS,
  }, (context) => {
    const make = makeFor(context);
    const projects = recordedProjects();

    const confirmed = [...MAKE_FALSE_POSITIVES].filter((key) => {
      const space = key.indexOf(" ");
      const [project, path] = [projects[Number(key.slice(0, space))], key.slice(space + 1)];
      return project === undefined || doesMakeRunGenerator(make, project, path);
    });

    expect(confirmed).toEqual([]);
    expect(doesMakeRunGenerator(make, CONTROL, "Makefile")).toBe(true);
  });
});
