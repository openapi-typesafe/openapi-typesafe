import { type ForwardSearch, NOT_FOUND, nextPartSearch } from "./forward-search.js";
import { paddedReference } from "./padded-references.js";

/**
 * A `$$` before a name or a `{…}`: Compose gives it to the shell as one `$`. A regular expression
 * (`\$\$(name|\{[^}]*\})`) looks for the `}` again at every `$${` that has none after it, which
 * grows with the square of such a text; this scan looks for it once.
 */
const DOUBLE_DOLLAR = "$$";
const BRACE_OPEN = "{";
const BRACE_CLOSE = "}";
const NAME_START_RE = /[A-Za-z_]/;
const NAME_CHARACTER_RE = /[A-Za-z0-9_]/;

/** The end of the escape whose `$$` is at `start`, or undefined when `$$` escapes nothing. */
function escapeEnd(text: string, start: number, closes: ForwardSearch): number | undefined {
  const at = start + DOUBLE_DOLLAR.length;
  if (NAME_START_RE.test(text.charAt(at))) {
    let end = at + 1;
    while (NAME_CHARACTER_RE.test(text.charAt(end))) {
      end++;
    }
    return end;
  }
  const close = text.charAt(at) === BRACE_OPEN ? closes(at + 1) : NOT_FOUND;
  return close === NOT_FOUND ? undefined : close + 1;
}

/** `$$GEN` read as `$GEN`, padded so that every offset stays (padded-references.ts). */
export function withoutDollarEscapes(text: string): string {
  const closes = nextPartSearch(text, BRACE_CLOSE);
  const parts: string[] = [];
  let copied = 0;
  let from = 0;
  for (let start = text.indexOf(DOUBLE_DOLLAR); start !== NOT_FOUND; ) {
    const end = escapeEnd(text, start, closes);
    if (end !== undefined) {
      const escaped = text.slice(start + 1, end);
      parts.push(text.slice(copied, start), paddedReference(text, start, end, escaped));
      copied = end;
    }
    from = end ?? start + 1;
    start = text.indexOf(DOUBLE_DOLLAR, from);
  }
  parts.push(text.slice(copied));
  return parts.join("");
}
