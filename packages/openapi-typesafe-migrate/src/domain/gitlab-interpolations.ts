import { forwardSearch, NOT_FOUND, nextPartSearch } from "./forward-search.js";
import type { Span } from "./source/span.js";

/**
 * GitLab interpolation, `$[[ inputs.gen ]]`, read as the expression `${{ inputs.gen }}`, whose
 * brackets are as long. The interpolation ends at the first `]]` on its line. A regular
 * expression (`\$\[\[(.*?)\]\]`) looks for that `]]` again at every `$[[` that has none on its
 * line, which grows with the square of such a line; this scan looks for it once.
 */
const OPEN = "$[[";
const CLOSE = "]]";
const EXPRESSION_START = "${{";
const EXPRESSION_END = "}}";
/** The line ends that `.` of a regular expression does not cross. */
const LINE_END_RE = /[\n\r\u2028\u2029]/g;

/** The spans of the `$[[ … ]]` of `text` that end on their own line, in order. */
export function gitlabInterpolations(text: string): Span[] {
  const closes = nextPartSearch(text, CLOSE);
  const lineEnds = forwardSearch((from) => {
    LINE_END_RE.lastIndex = from;
    return LINE_END_RE.exec(text)?.index ?? NOT_FOUND;
  });
  const spans: Span[] = [];
  for (let start = text.indexOf(OPEN); start !== NOT_FOUND; ) {
    const inside = start + OPEN.length;
    const close = closes(inside);
    const lineEnd = lineEnds(inside);
    const isClosed = close !== NOT_FOUND && (lineEnd === NOT_FOUND || lineEnd > close);
    if (isClosed) {
      spans.push({ start, end: close + CLOSE.length });
    }
    // No `$[[` starts inside an unclosed one's own `$[[`, so the search goes on past it.
    start = text.indexOf(OPEN, isClosed ? close + CLOSE.length : inside);
  }
  return spans;
}

/** Each `$[[ … ]]` of `text` that ends on its own line, as `${{ … }}`. */
export function asGitlabExpressions(text: string): string {
  const parts: string[] = [];
  let copied = 0;
  for (const { start, end } of gitlabInterpolations(text)) {
    const inside = text.slice(start + OPEN.length, end - CLOSE.length);
    parts.push(text.slice(copied, start), EXPRESSION_START, inside, EXPRESSION_END);
    copied = end;
  }
  parts.push(text.slice(copied));
  return parts.join("");
}
