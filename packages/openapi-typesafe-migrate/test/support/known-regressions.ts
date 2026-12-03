import type { DecisionChange } from "./intended-differences.js";
import { EXPANSION_PATTERN } from "./known-misses.js";
import {
  isListedFixture,
  MAKE_ENVIRONMENT_GAPS,
  MAKE_UNKNOWN_LOSSES,
} from "./make-oracle-cases.js";
import { caseFile, type FuzzKind } from "./shell-fuzz.js";
import type { ProjectFiles } from "./shell-fuzz-tool.js";

/**
 * The decisions of rc.16 that the base of the refactor (af0df619) lost or weakened: a loss
 * (renamed or reported to nothing) or a rename that became a report. None is intended. Each
 * entry names its root cause, the step of ADR-048 that closes it, the words or lines it is about,
 * and a witness that still shows it: the test fails once a step closes it, so the entry goes.
 * The list must be empty when the refactor merges.
 */

/**
 * A file that shows a regression: the tool gives it `now`, where rc.16 gave `was`. A witness
 * from the fuzz grammar (`isFuzzCase`) stands for the fuzz corpus, so its entry need not explain
 * a change of the recorded dumps.
 */
export interface RegressionWitness {
  readonly isFuzzCase: boolean;
  readonly project: ProjectFiles;
  readonly path: string;
  readonly was: "renamed" | "reported";
  readonly now: "nothing" | "reported";
}

export interface KnownRegression {
  readonly name: string;
  readonly rootCause: string;
  readonly step: 3 | 4;
  readonly kinds?: readonly (FuzzKind | "fixture")[];
  /** Whether the regression is about this change, by its words or lines. */
  readonly isAbout: (change: DecisionChange) => boolean;
  readonly witness: RegressionWitness;
}

/**
 * The last step of ADR-048 that is done. Every list of open entries (known regressions, the
 * unverified gains of make-oracle-cases.ts, known misses and known gaps) holds only entries of a
 * later step, and at the last step (5) they are empty: that is the merge gate.
 */
export const REFACTOR_STEP_DONE = 2;
export const LAST_REFACTOR_STEP = 5;
/** The step that closes an unverified gain: make AST reading decides it. */
export const UNVERIFIED_GAIN_STEP = 4;

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });

/** A witness of a fuzz case of `kind`, by its generator command and noise lines. */
function fuzzWitness(
  kind: FuzzKind,
  lines: { readonly generator: string; readonly noise?: readonly string[] },
  decisions: Pick<RegressionWitness, "was" | "now">,
): RegressionWitness {
  const fuzz = caseFile(kind, { generator: lines.generator, noise: lines.noise ?? [] });
  const project = { files: { "package.json": MANIFEST, [fuzz.path]: fuzz.text }, unlisted: {} };
  return { isFuzzCase: true, project, path: fuzz.path, ...decisions };
}

/** A witness of a fixture-like project: a Makefile whose report rc.16 gave and the base loses. */
const makefileWitness = (makefile: string): RegressionWitness => ({
  isFuzzCase: false,
  project: { files: { "package.json": MANIFEST, Makefile: makefile }, unlisted: {} },
  path: "Makefile",
  was: "reported",
  now: "nothing",
});

/** The lines of a change's text that name an old package. */
const namingLines = (change: DecisionChange): string[] =>
  change.text.split("\n").filter((line) => line.includes("openapi-"));
const anyLine = (pattern: RegExp) => (change: DecisionChange) =>
  namingLines(change).some((line) => pattern.test(line));

/** An expansion glued before a name, after a `/`: `/opt/bin/$(V)openapi-typescript`. */
const GLUED_BEFORE_RE = new RegExp(`/["']*(?:${EXPANSION_PATTERN}["']*)+openapi-`);
/** An expansion glued after a name, before a `/` (quotes between): the name is a folder's. */
const GLUED_FOLDER_RE = new RegExp(`openapi-[\\w-]*(?:${EXPANSION_PATTERN}["']*)+/`);
const LOST = { was: "renamed", now: "nothing" } as const;
const REPORT_LOST = { was: "reported", now: "nothing" } as const;
const MAKE_KINDS: readonly FuzzKind[] = ["recipe", "oneshell", "eval", "nested", "define"];
const JUST_KINDS: readonly FuzzKind[] = ["just", "just-shebang"];

export const KNOWN_REGRESSIONS: readonly KnownRegression[] = [
  ...(
    [
      [3, JUST_KINDS, "just-shebang", 'X=$(pnpm exec "/opt/bin/$(V)openapi-typescript" a.yaml)'],
      [4, MAKE_KINDS, "recipe", 'X=$(chronic npx "/opt/bin/$(V)openapi-typescript" a.yaml -it)'],
    ] as const
  ).map(
    ([step, kinds, kind, generator]): KnownRegression => ({
      name: `known regression (step ${step}): a name glued after an expansion in a path is lost`,
      rootCause:
        "glue is found by searching the word's text from the name back to a `/`, so an " +
        "expansion between the `/` and the name (`/opt/bin/$(V)openapi-typescript`) is not " +
        "seen as glue, and the word is neither renamed nor reported; parts fix it",
      step,
      kinds,
      isAbout: anyLine(GLUED_BEFORE_RE),
      witness: fuzzWitness(kind, { generator }, LOST),
    }),
  ),
  ...(
    [
      // Fuzz seed 9800 just-shebang#37: rc.16 renames the folder name, the old just reader
      // that step 3 replaces finds nothing.
      [3, JUST_KINDS, "just-shebang", 'A=(openapi-typescript`v`/x a.yaml -it); "$A"', LOST],
      [
        4,
        MAKE_KINDS,
        "eval",
        "chronic npx /opt/bin/openapi-typescript$(MV)/x a.yaml -it",
        REPORT_LOST,
      ],
    ] as const
  ).map(
    ([step, kinds, kind, generator, decisions]): KnownRegression => ({
      name: `known regression (step ${step}): a folder name glued to an expansion is not reported`,
      rootCause:
        "an old package's folder is found as `/openapi-typescript/` in the word's text, and " +
        "a folder whose name has an expansion glued to it (`openapi-typescript$(MV)/x`) is " +
        "missed; ADR-015 reports a path through an old package's folder, on parts",
      step,
      kinds,
      isAbout: anyLine(GLUED_FOLDER_RE),
      witness: fuzzWitness(kind, { generator }, decisions),
    }),
  ),
  {
    name: "known regression (step 4): a name glued to an expansion under an expanded folder",
    rootCause:
      "the old make reader finds glue by searching the word's text back from the name to a " +
      "`/`, and a folder that an expansion gives (`.bin/$V/`, `/opt/bin/$((1+2))/`, " +
      "`.bin/$(strip $(MV))/`) ends that search, so " +
      "`./node_modules/.bin/$V/openapi-typescript$(MV)` is neither renamed nor reported; " +
      "parts fix it",
    step: 4,
    kinds: MAKE_KINDS,
    // The folder is a variable, arithmetic, a make function call (`$(strip $(MV))`), or a
    // reference that eval text writes (`$$$$(b)`, fuzz seed 10300).
    isAbout: anyLine(
      /bin\/\$+(?:\{?\w+\}?|\(\(\d\+\d\)\)|\(\w+(?: [^/\n]*)?\))\/openapi-[\w-]*"?\$+[({]?\w/,
    ),
    witness: fuzzWitness(
      "define",
      { generator: 'pnpm exec "./node_modules/.bin/$V/openapi-typescript$(MV)" a.yaml -it' },
      REPORT_LOST,
    ),
  },
  {
    name: "known regression (step 4): a command substitution in eval text is not read",
    rootCause:
      "eval text is read by masking its `$$` runs, and a `$(` that eval text writes " +
      "(`X=$$$$(…)` in a define) is masked with the generator inside it; eval as expand and " +
      "parse reads it",
    step: 4,
    kinds: ["eval", "define"],
    isAbout: anyLine(/X=\$+\(/),
    witness: fuzzWitness(
      "define",
      { generator: "X=$(pnpm exec openapi-fetch@1 a.yaml -it)" },
      REPORT_LOST,
    ),
  },
  {
    name: "known regression (step 4): a case in a substitution of a recipe is misread",
    rootCause:
      "the old reader ends a `$(` of a recipe or eval text at the `)` of a `case` pattern, so " +
      "the generator after it is outside any command it can rename, and a path in it is " +
      "lost; the structure scan reads case patterns",
    step: 4,
    kinds: MAKE_KINDS,
    isAbout: anyLine(/\$+\(case /),
    witness: fuzzWitness(
      "eval",
      { generator: 'echo "$(case x in x) pnpm exec openapi-typescript a.yaml -it;; esac)"' },
      { was: "renamed", now: "reported" },
    ),
  },
  {
    name: "known regression (step 3): a generator in a case of a substitution is lost",
    rootCause:
      "the old reader ends a `$(` at the `)` of a `case` pattern, so the generator after it " +
      "is read as a quoted word of another command and dropped; the structure scan reads " +
      "case patterns",
    step: 3,
    kinds: JUST_KINDS,
    isAbout: anyLine(/\$\(case /),
    witness: fuzzWitness(
      "just",
      { generator: 'echo "$(case x in x) npx "`v`openapi-typescript"@1 a.yaml -it;; esac)"' },
      REPORT_LOST,
    ),
  },
  {
    name: "known regression (step 4): a value from outside the files could run the generator",
    rootCause:
      "rc.16 reported a recipe after an include; the base reads the included files and decides " +
      "nothing, but a variable that only the environment or a file the tool cannot see sets " +
      "can make make run the generator (KNOWN_GAPS, ADR-015): the make AST reports the flags " +
      "after such a reference",
    step: 4,
    kinds: ["fixture"],
    isAbout: (change) => isListedFixture(MAKE_ENVIRONMENT_GAPS, change),
    witness: makefileWitness("-include $(wildcard .env)\ngen:\n\t$(GEN) a.yaml -it\n"),
  },
  {
    name: "known regression (step 4): make stops on the file, so ADR-015's rule must decide",
    rootCause:
      "rc.16 reported a recipe after an include; the base decides nothing, while make stops " +
      "with an error on the file (a missing mandatory include), so it cannot show the report " +
      "wrong; the make AST gives a value that no line sets a step, as ADR-015 says",
    step: 4,
    kinds: ["fixture"],
    isAbout: (change) => isListedFixture(MAKE_UNKNOWN_LOSSES, change),
    witness: makefileWitness("include .env\ngen:\n\t$(GEN) a.yaml -it\n"),
  },
];

/** Whether a change weakens a decision of rc.16: a loss, or a rename that became a report. */
const isWeakened = (change: DecisionChange): boolean =>
  ((change.old === "renamed" || change.old === "reported") && change.new === "nothing") ||
  (change.old === "renamed" && change.new === "reported");

/** The known regression a change that weakens a decision is, or undefined. */
export function knownRegression(change: DecisionChange): KnownRegression | undefined {
  if (!isWeakened(change)) {
    return undefined;
  }
  const kind = change.kind ?? "fixture";
  return KNOWN_REGRESSIONS.find(
    (entry) => (entry.kinds?.includes(kind) ?? true) && entry.isAbout(change),
  );
}
