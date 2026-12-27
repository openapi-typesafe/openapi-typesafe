import { describe, expect, it } from "vitest";
import { findInvocations } from "../../../src/domain/shell-invocations/invocation-finder.js";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { bash5For } from "../../support/bash-oracle.js";
import type { FuzzCase } from "../../support/shell-fuzz.js";
import { fuzzCases } from "../../support/shell-fuzz.js";
import { oraclePrograms } from "../../support/shell-fuzz-oracle.js";

/**
 * The cases of review round 4 of ADR-048 step 2 (cases40 to cases44). A here-document that a
 * substitution writes into a script is the text the shell writes: an unquoted one loses the
 * backslash of `\$`, so the second shell expands it; a quoted one keeps it. bash 5 runs each.
 */

const STEP = ["old-name-in-command"];
const PLAIN = "npx openapi-typescript a.yaml -it";
const GENERATOR_RE = /(?:^|\/)openapi-typescript(?:%[^%]*%)*$/;

/** The words that the steps of a shell script name. */
const stepWords = (text: string): string[] =>
  scriptFindings(text, String).manualSteps.flatMap((step) => ("word" in step ? step.word : []));

/** The kinds of the changes and then of the steps of a shell script. */
function kindsOf(text: string): string[] {
  const found = scriptFindings(text, () => "gen.sh");
  return [...found.changes.map(({ kind }) => kind), ...found.manualSteps.map(({ kind }) => kind)];
}

/** Whether bash runs the generator for a shell script, with the fuzz oracle's launchers. */
function runsGenerator(bash: string, text: string): boolean {
  const script: FuzzCase = {
    kind: "script",
    path: "gen.sh",
    text,
    scripts: [text],
    generator: "",
    noise: [],
  };
  const programs = oraclePrograms(script, { bash, make: undefined }) ?? [];
  return programs.some((program) => GENERATOR_RE.test(program));
}

describe("scriptFindings on a here-document that fills a script", () => {
  it.for([
    ['eval "$(cat <<EOF\nnpx openapi-typescript\\$V a.yaml -it\nEOF\n)"\n', true],
    ['sh -c "$(cat <<EOF\nnpx openapi-typescript\\$V a.yaml -it\nEOF\n)"\n', true],
    // A quoted delimiter keeps the backslash: the second shell sees a literal `$V`.
    ["eval \"$(cat <<'EOF'\nnpx openapi-typescript\\$V a.yaml -it\nEOF\n)\"\n", false],
    ["sh -c \"$(cat <<'EOF'\nnpx openapi-typescript\\$V a.yaml -it\nEOF\n)\"\n", false],
    // Only `cat` writes its here-document.
    ['eval "$(grep -v x <<EOF\nnpx openapi-typescript\\$V a.yaml -it\nEOF\n)"\n', false],
    // A here-document that a `-c` script writes to its output is data, at any offset.
    [`eval "$(echo ${"a".repeat(60)})"\nsh -c "$(printf x) ; cat <<EOF\n${PLAIN}\nEOF\n"\n`, false],
  ] as const)("decides %j as bash runs it", ([text, isRun], context) => {
    const bash = bash5For(context);

    expect(runsGenerator(bash, text)).toBe(isRun);
    expect(kindsOf(text)).toEqual(isRun ? STEP : []);
  });

  // The other commands of the substitution fill the script too, as in `eval "$(echo …)"`; the
  // oracle's `echo` prints a marker, so bash checks this case in review round 4 only.
  it("decides the other words of a substitution that writes a here-document", () => {
    const text = 'eval "$(echo npx openapi-typescript a.yaml -it; cat <<EOF\ntrue\nEOF\n)"\n';

    expect(kindsOf(text)).toEqual(STEP);
  });

  // Without a here-document, the substitution's own text fills the script: bash runs
  // `openapi-typescript` as the program of the second line.
  it("decides the words of a substitution that writes no here-document", () => {
    expect(kindsOf('eval "$(echo x; echo openapi-typescript a.yaml -it)"\n')).toEqual(STEP);
  });

  it("fills each script with the here-document in its own substitution only", () => {
    const line = 'eval "$(cat <<EOF\nnpx openapi-typescript a.yaml -it\nEOF\n)"\n';

    const { filled } = findInvocations(line.repeat(3));

    expect(filled.map(({ span }) => span.start)).toEqual([18, 77, 136]);
  });

  it("names the word once, as the Source writes it", () => {
    const text = 'eval "$(cat <<EOF\nnpx openapi-typescript\\$V a.yaml -it\nEOF\n)"\n';

    expect(scriptFindings(text, String).manualSteps).toEqual([
      { kind: "old-name-in-command", location: "22", word: "openapi-typescript\\$V" },
    ]);
  });
});

describe("the step word of a quote that never closes", () => {
  it.for([
    ['echo )\nnpx "openapi-typescript a.yaml -it\n', '"openapi-typescript a.yaml -it'],
    ["echo )\nnpx 'openapi-typescript a.yaml -it\r\n", "'openapi-typescript a.yaml -it"],
    ['npx "openapi-typescript a.yaml -it\n\n', '"openapi-typescript a.yaml -it'],
    ['echo )\nnpx "openapi-typescript a.yaml -it\\\n', '"openapi-typescript a.yaml -it'],
  ] as const)("stops before the line break in %j", ([text, word]) => {
    expect(stepWords(text)).toEqual([word]);
  });

  // A stop for a hung run only: it takes 1 to 2 s on an idle machine and 5 to 10 s, past vitest's
  // default of 5 s, at a load of 30 to 45 on ten cores (2026-12-05).
  it("is never a word that ends with a line break", { timeout: 60_000 }, () => {
    const openers = ['npx "', "npx '", 'echo "$(npx "'];
    const texts = fuzzCases("script", 43, 200).flatMap(({ text }) =>
      openers.map((opener) => `echo )\n${opener}${text}`),
    );

    const words = texts.flatMap(stepWords);

    expect(words.length).toBeGreaterThan(texts.length / 4);
    expect(words.filter((word) => /[\r\n]$/.test(word))).toEqual([]);
  });
});
