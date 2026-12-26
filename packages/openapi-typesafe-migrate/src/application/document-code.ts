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

/** Whether a file is a Markdown document. */
export const isMarkdownFile = (path: string): boolean => MARKDOWN_RE.test(path);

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
