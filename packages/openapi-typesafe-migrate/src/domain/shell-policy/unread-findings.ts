import type { Finding, Locate } from "../argument-findings.js";
import { commandRoles } from "../command-roles.js";
import { appendAll } from "../list-append.js";
import { namesOriginalPackage } from "../package-names.js";
import type { ScriptSpan } from "../shell-invocations/invocation-finder.js";
import {
  derivedScript,
  expandedParts,
  holesWithin,
  placeOf,
  type ScriptText,
} from "../shell-invocations/script-text.js";
import { backquoteScript } from "../shell-lexer/backquote-scripts.js";
import { type LexedScript, lexShell, spanTokens } from "../shell-lexer/shell-lexer.js";
import type { LexedWord, ShellToken, WordPart } from "../shell-lexer/word-parts.js";
import type { ShellWord } from "../shell-word-parts.js";
import { decideUnread, type PolicyWord, type WordRole } from "./decide.js";
import { wholeWordSpan } from "./step-words.js";
import { hasBlank, wordPieces } from "./word-pieces.js";

/**
 * Text that bash does not run (after a syntax error) or that the tool does not read (past the
 * depth limit) is never silence (ADR-048). The lexer reads it without the parser, which it needs
 * no structure for, and each word in it, at any depth, gets the policy's decision in the role
 * that the role tables give it: a word that the policy would rename or report gets a step, so
 * the user checks it. Nothing is renamed, since bash runs none of it.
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

/** A word of unread text, with the role that the role tables give it in its command. */
interface UnreadWord {
  readonly policy: PolicyWord;
  readonly role: WordRole;
}

/** How an expansion reads in the value of an unread word: a value the tool does not know. */
const EXPANSION_VALUE = "$_";

/**
 * A word of unread text for the role tables, built from its pieces: an expansion stands as one
 * mark, not as its text, so a word that holds the rest of the text in a substitution or an
 * unclosed opener costs its pieces, not its length; the runs of its parts read that text. Its
 * raw text keeps the `\` of each escape, as cmd.exe reads a Windows path
 * (`node_modules\.bin\openapi-typescript.cmd`, program-paths.ts).
 */
function unreadShellWord(script: ScriptText, word: LexedWord): ShellWord {
  const joined = (isWindowsPath: boolean): string =>
    wordPieces(script.text, word.parts, 0, isWindowsPath)
      .map((piece) => (piece.kind === "text" ? piece.text : EXPANSION_VALUE))
      .join("");
  const { start, end } = placeOf(script, word.span);
  return { start, end, value: joined(false), raw: joined(true) };
}

/**
 * The words of one command of unread text in their roles. The parser does not read the text,
 * but the lexer splits it at operators, so the role tables still find the program: a word is
 * decided as it would be if bash ran the line.
 */
function commandWords(script: ScriptText, lexed: readonly LexedWord[]): UnreadWord[] {
  const words = lexed.map((word) => unreadShellWord(script, word));
  const program = commandRoles(words).program;
  // A program word the tool does not know (`$(D) openapi-typescript`, D := npx) may be a
  // launcher, so the word after it may be the program that runs (round 23).
  const isUnknownProgram =
    program !== undefined && words[program]?.value.includes(EXPANSION_VALUE) === true;
  const isProgramAt = (index: number) =>
    index === program || (isUnknownProgram && index === (program as number) + 1);
  return lexed.map((word, index) => ({
    policy: { script, lexed: word, word: words[index] as ShellWord },
    role: isProgramAt(index) ? "program" : "argument",
  }));
}

/** How a step of unread text is placed: the report's place of an offset, and the Source. */
interface StepPlace {
  readonly locate: Locate;
  readonly source: string;
  /** Whether only programs get steps: data that may run (the second-shell fallback). */
  readonly isProgramOnly?: boolean;
}

/** The step of one word of unread text in its role, if the policy gives it one. */
function wordStep(run: TokenRun, word: UnreadWord, place: StepPlace): Finding[] {
  const isSkipped = place.isProgramOnly === true && word.role !== "program";
  if (isSkipped || decideUnread(word.policy, word.role).kind !== "step") {
    return [];
  }
  const wordSpan = wholeWordSpan(place.source, placeOf(run.script, word.policy.lexed.span));
  const location = place.locate(wordSpan.start);
  const text = place.source.slice(wordSpan.start, wordSpan.end);
  const manualStep = { kind: "old-name-in-command", location, word: text } as const;
  return [{ offset: wordSpan.start, manualStep, wordSpan }];
}

/**
 * The runs nested in a word without a step: its parts, and its value read as a command line
 * when it has blanks (`echo "npx …"`, a quote that never closes), as the InvocationFinder reads
 * a quoted command line.
 */
function wordRuns(run: TokenRun, word: UnreadWord): TokenRun[] {
  const { lexed } = word.policy;
  const parts = partRuns(run, lexed.parts);
  if (!hasBlank(wordPieces(run.script.text, lexed.parts))) {
    return parts;
  }
  const expanded = expandedParts(run.script.text, lexed.parts, lexed.span.start);
  const script = derivedScript(run.script, expanded, false);
  return [...parts, spanRun(script, { start: 0, end: script.text.length })];
}

/** The words of the commands of a run in their roles, and its here-document bodies. */
function runItems(run: TokenRun): (UnreadWord | TokenRun)[] {
  const items: (UnreadWord | TokenRun)[] = [];
  let command: LexedWord[] = [];
  for (const token of [...run.tokens, undefined]) {
    if (token?.kind === "word") {
      command.push(token);
      continue;
    }
    appendAll(items, commandWords(run.script, command));
    command = [];
    if (token?.kind === "heredoc-bodies") {
      items.push(spanRun(run.script, token.span));
    }
  }
  return items;
}

/**
 * The steps of one unread text, its nested texts read with a work list, not recursion. A word
 * with a step names its nested texts too, so they are not read again: the steps never overlap,
 * and the text they name together is never longer than the unread text.
 */
function unreadSteps(unread: ScriptSpan, place: StepPlace): Finding[] {
  const found: Finding[] = [];
  const pending = [spanRun(unread.script, unread.local)];
  for (let run = pending.pop(); run !== undefined; run = pending.pop()) {
    for (const item of runItems(run)) {
      if (!("role" in item)) {
        pending.push(item);
        continue;
      }
      const steps = wordStep(run, item, place);
      appendAll(found, steps);
      appendAll(pending, steps.length === 0 ? wordRuns(run, item) : []);
    }
  }
  return found;
}

/**
 * The steps of data that may run (ADR-048, the second-shell fallback): each command in it whose
 * program names an old package gets a step; its arguments, prose in an `echo`, get none.
 */
export const dataFindings = (
  data: readonly ScriptSpan[],
  locate: Locate,
  source: string,
): Finding[] => data.flatMap((text) => unreadSteps(text, { locate, source, isProgramOnly: true }));

/** The steps of the texts that are not read, in the Source `source`. */
export const unreadFindings = (
  unread: readonly ScriptSpan[],
  locate: Locate,
  source: string,
): Finding[] => unread.flatMap((text) => unreadSteps(text, { locate, source }));

/**
 * The findings of `decided` without the edits inside a text written to a file that a program
 * reads on its own as config, which names an old package: `echo 'npx openapi-typescript -it'`
 * written to a Makefile or to a file it includes. That text runs later where the tool does not
 * read it, so its old names get steps (ADR-048 item 6); a rename of a command line inside it
 * would disagree with them.
 */
export function withoutWrittenEdits(
  decided: readonly Finding[],
  config: readonly ScriptSpan[],
  source: string,
): Finding[] {
  const places = config
    .map(({ script, local }) => placeOf(script, local))
    .filter(({ start, end }) => namesOriginalPackage(source.slice(start, end)));
  const isInside = (at: number) => places.some(({ start, end }) => at >= start && at < end);
  return decided.filter(({ edit }) => edit === undefined || !isInside(edit.start));
}
