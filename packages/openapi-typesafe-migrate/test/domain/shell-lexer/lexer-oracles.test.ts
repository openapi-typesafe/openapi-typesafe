import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { lexShell, wordsOf } from "../../../src/domain/shell-lexer/shell-lexer.js";
import type { ShellToken } from "../../../src/domain/shell-lexer/word-parts.js";
import { BASH_UNCLOSED_RE, bash5For } from "../../support/bash-oracle.js";
import { fuzzCases } from "../../support/shell-fuzz.js";
import { isParserWord, unbashWords } from "../../support/unbash-words.js";
import { allParts } from "../../support/word-part-lists.js";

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
/** About 800 runs of `bash -n`, each a few milliseconds, and slower on a loaded machine. */
const BASH_CHECKS_TIMEOUT_MS = 60_000;

function corpus(): string[] {
  return SCRIPT_KINDS.flatMap((kind) =>
    SEEDS.flatMap((seed) =>
      fuzzCases(kind, seed, CASES_PER_SEED).flatMap((fuzz) => fuzz.scripts ?? []),
    ),
  );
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

describe("the shell lexer against bash 5", () => {
  it("leaves an opener unclosed where bash -n looks for a close, and only where bash -n fails", {
    timeout: BASH_CHECKS_TIMEOUT_MS,
  }, (context) => {
    const bash = bash5For(context);

    const disagreements = corpus().filter((text) => {
      const check = spawnSync(bash, ["-n"], { input: text, encoding: "utf8" });
      const isLexedUnclosed = isUnclosed(lexShell({ text }).tokens);
      return isLexedUnclosed ? check.status === 0 : BASH_UNCLOSED_RE.test(check.stderr);
    });

    expect(disagreements).toEqual([]);
  });
});
