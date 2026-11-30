import type { Finding, Locate } from "../argument-findings.js";
import type { UnreadText } from "../shell-invocations/invocation-finder.js";
import {
  derivedScript,
  holesWithin,
  placeOf,
  type ScriptText,
} from "../shell-invocations/script-text.js";
import { backquoteScript } from "../shell-lexer/backquote-scripts.js";
import { type LexedScript, lexShell, spanTokens } from "../shell-lexer/shell-lexer.js";
import type { ShellToken, WordPart } from "../shell-lexer/word-parts.js";
import { decideWord } from "./decide.js";
import { wholeWordSpan } from "./step-words.js";

/**
 * Text that bash does not run (after a syntax error) or that the tool does not read (past the
 * depth limit) is never silence (ADR-048). The lexer reads it without the parser, which it needs
 * no structure for, and each word in it, at any depth, gets the policy's decision as an argument:
 * a word that names an original package gets a step, so the user checks it. Nothing is renamed.
 */

/** Tokens to read: of one lexed text of a script. */
interface TokenRun {
  readonly script: ScriptText;
  readonly lexed: LexedScript;
  readonly tokens: readonly ShellToken[];
}

/** A run of the tokens of a span of a script, lexed with the script's holes. */
function spanRun(script: ScriptText, span: { start: number; end: number }): TokenRun {
  const lexed = lexShell({ text: script.text, span, holes: holesWithin(script, span) });
  return { script, lexed, tokens: lexed.tokens };
}

/** The runs of the tokens inside some parts of a word: every nested text, read once. */
function partRuns(run: TokenRun, parts: readonly WordPart[]): TokenRun[] {
  return parts.flatMap((part): TokenRun[] => {
    switch (part.kind) {
      case "subst":
      case "array-list":
      case "param":
      case "arith":
        return [{ ...run, tokens: spanTokens(run.lexed, part.body) }];
      case "double-quoted":
        return partRuns(run, part.parts);
      case "backquote": {
        const derived = backquoteScript(run.script.text, part);
        const script = derivedScript(run.script, { derived, holes: [] }, true);
        return [spanRun(script, { start: 0, end: script.text.length })];
      }
      default:
        return [];
    }
  });
}

/** How a step of unread text is placed: the report's place of an offset, and the Source. */
interface StepPlace {
  readonly locate: Locate;
  readonly source: string;
}

/** The step of one word of unread text, if the policy gives it one; named by the Source. */
function wordStep(run: TokenRun, token: ShellToken, place: StepPlace): Finding[] {
  if (token.kind !== "word") {
    return [];
  }
  if (decideWord(run.script, token).kind !== "step") {
    return [];
  }
  const wordSpan = wholeWordSpan(place.source, placeOf(run.script, token.span));
  const location = place.locate(wordSpan.start);
  const word = place.source.slice(wordSpan.start, wordSpan.end);
  const manualStep = { kind: "old-name-in-command", location, word } as const;
  return [{ offset: wordSpan.start, manualStep, wordSpan }];
}

/** The runs nested in one token: the parts of a word, a here-document body read as a script. */
function nestedRuns(run: TokenRun, token: ShellToken): TokenRun[] {
  if (token.kind === "word") {
    return partRuns(run, token.parts);
  }
  return token.kind === "heredoc-bodies" ? [spanRun(run.script, token.span)] : [];
}

/**
 * The steps of one unread text, its nested texts read with a work list, not recursion. A word
 * with a step names its nested texts too, so they are not read again: the steps never overlap,
 * and the text they name together is never longer than the unread text.
 */
function unreadSteps(unread: UnreadText, place: StepPlace): Finding[] {
  const found: Finding[] = [];
  const pending = [spanRun(unread.script, unread.local)];
  for (let run = pending.pop(); run !== undefined; run = pending.pop()) {
    for (const token of run.tokens) {
      const steps = wordStep(run, token, place);
      found.push(...steps);
      pending.push(...(steps.length === 0 ? nestedRuns(run, token) : []));
    }
  }
  return found;
}

/** The steps of the texts that are not read, in the Source `source`. */
export const unreadFindings = (
  unread: readonly UnreadText[],
  locate: Locate,
  source: string,
): Finding[] => unread.flatMap((text) => unreadSteps(text, { locate, source }));
