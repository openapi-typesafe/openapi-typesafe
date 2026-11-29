import { spawnSync } from "node:child_process";
import { parse } from "unbash";
import { describe, expect, it } from "vitest";
import { lexShell, wordsOf } from "../../../src/domain/shell-lexer/shell-lexer.js";
import type { ShellToken } from "../../../src/domain/shell-lexer/word-parts.js";
import { BASH5 } from "../../support/bash-oracle.js";
import { allParts } from "../../support/lexer-shadow.js";
import { fuzzCases } from "../../support/shell-fuzz.js";

/**
 * Property tests of the shell lexer against two oracles (ADR-048):
 * - unbash, a shell parser: each word it finds is a word of the lexer, and each word of the
 *   lexer that unbash has not is a reserved word, a brace of a group or the number of a
 *   redirection, which a parser and not a lexer tells apart;
 * - bash 5: when `bash -n` stops at the end of a text looking for a close, the lexer leaves an
 *   opener unclosed; and when the lexer does, `bash -n` fails, at the end or at a syntax error
 *   on the way (`A=(x` inside an array list), so bash runs none of the text either way.
 */
const SEEDS = [11, 12];
const CASES_PER_SEED = 200;
const SCRIPT_KINDS = ["script", "just-shebang"] as const;
/** Words that a parser reads as syntax: reserved words (POSIX 2.4) and the braces of a group. */
const PARSER_WORDS: ReadonlySet<string> = new Set(
  "if then else elif fi case in esac do done while until for function select ! { } [[ ]]".split(
    " ",
  ),
);
const REDIRECTION_RE = /^[<>]/;
const IO_NUMBER_RE = /^\d+$/;
const UNCLOSED_RE = /unexpected EOF while looking for matching|here-document at line \d+ delimited/;

function corpus(): string[] {
  return SCRIPT_KINDS.flatMap((kind) =>
    SEEDS.flatMap((seed) =>
      fuzzCases(kind, seed, CASES_PER_SEED).flatMap((fuzz) => fuzz.scripts ?? []),
    ),
  );
}

/** The spans of the words that unbash finds, outside the parts of other words. */
function unbashWords(text: string): string[] | undefined {
  let script: ReturnType<typeof parse>;
  try {
    script = parse(text);
  } catch {
    return undefined;
  }
  // A text that unbash cannot parse gives words up to its error only.
  if ((script.errors ?? []).length > 0) {
    return undefined;
  }
  const spans: string[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
    } else if (typeof node === "object" && node !== null) {
      const { type, pos, end } = node as { type?: string; pos?: number; end?: number };
      if (type === "Word" || type === "Assignment" || type === "HereDocDelimiter") {
        spans.push(`${pos}:${end}`);
      }
      for (const [key, value] of Object.entries(node)) {
        if (key !== "parts" && type !== "Assignment") {
          visit(value);
        }
      }
    }
  };
  visit(script);
  return spans;
}

const slice = (text: string, key: string): string => {
  const [start, end] = key.split(":").map(Number);
  return text.slice(start, end);
};

const isUnclosed = (tokens: readonly ShellToken[]): boolean =>
  tokens.some(
    (token) =>
      (token.kind === "heredoc-bodies" && !token.isClosed) ||
      (token.kind === "word" &&
        allParts(token.parts).some((part) => "isClosed" in part && !part.isClosed)),
  );

/** Whether the lexer word at `index` of `tokens` is one that only a parser tells apart. */
function isParserWord(text: string, tokens: readonly ShellToken[], index: number): boolean {
  const token = tokens[index];
  const next = tokens[index + 1];
  const word = token === undefined ? "" : text.slice(token.span.start, token.span.end);
  const isIoNumber =
    IO_NUMBER_RE.test(word) &&
    next?.kind === "operator" &&
    next.span.start === token?.span.end &&
    REDIRECTION_RE.test(next.operator);
  return PARSER_WORDS.has(word) || isIoNumber;
}

describe("the shell lexer against unbash", () => {
  const texts = corpus().filter((text) => !isUnclosed(lexShell({ text }).tokens));

  it("finds the words that unbash finds, and others only where a parser tells them apart", () => {
    const differences: string[] = [];
    let compared = 0;

    for (const text of texts) {
      const theirs = unbashWords(text);
      if (theirs !== undefined) {
        compared++;
        const { tokens } = lexShell({ text });
        const ours = new Set(wordsOf(tokens).map(({ span }) => `${span.start}:${span.end}`));
        const theirSet = new Set(theirs);
        differences.push(
          ...theirs
            .filter((span) => !ours.has(span))
            .map(
              (span) => `unbash ${JSON.stringify(slice(text, span))} in ${JSON.stringify(text)}`,
            ),
        );
        tokens.forEach((token, index) => {
          const key = `${token.span.start}:${token.span.end}`;
          if (token.kind === "word" && !theirSet.has(key) && !isParserWord(text, tokens, index)) {
            differences.push(
              `lexer ${JSON.stringify(slice(text, key))} in ${JSON.stringify(text)}`,
            );
          }
        });
      }
    }

    expect(differences).toEqual([]);
    expect(compared).toBeGreaterThan(texts.length / 2);
  });
});

describe.skipIf(BASH5 === undefined)("the shell lexer against bash 5", () => {
  it("leaves an opener unclosed where bash -n looks for a close, and only where bash -n fails", () => {
    const disagreements = corpus().filter((text) => {
      const check = spawnSync(BASH5 as string, ["-n"], { input: text, encoding: "utf8" });
      const isLexedUnclosed = isUnclosed(lexShell({ text }).tokens);
      return isLexedUnclosed ? check.status === 0 : UNCLOSED_RE.test(check.stderr);
    });

    expect(disagreements).toEqual([]);
  });
});
