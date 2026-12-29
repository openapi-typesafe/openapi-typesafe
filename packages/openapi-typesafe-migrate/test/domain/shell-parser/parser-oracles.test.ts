import { describe, expect, it } from "vitest";
import { lexShell } from "../../../src/domain/shell-lexer/shell-lexer.js";
import { NestedSyntax } from "../../../src/domain/shell-parser/nested-syntax.js";
import type { ShellScript } from "../../../src/domain/shell-parser/shell-ast.js";
import { parseShell } from "../../../src/domain/shell-parser/shell-parser.js";
import { bash5For, isRejectedByBash } from "../../support/bash-oracle.js";
import { fuzzCases } from "../../support/shell-fuzz.js";
import { unbashWords } from "../../support/unbash-words.js";

/**
 * Property tests of the shell parser against two oracles (ADR-048 step 2):
 * - bash 5: the parser has an Unread for a syntax error exactly where `bash -n` rejects the text;
 * - unbash: in a text that bash accepts, each word unbash finds is a word of the parse.
 */
const SEEDS = [21, 22];
const CASES_PER_SEED = 300;
const SCRIPT_KINDS = ["script", "just-shebang"] as const;
/** About 1200 runs of `bash -n`, each a few milliseconds, and slower on a loaded machine. */
const BASH_CHECKS_TIMEOUT_MS = 120_000;

const corpus = (): string[] =>
  SCRIPT_KINDS.flatMap((kind) =>
    SEEDS.flatMap((seed) =>
      fuzzCases(kind, seed, CASES_PER_SEED).flatMap((fuzz) => fuzz.scripts ?? []),
    ),
  );

function parse(text: string): ShellScript {
  const lexed = lexShell({ text });
  const hasNestedError = new NestedSyntax(text, parseShell).checkOf(lexed);
  return parseShell(text, lexed.tokens, { hasNestedError });
}

/** The spans of the words of a parse, and whether it stopped at a syntax error. */
function readParse(node: unknown, read: { spans: Set<string>; hasSyntaxError: boolean }): void {
  if (Array.isArray(node)) {
    for (const item of node) {
      readParse(item, read);
    }
  } else if (typeof node === "object" && node !== null) {
    const { kind, span, reason } = node as {
      kind?: string;
      span?: { start: number; end: number };
      reason?: string;
    };
    read.hasSyntaxError ||= kind === "unread" && reason === "syntax";
    if (kind === "word" && span !== undefined) {
      read.spans.add(`${span.start}:${span.end}`);
      return;
    }
    for (const value of Object.values(node)) {
      readParse(value, read);
    }
  }
}

const readOf = (text: string) => {
  const read = { spans: new Set<string>(), hasSyntaxError: false };
  readParse(parse(text), read);
  return read;
};

describe("the shell parser against bash 5 and unbash", () => {
  it("stops at a syntax error exactly where bash -n rejects the text", {
    timeout: BASH_CHECKS_TIMEOUT_MS,
  }, (context) => {
    const bash = bash5For(context);

    const disagreements = corpus().filter(
      (text) => readOf(text).hasSyntaxError !== isRejectedByBash(bash, text),
    );

    expect(disagreements).toEqual([]);
  });

  it.for([
    "[[ $a =~ ^p@([0-9]+)$ ]] && b",
    "[[ $a =~ (x|y)z ]]",
    "[[ $a =~ key=(x|y) ]]",
    "[[ ( $a > b || -f c ) &&\n -n d ]] 2>e; f",
    "if [[ $a == *(x|y) ]]; then b; fi",
    "[[ $a == b",
    "[[ $a ; b ]]",
    "[[ -n $a & b ]]",
    "[[ $(x; ) ) ]]",
  ])("agrees with bash -n on the test %j", (text, context) => {
    expect(readOf(text).hasSyntaxError).toBe(isRejectedByBash(bash5For(context), text));
  });

  it("reads every word that unbash finds in a text without a syntax error", () => {
    const texts = corpus().filter((text) => !readOf(text).hasSyntaxError);

    const missed = texts.flatMap((text) => {
      const { spans } = readOf(text);
      return (unbashWords(text) ?? [])
        .filter((span) => !spans.has(span))
        .map((span) => `${span} in ${JSON.stringify(text)}`);
    });

    expect(missed).toEqual([]);
    expect(texts.length).toBeGreaterThan(corpus().length / 2);
  });
});
