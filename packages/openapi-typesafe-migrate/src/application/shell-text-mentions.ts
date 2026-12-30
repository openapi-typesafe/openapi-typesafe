import {
  type CommandText,
  dockerfileCommandTexts,
  justfileRecipeTexts,
  makefileRecipeTexts,
  makefileShellTexts,
} from "../domain/file-command-texts.js";
import { withoutPrintedText } from "../domain/make-unread-calls.js";
import { GENERATOR_COMMAND } from "../domain/package-names.js";
import { isInSpans, printedHeredocSpans } from "../domain/shell-invocations/printed-heredocs.js";
import { textArgumentSpans } from "../domain/shell-invocations/text-arguments.js";
import { lexShell } from "../domain/shell-lexer/shell-lexer.js";
import type { Span } from "../domain/source/span.js";
import { lineLocator } from "../domain/text-lines.js";
import { hasCommandPlace } from "./command-places.js";
import type { LineAt } from "./data-value-mentions.js";
import type { ShellTextKind } from "./file-migrations.js";
import { type LineOutcomes, putOutcome, safe, UNACCOUNTED } from "./mention-outcomes.js";
import { namesOldName, OLD_NAME_RE, withoutUrls } from "./old-name-words.js";

/**
 * The mentions of the old generator in the texts a file's kind reads as shell (ADR-048, "Fail
 * closed", stage (b)), as the shared lexer reads their words: a script whole, the recipes of a
 * Makefile or a justfile, the instructions of a Dockerfile.
 */

const NEWLINE = "\n";

/** The text a kind reads, and its shell texts: a script whole, the recipes of others. */
export interface ShellView {
  readonly text: string;
  readonly texts: readonly CommandText[];
}

/** The shell view of a file of a kind; a Makefile's printed text is blanked (no command). */
export const SHELL_VIEWS: Readonly<Record<ShellTextKind, (text: string) => ShellView>> = {
  script: (text) => ({ text, texts: [{ offset: 0, text }] }),
  makefile: (text) => {
    const read = withoutPrintedText(text);
    return { text: read, texts: [...makefileRecipeTexts(read), ...makefileShellTexts(read)] };
  },
  justfile: (text) => ({ text, texts: justfileRecipeTexts(text) }),
  dockerfile: (text) => ({ text, texts: dockerfileCommandTexts(text) }),
};

/** The outcomes of a file's shell texts, and the first and last lines of each mention's word. */
export interface ShellMentions {
  readonly outcomes: LineOutcomes;
  readonly wordLines: Map<number, readonly [number, number]>;
}

export const noShellMentions = (): ShellMentions => ({ outcomes: new Map(), wordLines: new Map() });

/**
 * The outcomes of the lines of one shell text, as the shared lexer reads its words: a word that
 * names the old generator is a command place unless a command only prints or searches it
 * (`echo`, `grep`); a here-document line counts only at a command-like place.
 */
function shellTextOutcomes(shellText: CommandText, lineAt: LineAt, found: ShellMentions): void {
  const { text } = shellText;
  if (!text.includes(GENERATOR_COMMAND)) {
    return;
  }
  const lineIn = textLines(shellText, lineAt);
  const printed = new Set(textArgumentSpans(text).map(({ start }) => start));
  let printedBodies: readonly Span[] | undefined;
  for (const { kind, span } of lexShell({ text }).tokens) {
    const word = text.slice(span.start, span.end);
    if (kind === "operator" || !namesOldName(word)) {
      continue;
    }
    if (kind === "heredoc-bodies") {
      printedBodies ??= printedHeredocSpans(text);
      const body = { text: word, start: span.start, printed: printedBodies };
      heredocOutcomes(body, lineIn, found.outcomes);
      continue;
    }
    // A word may span lines (`bash -c '…'`, an open `A=(`): the mention is where the name is,
    // and a step at any line of the word is about it (a reader places it at the word's start).
    const line = lineIn(span.start + (OLD_NAME_RE.exec(word)?.index ?? 0));
    const outcome = printed.has(span.start) ? safe("printed-text") : UNACCOUNTED;
    putOutcome(found.outcomes, line, outcome);
    found.wordLines.set(line, [lineIn(span.start), lineIn(span.end)]);
  }
}

/**
 * The 1-based file line of an offset of a shell text. A kind's shell text keeps the line breaks
 * of its file but may drop a prefix of its first line (a Dockerfile's `RUN `), so its lines are
 * counted from its own text.
 */
function textLines({ offset, text }: CommandText, lineAt: LineAt): LineAt {
  const first = lineAt(offset);
  const lineInText = lineLocator(text);
  return (at) => first + lineInText(at) - 1;
}

/** The here-document bodies of a line, where they start, and the spans a `cat` only prints. */
interface HeredocBodies {
  readonly text: string;
  readonly start: number;
  readonly printed: readonly Span[];
}

/**
 * The outcomes of the lines of the here-document bodies of a line: a line a `cat` only prints
 * is printed text (printed-heredocs.ts); any other line counts at a command-like place.
 */
function heredocOutcomes(bodies: HeredocBodies, lineAt: LineAt, outcomes: LineOutcomes): void {
  let at = bodies.start;
  for (const line of bodies.text.split(NEWLINE)) {
    if (namesOldName(line)) {
      const isCommand = hasCommandPlace(withoutUrls(line));
      const outcome = isCommand ? UNACCOUNTED : safe("prose");
      const isPrinted = isInSpans(bodies.printed, at);
      putOutcome(outcomes, lineAt(at), isPrinted ? safe("printed-text") : outcome);
    }
    at += line.length + NEWLINE.length;
  }
}

/**
 * The outcomes of the lines a kind reads as shell text: those of its words (above), and a
 * comment for a line of a shell text that names the old generator in no token.
 */
export function shellOutcomes(view: ShellView, lineAt: LineAt): ShellMentions {
  const found = noShellMentions();
  for (const text of view.texts) {
    shellTextOutcomes(text, lineAt, found);
  }
  const lines = view.text.split(NEWLINE);
  for (const shellText of view.texts) {
    const last = textLines(shellText, lineAt)(shellText.text.length);
    for (let line = lineAt(shellText.offset); line <= last; line += 1) {
      if (namesOldName(lines[line - 1] ?? "")) {
        putOutcome(found.outcomes, line, safe("comment"));
      }
    }
  }
  return found;
}
