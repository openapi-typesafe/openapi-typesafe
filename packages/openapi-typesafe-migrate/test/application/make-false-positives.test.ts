import { describe, expect, it } from "vitest";
import { type Project, recordedProjects } from "../support/decision-changes.js";
import { makeFor } from "../support/gnu-make.js";
import { MAKE_FALSE_POSITIVES } from "../support/intended-differences.js";
import { doesMakeRunGenerator } from "../support/make-generator-oracle.js";
import { decisionOf, fileResult } from "../support/shell-fuzz-tool.js";

/**
 * The lost reports of rc.16 that intended-differences.ts calls false positives, checked with
 * GNU make 4 (ADR-048, loss policy): for each listed case no goal of its Makefile runs the
 * generator. A control project whose included file sets the generator shows the check can fail.
 * The report of rc.16 came from the include alone: without its include lines rc.16 decided
 * nothing for each of these files (measured once with the rc.16 binary), and so must the tool,
 * so the rule hides no loss of a variable that the environment could set.
 */
/** About 135 cases, each a few runs of make, slower on a loaded machine. */
const MAKE_CHECKS_TIMEOUT_MS = 120_000;
const CONTROL = {
  files: { Makefile: "-include .env\nsh:\n\techo hi\ngen:\n\t$(GEN) a.yaml\n" },
  unlisted: { ".env": "GEN := npx openapi-typescript\n" },
};
const INCLUDE_LINES_RE = /^[ \t]*(?:-|s)?include(?:[ \t]|\\\r?\n).*$/gm;
const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });

const projects = recordedProjects();
const listed = [...MAKE_FALSE_POSITIVES].map((key) => {
  const space = key.indexOf(" ");
  return { key, project: projects[Number(key.slice(0, space))], path: key.slice(space + 1) };
});

const withoutIncludes = (files: Readonly<Record<string, string>>) =>
  Object.fromEntries(
    Object.entries(files).map(([path, text]) => [path, text.replace(INCLUDE_LINES_RE, "")]),
  );

describe("the lost reports that GNU make does not confirm", () => {
  it("run the generator in no goal of their Makefile", {
    timeout: MAKE_CHECKS_TIMEOUT_MS,
  }, (context) => {
    const make = makeFor(context);

    const confirmed = listed.filter(
      ({ project, path }) => project === undefined || doesMakeRunGenerator(make, project, path),
    );

    expect(confirmed).toEqual([]);
    expect(doesMakeRunGenerator(make, CONTROL, "Makefile")).toBe(true);
  });

  it("come from the include alone: without it the file is decided nothing", {
    timeout: MAKE_CHECKS_TIMEOUT_MS,
  }, async () => {
    const decide = async ({ files, unlisted }: Project, path: string) =>
      decisionOf(
        await fileResult(
          { files: { "package.json": MANIFEST, ...withoutIncludes(files) }, unlisted },
          path,
        ),
      );

    const decisions = await Promise.all(
      listed.map(async ({ key, project, path }) =>
        project === undefined ? key : `${key}: ${await decide(project, path)}`,
      ),
    );

    expect(decisions.filter((decision) => !decision.endsWith(": nothing"))).toEqual([]);
  });
});
