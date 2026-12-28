import { GENERATOR_COMMAND } from "../domain/package-names.js";

/**
 * The code of a Markdown document (ADR-048, "Fail closed", accounting): the only text of a
 * document that may show a command someone runs. Prose names packages; a fenced block, a code
 * span or a shell prompt (`$ npx …`) shows what to type.
 */

const MARKDOWN_RE = /\.(?:md|mdx|markdown)$/i;
const FENCE_RE = /^\s*(?:```|~~~)/;
const CODE_SPAN_RE = /`([^`]+)`/g;
/**
 * A shell prompt that starts a line of prose: `$ npx openapi-typescript …`. The command is the
 * rest of the line from the prompt on (the blanks after `$` do not change what it names), so the
 * match stays linear (linear-regexes.test.ts).
 */
const PROMPT_RE = /^[ \t]*\$[ \t]/;

/**
 * A piece of code that only names the package, perhaps with a version (`openapi-typescript`,
 * `openapi-typescript 7.13.0`, `openapi-typescript@7`, `openapi-typescript v7`): no runner
 * before it and no argument after it, so it is prose in code font, as a table cell writes it.
 */
const NAME_ONLY_RE = new RegExp(`^\\s*${GENERATOR_COMMAND}(?:(?:@|\\s+)v?\\d[\\w.-]*)?\\s*$`);

/** Whether a piece of a document's code only names the package (above). */
export const isPackageName = (piece: string): boolean => NAME_ONLY_RE.test(piece);

/** Whether a file is a Markdown document. */
export const isMarkdownFile = (path: string): boolean => MARKDOWN_RE.test(path);

/** Prose documents whose code is marked with backticks: Markdown, reStructuredText, AsciiDoc. */
const DOCUMENT_RE = /\.(?:md|mdx|markdown|rst|adoc|asciidoc)$/i;

/** Whether a file is a prose document, whose code alone may show a command (above). */
export const isDocumentFile = (path: string): boolean => DOCUMENT_RE.test(path);

/** The code of one line outside a fenced block: its code spans, or the command of a prompt. */
function proseCode(line: string): string[] {
  const prompt = PROMPT_RE.exec(line);
  if (prompt !== null) {
    return [line.slice(prompt[0].length)];
  }
  return [...line.matchAll(CODE_SPAN_RE)].map((match) => match[1] ?? "");
}

/**
 * The pieces of code of each line of a document: a line of a fenced block whole, else its code
 * spans or its prompt's command; a fence line holds none.
 */
export function documentCode(lines: readonly string[]): string[][] {
  let isInFence = false;
  return lines.map((line) => {
    if (FENCE_RE.test(line)) {
      isInFence = !isInFence;
      return [];
    }
    return isInFence ? [line] : proseCode(line);
  });
}
