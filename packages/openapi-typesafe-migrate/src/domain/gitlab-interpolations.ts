import { forwardSearch, NOT_FOUND, nextPartSearch } from "./forward-search.js";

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

/** Each `$[[ … ]]` of `text` that ends on its own line, as `${{ … }}`. */
export function asGitlabExpressions(text: string): string {
  const closes = nextPartSearch(text, CLOSE);
  const lineEnds = forwardSearch((from) => {
    LINE_END_RE.lastIndex = from;
    return LINE_END_RE.exec(text)?.index ?? NOT_FOUND;
  });
  const parts: string[] = [];
  let copied = 0;
  for (let start = text.indexOf(OPEN); start !== NOT_FOUND; ) {
    const inside = start + OPEN.length;
    const close = closes(inside);
    const lineEnd = lineEnds(inside);
    const isClosed = close !== NOT_FOUND && (lineEnd === NOT_FOUND || lineEnd > close);
    if (isClosed) {
      parts.push(text.slice(copied, start), EXPRESSION_START, text.slice(inside, close));
      parts.push(EXPRESSION_END);
      copied = close + CLOSE.length;
    }
    // No `$[[` starts inside an unclosed one's own `$[[`, so the search goes on past it.
    start = text.indexOf(OPEN, isClosed ? copied : inside);
  }
  parts.push(text.slice(copied));
  return parts.join("");
}
