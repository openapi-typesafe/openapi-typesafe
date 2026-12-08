import { describe, expect, it } from "vitest";
import {
  bridgedWord,
  derivedScript,
  expandedParts,
  sourceScript,
} from "../../../src/domain/shell-invocations/script-text.js";
import { lexShell, wordsOf } from "../../../src/domain/shell-lexer/shell-lexer.js";
import {
  type Decision,
  decide,
  decideUnread,
  decideValue,
} from "../../../src/domain/shell-policy/decide.js";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { wordPieces } from "../../../src/domain/shell-policy/word-pieces.js";

/** The policy of ADR-048 step 2 on one word in its role. */

function decisionOf(text: string, role: "program" | "argument", isWindowsShell = false): Decision {
  const script = sourceScript(text, [], isWindowsShell);
  const [lexed] = wordsOf(lexShell({ text }).tokens);
  if (lexed === undefined) {
    throw new Error("no word");
  }
  return decide({ script, lexed, word: bridgedWord(script, lexed) }, role);
}

const RENAME = (start: number) => ({ kind: "rename", span: { start, end: start + 18 } });
const STEP = { kind: "step", step: "old-name-in-command" };

describe("decide in a text that cmd.exe may read", () => {
  it.for([
    ["node_modules\\.bin\\openapi-typescript.cmd", RENAME(18)],
    ["node_modules\\.bin\\openapi-typescript", RENAME(18)],
    ["C:\\tools\\openapi-typescript.cmd", STEP],
  ] as const)("decides the program word %j as cmd.exe reads it", ([text, expected]) => {
    expect(decisionOf(text, "program", true)).toEqual(expected);
  });
});

describe("decide", () => {
  it.for([
    ["openapi-typescript", RENAME(0)],
    ['"openapi-typescript"', RENAME(1)],
    ["./node_modules/.bin/openapi-typescript", RENAME(20)],
    ["$BIN/.bin/openapi-typescript", RENAME(10)],
    // A POSIX shell takes the unquoted `\` off: only cmd.exe runs the bin (below).
    ["node_modules\\.bin\\openapi-typescript.cmd", STEP],
    ["node_modules\\.bin\\openapi-typescript", STEP],
    // Double quotes keep the `\`, but a POSIX shell never reads it as a folder separator: the
    // word is one file name on Linux, and only its Windows reading names the generator.
    ['"node_modules\\.bin\\openapi-typescript"', STEP],
    ["openapi-typescript@7", { kind: "step", step: "versioned-command" }],
    ["node_modules/openapi-typescript/bin/cli.js", { kind: "step", step: "old-package-file" }],
    ["/usr/local/bin/openapi-typescript", STEP],
    ["C:\\tools\\openapi-typescript.cmd", STEP],
    ["open'api'-typescript", STEP],
    ["./node_modules/.bin/open'api'-typescript", STEP],
    ["openapi-typescript$(V)", STEP],
    ["$(X)openapi-typescript", STEP],
    ["/opt/$((1))/openapi-typescript`v`", STEP],
    ["./node_modules/.bin/$(v)openapi-typescript", STEP],
    ["openapi-fetch", STEP],
    ["'openapi-typescript$(V)'", { kind: "ignore" }],
    ["openapi-typescript$(V)/x", STEP],
    ["/opt/bin/openapi-typescript/x", { kind: "ignore" }],
    ["./node_modules/openapi-typescript$V/bin/cli.js", STEP],
    ["xopenapi-typescript", { kind: "ignore" }],
    ["$openapi", { kind: "ignore" }],
    ["openapi\\-typescript", STEP],
    ["open\\\napi-typescript", STEP],
    ["/opt/bin/openapi-fetch$(V)", { kind: "ignore" }],
    // Round 9: a half of the name that an expansion may complete is never silent.
    ["openapi-$KIND", STEP],
    ["./node_modules/.bin/openapi-$KIND", STEP],
    ["$A-typescript", STEP],
    ["open$(X)typescript", STEP],
    ["openapi-$K.cmd", STEP],
    ["$'openapi-\\x74ypescript'", STEP],
    ["openapi-$K/x", { kind: "ignore" }],
    ["openapi-$(K)-cli", { kind: "ignore" }],
    ["$A-typescriptx", { kind: "ignore" }],
    ["openapi-$(K)typescriptypescript", { kind: "ignore" }],
    ["op$(K)script", { kind: "ignore" }],
    ["openapi-$(A)type$(B)", STEP],
    ["openapi-$(A)xyz$(B)", { kind: "ignore" }],
    // The middle text takes the place where the last one must start: no value can spell it.
    ["openapi-$(A)script$(B)script", { kind: "ignore" }],
    ["openapi-$(A)type$(B)script", STEP],
    // A version from an expansion still pins the generator, as a literal version does.
    ["openapi-typescript@$(V)", { kind: "step", step: "versioned-command" }],
    ['openapi-typescript""', RENAME(0)],
    ['"openapi-typescript".cmd', RENAME(1)],
    ["a/openapi-typescript/node_modules/.bin/openapi-typescrip\\t", STEP],
  ] as const)("decides the program word %j", ([text, expected]) => {
    expect(decisionOf(text, "program")).toEqual(expected);
  });

  it.for([
    ["openapi-typescript", STEP],
    ['"$BIN"openapi-typescript', STEP],
    ["a.yaml", { kind: "ignore" }],
    ["openapi-\\\ntypescript", STEP],
    ['"openapi-\\\ntypescript"', STEP],
    ["$NM/openapi-fetch/x.js", STEP],
    ["a/node_modules/openapi-fetch", STEP],
    ["$A/x/openapi-fetch", { kind: "ignore" }],
    ["$A/node_modules/openapi-fetch/x", STEP],
    ["$(npm bin)/openapi-typescript$(V)", STEP],
    // A Windows path names folders with each `\`, also where bash would read an escape.
    ["node_modules\\.bin\\openapi-typescript.cmd", STEP],
    ["node_modules\\.bin\\openapi-typescript$(V).exe", STEP],
    ["C:\\tools\\openapi-typescript", STEP],
    ["a\\.b\\c", { kind: "ignore" }],
  ] as const)("decides the argument %j", ([text, expected]) => {
    expect(decisionOf(text, "argument")).toEqual(expected);
  });

  it("decides the value of a variable passed to a program from its offset", () => {
    const text = "GEN=openapi-typescript";
    const script = sourceScript(text);
    const [lexed] = wordsOf(lexShell({ text }).tokens);
    const policy = lexed && { script, lexed, word: bridgedWord(script, lexed) };

    expect(policy && [decideValue(policy, 4), decideValue(policy, 22)]).toEqual([
      STEP,
      { kind: "ignore" },
    ]);
  });

  it("renames a name of a quote-removed script only where it is written in one piece", () => {
    const text = "'openapi-typescript' a";
    const outer = sourceScript(text);
    const [quoted] = wordsOf(lexShell({ text }).tokens);
    const derived = quoted && expandedParts(text, quoted.parts, 0);
    const script = derived && derivedScript(outer, derived, false);
    const [lexed] = script ? wordsOf(lexShell({ text: script.text }).tokens) : [];
    const word = script && lexed && bridgedWord(script, lexed);

    expect(script && lexed && word && decide({ script, lexed, word }, "program")).toEqual(
      RENAME(1),
    );
  });
});

describe("decide on a program word with blanks", () => {
  // A program word with blanks is a command line that another layer reads (eval of a value).
  it.for([
    ['"npx openapi-typescript a.yaml"', STEP],
    ['"npx openapi-typescript/x"', { kind: "ignore" }],
    ['"echo openapi-typescriptx"', { kind: "ignore" }],
    // The whole word is a path to the bin name, as bash runs it: renamed where it is written.
    ['"run ./node_modules/.bin/openapi-typescript"', RENAME(25)],
  ] as const)("decides %j", ([text, decision]) => {
    expect(decisionOf(text, "program")).toEqual(decision);
  });

  it("does not split an argument with blanks: a program reads it, not a shell", () => {
    expect(decisionOf('"npx openapi-typescript a.yaml"', "argument")).toEqual({ kind: "ignore" });
  });
});

describe("decide on a word with a brace list", () => {
  // Bash makes a word of each alternative, glued to the text around the list.
  it.for([
    ["{openapi-typescript,x}", "program", STEP],
    ["{x,./node_modules/.bin/openapi-typescript}", "program", STEP],
    ["{x,openapi-fetch}", "argument", STEP],
    ["./node_modules/.bin/{openapi-typescript,x}", "program", STEP],
    ["$X{openapi-typescript,x}", "program", STEP],
    ["{openapi-typescript,x}y", "program", { kind: "ignore" }],
    ["x{openapi-typescript,y}", "argument", { kind: "ignore" }],
    ["{openapi-typescript}", "program", { kind: "ignore" }],
    ["'{openapi-typescript,x}'", "program", { kind: "ignore" }],
  ] as const)("decides %j as %s", ([text, role, decision]) => {
    expect(decisionOf(text, role)).toEqual(decision);
  });

  it("reads each alternative of a long list alone, so the work stays linear: a step if one names", () => {
    const alternatives = Array.from({ length: 100 }, (_, index) => `x${index}`);
    const text = `y{${[...alternatives, "openapi-fetch"].join(",")}}z`;

    expect(decisionOf(text, "argument")).toEqual(STEP);
  });

  it("gives a step past the bound where the word holds part of the generator's name", () => {
    const alternatives = Array.from({ length: 100 }, (_, index) => `x${index}`);
    const text = `openapi-{${[...alternatives, "typescript"].join(",")}}`;

    expect(decisionOf(text, "program")).toEqual(STEP);
  });

  it("stays quiet past the bound where no part of the word names the generator", () => {
    const alternatives = Array.from({ length: 100 }, (_, index) => `x${index}`);
    const text = `prettier-{${alternatives.join(",")}}`;

    expect(decisionOf(text, "program")).toEqual({ kind: "ignore" });
  });
});

describe("decideUnread on text that bash does not run", () => {
  it.for([
    ["openapi-typescript", "program", STEP],
    ["./node_modules/.bin/openapi-typescript", "program", STEP],
    ["openapi-typescript", "argument", STEP],
    ['"npx openapi-typescript a.yaml', "program", STEP],
    ["https://openapi-ts.dev/openapi-typescript/x", "argument", { kind: "ignore" }],
    ["https://x/node_modules/.bin/openapi-typescript", "argument", { kind: "ignore" }],
    ['"openapi-typescriptx', "program", { kind: "ignore" }],
    ["my-openapi-fetch", "argument", { kind: "ignore" }],
  ] as const)("decides %j as the %s", ([text, role, decision]) => {
    const script = sourceScript(text);
    const [lexed] = wordsOf(lexShell({ text }).tokens);
    const word = lexed && bridgedWord(script, lexed);

    expect(lexed && word && decideUnread({ script, lexed, word }, role)).toEqual(decision);
  });
});

describe("wordPieces", () => {
  it("leaves out a part that ends where the pieces start", () => {
    const text = "$X-ab";
    const [word] = wordsOf(lexShell({ text }).tokens);

    expect(word && wordPieces(text, word.parts, 2)).toEqual([{ kind: "text", text: "-ab" }]);
  });
});

describe("scriptFindings", () => {
  it("renames the flags after a renamed generator and reports text after a syntax error", () => {
    const found = scriptFindings("npx openapi-typescript a -it\nb )\nnpx openapi-fetch", () => "x");

    expect([found.edits.length, found.manualSteps.map((step) => step.kind)]).toEqual([
      2,
      ["old-name-in-command"],
    ]);
  });

  it("reports the old flags after a variable that runs the generator", () => {
    const found = scriptFindings('GEN="npx openapi-typescript"; $GEN a.yaml -it', () => "x");

    expect(found.changes.map((change) => change.kind)).toContain("flag-renamed");
  });

  it("reports the code of an inline program that names an old package", () => {
    const found = scriptFindings("node -e 'require(\"openapi-typescript\")'", () => "x");

    expect(found.manualSteps.map((step) => step.kind)).toEqual(["script-not-shell"]);
  });

  it("renames an installed package and reads text appended to a variable after it", () => {
    const found = scriptFindings(
      'npm i openapi-typescript\nG="npx openapi-typescript"\nG+=" -it"\n$G',
      () => "x",
    );

    expect(found.changes.map((change) => change.kind)).toEqual([
      "package-name-renamed",
      "command-renamed",
      "flag-renamed",
    ]);
  });

  it("places the old flags after a variable that may run another program at the variable", () => {
    const text = 'if a; then G=foo; else G="npx openapi-typescript"; fi\n  $G a.yaml -it';

    expect(scriptFindings(text, String).manualSteps).toEqual([
      { kind: "variable-not-only-generator", location: "56", variable: "$G", flags: ["-it"] },
    ]);
  });

  it("places a step of unread text at the run that names the old package", () => {
    expect(scriptFindings("a )\nx openapi-typescript", String).manualSteps).toEqual([
      { kind: "old-name-in-command", location: "6", word: "openapi-typescript" },
    ]);
  });

  it("reports each old name in text that is not read, by its word", () => {
    const found = scriptFindings(
      "a )\nx openapi-typescript;openapi-fetch xopenapi-fetch",
      () => "x",
    );

    expect(found.manualSteps).toEqual([
      { kind: "old-name-in-command", location: "x", word: "openapi-typescript" },
      { kind: "old-name-in-command", location: "x", word: "openapi-fetch" },
    ]);
  });
});
