import type { DecisionChange } from "./intended-differences.js";
import { EXPANSION_PATTERN } from "./known-misses.js";
import { caseFile, type FuzzKind } from "./shell-fuzz.js";
import type { ProjectFiles } from "./shell-fuzz-tool.js";

/**
 * The decisions of rc.16 that the base of the refactor (af0df619) lost or weakened: a loss
 * (renamed or reported to nothing) or a rename that became a report. None is intended. Each
 * entry names its root cause, the step of ADR-048 that closes it, the words or lines it is about,
 * and a witness that still shows it: the test fails once a step closes it, so the entry goes.
 * The list must be empty when the refactor merges.
 */

/** A file that shows a regression: the tool gives it `now`, where rc.16 gave `was`. */
export interface RegressionWitness {
  readonly project: ProjectFiles;
  readonly path: string;
  readonly was: "renamed" | "reported";
  readonly now: "nothing" | "reported";
}

export interface KnownRegression {
  readonly name: string;
  readonly rootCause: string;
  readonly step: 2 | 3 | 4;
  readonly kinds?: readonly (FuzzKind | "fixture")[];
  /** Whether the regression is about this change, by its words or lines. */
  readonly isAbout: (change: DecisionChange) => boolean;
  readonly witness: RegressionWitness;
}

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });

/** A witness of a fuzz case of `kind`, by its generator command and noise lines. */
function fuzzWitness(
  kind: FuzzKind,
  lines: { readonly generator: string; readonly noise?: readonly string[] },
  decisions: Pick<RegressionWitness, "was" | "now">,
): RegressionWitness {
  const fuzz = caseFile(kind, { generator: lines.generator, noise: lines.noise ?? [] });
  const project = { files: { "package.json": MANIFEST, [fuzz.path]: fuzz.text }, unlisted: {} };
  return { project, path: fuzz.path, ...decisions };
}

/** The lines of a change's text that name an old package. */
const namingLines = (change: DecisionChange): string[] =>
  change.text.split("\n").filter((line) => line.includes("openapi-"));
const anyLine = (pattern: RegExp) => (change: DecisionChange) =>
  namingLines(change).some((line) => pattern.test(line));

/** An expansion glued before a name, after a `/`: `/opt/bin/$(V)openapi-typescript`. */
const GLUED_BEFORE_RE = new RegExp(`/["']*(?:${EXPANSION_PATTERN}["']*)+openapi-`);
/** An expansion glued after a name, before a `/`: the name is then a folder's. */
const GLUED_FOLDER_RE = new RegExp(`openapi-[\\w-]*${EXPANSION_PATTERN}+/`);
const LOST = { was: "renamed", now: "nothing" } as const;
const REPORT_LOST = { was: "reported", now: "nothing" } as const;
const SHELL_STEP_KINDS: readonly FuzzKind[] = ["script"];
const MAKE_KINDS: readonly FuzzKind[] = ["recipe", "oneshell", "eval", "nested", "define"];
const JUST_KINDS: readonly FuzzKind[] = ["just", "just-shebang"];

export const KNOWN_REGRESSIONS: readonly KnownRegression[] = [
  ...(
    [
      [2, SHELL_STEP_KINDS, "script", "npx ./node_modules/.bin/`v`openapi-typescript a.yaml -it"],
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
  {
    name: "known regression (step 4): a folder name glued to an expansion is not reported",
    rootCause:
      "an old package's folder is found as `/openapi-typescript/` in the word's text, so a " +
      "folder whose name has an expansion glued to it (`openapi-typescript$(MV)/x`) is " +
      "missed; ADR-015 reports a path through an old package's folder, on parts",
    step: 4,
    kinds: MAKE_KINDS,
    isAbout: anyLine(GLUED_FOLDER_RE),
    witness: fuzzWitness(
      "eval",
      { generator: "chronic npx /opt/bin/openapi-typescript$(MV)/x a.yaml -it" },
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
    name: "known regression (step 2): a generator after an unclosed opener gets no step",
    rootCause:
      "the old reader ends an unclosed `$(` at the end of its line, then drops the words of a " +
      "line that its quotes leave open; ADR-048 runs the opener to the end and gives Unread a " +
      "step",
    step: 2,
    kinds: ["script"],
    isAbout: (change) => /^echo \$\(x\r?$/m.test(change.text),
    witness: fuzzWitness(
      "script",
      {
        generator: `A=(chronic npx "\${V}/openapi-typescript" a.yaml -it); "\${A[@]}"`,
        noise: ["echo $(x"],
      },
      REPORT_LOST,
    ),
  },
  {
    name: "known regression (step 4): a case in a substitution of eval text is only reported",
    rootCause:
      "the old reader ends a `$(` of eval text at the `)` of a `case` pattern, so the " +
      "generator after it is outside any command it can rename; the structure scan reads " +
      "case patterns",
    step: 4,
    kinds: ["eval", "define"],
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
    name: "known regression (step 4): a recipe after an include is no longer reported",
    rootCause:
      "rc.16 reported a recipe whose variables an included file could set; the base reads " +
      "the files a Makefile includes (ADR-015) and, when none is in the project, decides " +
      "nothing, though make also reads variables from the environment",
    step: 4,
    kinds: ["fixture"],
    isAbout: (change) => /^[ \t]*(?:-|s)?include(?:[ \t]|\\\r?\n)/m.test(change.projectText),
    witness: {
      project: {
        files: {
          "package.json": MANIFEST,
          Makefile: "DC := docker compose\nsinclude .env\nsh:\n\t$(DC) exec -it app sh\n",
        },
        unlisted: {},
      },
      path: "Makefile",
      ...REPORT_LOST,
    },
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
