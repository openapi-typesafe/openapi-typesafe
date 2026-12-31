import { describe, expect, it } from "vitest";
import type { Finding } from "../../../src/domain/argument-findings.js";
import { expandedParts } from "../../../src/domain/shell-invocations/script-text.js";
import { lexShell, wordsOf } from "../../../src/domain/shell-lexer/shell-lexer.js";
import {
  scriptFindings,
  scriptStepFindings,
} from "../../../src/domain/shell-policy/script-findings.js";
import { recordedProjects } from "../../support/decision-changes.js";
import { scriptTexts } from "../../support/fixture-script-texts.js";
import { fuzzCases } from "../../support/shell-fuzz.js";

/**
 * The steps of the parser and policy of ADR-048 name a word by the Source from its first
 * character to its last, and text that is not read is never silence, at any depth.
 */

const FUZZ_SEEDS = [31, 32];
const FUZZ_COUNT = 300;
const OLD_NAME = "old-name-in-command";

/** The word a step names, for the kinds of step that name one. */
function namedWord(finding: Finding): string | undefined {
  const step = finding.manualStep;
  if (step?.kind === OLD_NAME) {
    return step.word;
  }
  return step?.kind === "old-package-file" ? step.path : undefined;
}

/** The steps of a text whose word is not the Source at the step's span, with that text. */
function misnamedSteps(text: string): string[] {
  return scriptStepFindings(text, String).flatMap((finding) => {
    const word = namedWord(finding);
    const span = finding.wordSpan;
    const written = span && text.slice(span.start, span.end);
    return word === undefined || word === written ? [] : [`${JSON.stringify(text)}: ${word}`];
  });
}

/** An expansion that gives any number of words, in quotes too. */
const ARRAY = '"$' + '{FLAGS[@]}"';

describe("the steps of a shell script", () => {
  it("name each word as the Source writes it, over the fuzz corpus and the fixtures", () => {
    const fuzzTexts = FUZZ_SEEDS.flatMap((seed) =>
      fuzzCases("script", seed, FUZZ_COUNT).map(({ text }) => text),
    );
    const fixtureTexts = recordedProjects().flatMap((project) =>
      scriptTexts(project).map(({ text }) => text),
    );

    expect([...fuzzTexts, ...fixtureTexts].flatMap(misnamedSteps)).toEqual([]);
  });

  it("name a word of a backquote's script with the escapes the Source writes", () => {
    const text = 'echo `x\nX=$(pnpm exec openapi-typescript"\\$(V)" a.yaml -it)\necho `x\n';

    expect(scriptFindings(text, String).manualSteps).toEqual([
      { kind: OLD_NAME, location: "22", word: 'openapi-typescript"\\$(V)"', keptFlags: ["-it"] },
    ]);
  });

  it.for([
    ["scripts nested past the depth limit", `${"$(: ".repeat(17)}@W${")".repeat(17)}`],
    [
      "compound commands nested past the depth limit",
      `${"if true; then\n".repeat(300)}@W\n${"fi\n".repeat(300)}`,
    ],
    ["a line after a syntax error", "a )\n@W"],
  ] as const)("give a step to each old name in %s", ([, template]) => {
    const text = template.replace("@W", 'npx openapi-"typescript" a.yaml');

    expect(scriptFindings(text, String).manualSteps.map((step) => step.kind)).toEqual([OLD_NAME]);
  });

  it.for([
    ["x=`openapi-typescript' a`\n", "openapi-typescript' a"],
    ["((x=`npx '`v`openapi-typescript' a.yaml -it`))\n", "openapi-typescript' a.yaml -it"],
    ["x=`'openapi-typescript`\n", "'openapi-typescript"],
  ] as const)("give a step to a name before a quote that never closes in %j", ([text, word]) => {
    const steps = scriptFindings(text, String).manualSteps;

    expect(steps.map((step) => ("word" in step ? step.word : step.kind))).toEqual([word]);
  });

  it("give no step to a quote that never closes after other text", () => {
    expect(scriptFindings("x=`xopenapi-typescript' a`\n", String).manualSteps).toEqual([]);
  });

  it("give the flags of appended text after a program that may vary one step at the first", () => {
    const text = `G="\${GEN:-openapi-typescript}"; G+=" -it"; $G a.yaml\n`;

    expect(scriptFindings(text, String).manualSteps).toEqual([
      { kind: "variable-not-only-generator", location: "37", variable: "$G", flags: ["-it"] },
    ]);
  });

  it.for([
    ["an array after a quoted spec", `"$SPEC" ${ARRAY}`, ARRAY],
    ["an unquoted value after a quoted spec", '"$SPEC" -o "$OUT" $FLAGS', "$FLAGS"],
    ["the first of two unquoted values", "$SPEC $FLAGS", "$SPEC"],
    ["the first of two quoted values", '"$SPEC" "$MORE"', '"$SPEC"'],
    ["a known flag before an array", `a.yaml -i"t" ${ARRAY}`, '-i"t"'],
  ] as const)("a step names the first word that is open in number: %s", ([, words, blockedBy]) => {
    const { manualSteps } = scriptFindings(`npx openapi-typescript ${words}\n`, String);

    expect(manualSteps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", blockedBy }),
    ]);
  });

  // Atomic renames: the split flag blocks the rename, so the name is kept too; the one step
  // is at the name.
  it.for([
    ["X='npx openapi-typescript a.yaml -i'\"t\"\n", "7"],
    ["sh -c 'npx openapi-typescript a.yaml -i'\"t\"\n", "11"],
  ] as const)("keep the name before a flag that outside quotes split in %j", ([text, at]) => {
    expect(scriptFindings(text, String).manualSteps).toEqual([
      {
        kind: "old-name-in-command",
        location: at,
        word: "openapi-typescript",
        keptFlags: ["-it"],
        blockedBy: '-i\'"t"',
      },
    ]);
  });

  it("read the text before a hole in single quotes of a nested script once", () => {
    const text = "sh -c \"npx 'openapi-typescript$V' a.yaml\"\n";

    expect(scriptFindings(text, String).manualSteps).toEqual([
      { kind: OLD_NAME, location: "11", word: "'openapi-typescript$V'" },
    ]);
  });

  it("decide the words of appended text, never as a program of its own", () => {
    const text = "G=npx; G+=' openapi-typescript -it'; $G a.yaml";

    expect(scriptFindings(text, String)).toEqual({
      edits: [],
      changes: [],
      manualSteps: [{ kind: OLD_NAME, location: "12", word: "openapi-typescript" }],
    });
  });
});

describe("expandedParts", () => {
  it("leaves out a part that ends where the text starts", () => {
    const text = "'a'b";
    const [word] = wordsOf(lexShell({ text }).tokens);

    expect(word && expandedParts(text, word.parts, 3).derived.text).toBe("b");
  });

  it("gives an expansion of the shell outside as a hole, also in single quotes", () => {
    const text = `"a '$V' $(b)"`;
    const [word] = wordsOf(lexShell({ text }).tokens);
    const expanded = word && expandedParts(text, word.parts, 0);

    expect(expanded && [expanded.derived.text, expanded.holes]).toEqual([
      "a '$V' $(b)",
      [
        { start: 3, end: 5 },
        { start: 7, end: 11 },
      ],
    ]);
  });
});
