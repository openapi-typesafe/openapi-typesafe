import { describe, expect, it } from "vitest";
import { fixtureChanges, type Project, recordedProjects } from "../support/decision-changes.js";
import { makeFor } from "../support/gnu-make.js";
import { explainDecisionChange } from "../support/intended-differences.js";
import { makeCrashes, makeVerdict } from "../support/make-generator-oracle.js";
import {
  MAKE_ENVIRONMENT_GAPS,
  MAKE_FALSE_POSITIVES,
  MAKE_STOPPING_GAPS,
  MAKE_UNKNOWN_LOSSES,
  MAKE_UNVERIFIED_GAINS,
} from "../support/make-oracle-cases.js";
import { printsGenerator } from "../support/printed-commands.js";
import { decisionOf, fileResult } from "../support/shell-fuzz-tool.js";

/**
 * The fixture Makefile changes as GNU make 4 sorts them (make-oracle-cases.ts, ADR-048 loss
 * policy), checked with make in the oracle job: make answers runs, does not run or unknown, and
 * an unknown answer (make stops with an error) never makes a change intended. Controls show that
 * each answer can come out. Without its include lines rc.16 decided nothing for each false
 * positive (measured once with the rc.16 binary), and so must the tool.
 */
/** About 140 cases, each a few runs of make, slower on a loaded machine. */
const MAKE_CHECKS_TIMEOUT_MS = 180_000;
const INCLUDE_LINES_RE = /^[ \t]*(?:-|s)?include(?:[ \t]|\\\r?\n).*$/gm;
const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
const MAKEFILE_RE = /(?:^|\/)(?:GNUmakefile|[Mm]akefile)$|\.mk$/;
const control = (makefile: string, unlisted: Record<string, string> = {}): Project => ({
  files: { Makefile: makefile },
  unlisted,
});
const CONTROLS = [
  [
    "runs",
    control("-include .env\ngen:\n\t$(GEN) a.yaml\n", {
      ".env": "GEN := npx openapi-typescript\n",
    }),
  ],
  ["does not run", control("-include .env\ngen:\n\techo hi\n")],
  ["unknown", control("include .env\ngen:\n\techo openapi\n")],
  // One goal that stops is enough: make never read what that goal would run.
  ["unknown", control("all:\n\techo hi\nbad: missing\n\techo x\n")],
  // A name in an argument, a comment, a message or another package's name runs nothing.
  ["does not run", control("gen:\n\techo 'openapi-typescript is replaced'\n")],
  ["does not run", control("gen:\n\t# npx openapi-typescript a.yaml\n\techo hi\n")],
  ["does not run", control("$(info openapi-typescript)\ngen:\n\techo hi\n")],
  ["does not run", control("gen:\n\tnpx openapi-typescript-codegen a.yaml\n")],
  ["does not run", control("gen:\n\tcat openapi-typescript.yaml\n")],
  // Make's database is empty when reading fails for its own goal: the written targets count.
  [
    "runs",
    control(
      "ifeq ($(MAKECMDGOALS),:)\n$(error no database)\nendif\n" +
        "all:\n\techo hi\ngen:\n\tnpx openapi-typescript a.yaml\n",
    ),
  ],
] as const;

/**
 * The files GNU make crashes on (a signal, no answer), each with its reason. Make has no answer
 * there, so the tool decides by its reader (ADR-015).
 */
const KNOWN_MAKE_CRASHES: ReadonlyMap<string, string> = new Map([
  [
    "404 Makefile",
    "mk/a.mk and mk/b.mk include themselves: GNU make 4.4.1 reads them until its stack " +
      "overflows (exit 139 on macOS)",
  ],
]);
const ADR_015 = "ADR-015";

const projects = recordedProjects();
const changes = fixtureChanges(projects).filter((change) => MAKEFILE_RE.test(change.path));
const listed = (keys: ReadonlySet<string>) =>
  [...keys].map((key) => {
    const space = key.indexOf(" ");
    return { key, project: projects[Number(key.slice(0, space))], path: key.slice(space + 1) };
  });

/** The answers of make on each listed case, clean and with the environment set, as text. */
function verdictsOf(make: string, keys: ReadonlySet<string>): string[] {
  return listed(keys).map(({ key, project, path }) => {
    if (project === undefined) {
      return `${key}: no project`;
    }
    const clean = makeVerdict({ make, project, path });
    const environment = makeVerdict({ make, project, path, isEnvironmentSet: true });
    return `${key}: ${clean} / ${environment}`;
  });
}

const withoutIncludes = (files: Readonly<Record<string, string>>) =>
  Object.fromEntries(
    Object.entries(files).map(([path, text]) => [path, text.replace(INCLUDE_LINES_RE, "")]),
  );

describe("printsGenerator, which reads the lines a dry run prints", () => {
  it.for([
    "npx openapi-typescript a.yaml",
    "cd api && openapi-typescript a.yaml",
    "echo x; X=1 pnpm exec openapi-typescript@7 a.yaml",
    "npm x openapi-typescript a.yaml",
    "./node_modules/.bin/openapi-typescript a.yaml",
    "> log.txt openapi-typescript a.yaml",
  ])("finds the generator run by %j", (line) => {
    expect(printsGenerator(`echo start\n${line}\n`)).toBe(true);
  });

  it.for([
    "echo openapi-typescript",
    "echo x > openapi-typescript",
    "npx openapi-typescript-codegen a.yaml",
    'npx "$GEN" a.yaml',
    "# openapi-typescript a.yaml",
  ])("finds no generator run by %j", (line) => {
    expect(printsGenerator(`${line}\n`)).toBe(false);
  });
});

describe("the fixture Makefile changes, as GNU make sorts them", () => {
  it.for(CONTROLS)(
    "gives the control that should %s that answer",
    ([verdict, project], context) => {
      expect(makeVerdict({ make: makeFor(context), project, path: "Makefile" })).toBe(verdict);
    },
  );

  it("finds the false positives read by make, with no generator even from the environment", {
    timeout: MAKE_CHECKS_TIMEOUT_MS,
  }, (context) => {
    const verdicts = verdictsOf(makeFor(context), MAKE_FALSE_POSITIVES);

    expect(verdicts.filter((line) => !line.endsWith(": does not run / does not run"))).toEqual([]);
  });

  it("finds that the environment runs the generator in each environment gap", {
    timeout: MAKE_CHECKS_TIMEOUT_MS,
  }, (context) => {
    const verdicts = verdictsOf(makeFor(context), MAKE_ENVIRONMENT_GAPS);

    // A clean run reads the whole file and runs no generator, but where make stops for a
    // listed reason (MAKE_STOPPING_GAPS), and only there.
    const isExpected = (line: string): boolean => {
      const key = line.slice(0, line.indexOf(":"));
      const clean = MAKE_STOPPING_GAPS.has(key) ? "unknown" : "does not run";
      return line === `${key}: ${clean} / runs`;
    };
    expect(verdicts.filter((line) => !isExpected(line))).toEqual([]);
  });

  it("lists as stopping only environment gaps", () => {
    expect([...MAKE_STOPPING_GAPS.keys()].filter((key) => !MAKE_ENVIRONMENT_GAPS.has(key))).toEqual(
      [],
    );
  });

  it("finds make stopping on each unknown loss and each unverified gain", {
    timeout: MAKE_CHECKS_TIMEOUT_MS,
  }, (context) => {
    const keys = new Set([...MAKE_UNKNOWN_LOSSES, ...MAKE_UNVERIFIED_GAINS]);

    const verdicts = verdictsOf(makeFor(context), keys);

    expect(verdicts.filter((line) => !line.endsWith(": unknown / unknown"))).toEqual([]);
  });

  it("finds make running the generator in each rename a rule calls intended", (context) => {
    const make = makeFor(context);
    const renames = changes.filter(
      (change) => change.new === "renamed" && explainDecisionChange(change).startsWith("ADR-"),
    );

    const verdicts = renames.flatMap((change) => {
      const key = `${change.index} ${change.path}`;
      const project = projects[change.index];
      const verdict = project && makeVerdict({ make, project, path: change.path });
      return KNOWN_MAKE_CRASHES.has(key) ? [] : [`${key}: ${verdict}`];
    });

    expect(renames.length).toBeGreaterThan(0);
    expect(verdicts.filter((line) => !line.endsWith(": runs"))).toEqual([]);
  });

  // Make answers nothing where it crashes: each such file is listed with its reason, make must
  // crash on no other, and the tool's decision there is the reader's alone (ADR-015).
  it("finds make crashing only on the listed files, each decided by ADR-015", (context) => {
    const make = makeFor(context);

    const crashing = changes.flatMap((change) => {
      const project = projects[change.index];
      const query = project && { make, project, path: change.path };
      return query !== undefined && makeCrashes(query) ? [`${change.index} ${change.path}`] : [];
    });
    const listedRules = changes
      .filter((change) => KNOWN_MAKE_CRASHES.has(`${change.index} ${change.path}`))
      .map((change) => explainDecisionChange(change).slice(0, ADR_015.length));

    expect([...new Set(crashing)].filter((key) => !KNOWN_MAKE_CRASHES.has(key))).toEqual([]);
    expect(listedRules).toEqual([...KNOWN_MAKE_CRASHES.keys()].map(() => ADR_015));
  });

  it("finds that the false positives come from the include alone", {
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
      listed(MAKE_FALSE_POSITIVES).map(async ({ key, project, path }) =>
        project === undefined ? key : `${key}: ${await decide(project, path)}`,
      ),
    );

    expect(decisions.filter((decision) => !decision.endsWith(": nothing"))).toEqual([]);
  });
});
