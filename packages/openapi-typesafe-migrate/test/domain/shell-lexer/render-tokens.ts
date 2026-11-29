import type { ShellToken, WordPart } from "../../../src/domain/shell-lexer/word-parts.js";

/**
 * A short text form of tokens for the lexer tests: a word is its parts, each as `kind[text]`
 * with the parts inside double quotes, and the holes inside single quotes and here-document
 * bodies, in braces; an operator is `op[text]`. Line breaks are `⏎`.
 */
const shown = (text: string): string => text.replaceAll("\n", "⏎");

function renderHoles(text: string, holes: readonly WordPart[]): string {
  return holes.length === 0 ? "" : `{${holes.map((hole) => renderPart(text, hole)).join(" ")}}`;
}

function renderPart(text: string, part: WordPart): string {
  const slice = shown(text.slice(part.span.start, part.span.end));
  const open = "isClosed" in part && !part.isClosed ? "!" : "";
  const inner =
    part.kind === "double-quoted"
      ? `{${part.parts.map((p) => renderPart(text, p)).join(" ")}}`
      : part.kind === "single-quoted"
        ? renderHoles(text, part.holes)
        : "";
  return `${part.kind}${open}[${slice}]${inner}`;
}

export function renderTokens(text: string, tokens: readonly ShellToken[]): string[] {
  return tokens.map((token) => {
    if (token.kind === "word") {
      return token.parts.map((part) => renderPart(text, part)).join("+");
    }
    const slice = shown(text.slice(token.span.start, token.span.end));
    if (token.kind === "operator") {
      return `op[${slice}]`;
    }
    return `bodies${token.isClosed ? "" : "!"}[${slice}]${renderHoles(text, token.holes)}`;
  });
}
