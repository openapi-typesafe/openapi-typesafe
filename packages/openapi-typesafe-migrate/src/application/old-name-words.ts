/**
 * The old generator's name as the accounting of "Fail closed" (ADR-048) finds it in a final text:
 * a whole word outside URLs. Shared by the readers of shell texts, lines and data values.
 */

/**
 * The old generator's name as a whole word: at the start of a line or after a blank, a quote, a
 * path separator (POSIX or Windows: `.bin\openapi-typescript.cmd`), a list or brace separator, an
 * expansion's closing brace, an operator or the `>` of a pnpm selector (`app>openapi-typescript`),
 * and not part of another name (`openapi-typescript-x`). An escape before it (`\t` in a JSON
 * string) may be a blank where the text is read, so it starts a word too.
 */
export const OLD_NAME_RE =
  /(?:^|(?<=[\s"'`=,;:|&({}/@>\\])|(?<=\\[tnrv]))openapi-typescript(?![\w-])/;
/** A URL's mark: a blank-separated piece with it is a link to the package's page, no command. */
const URL_MARK = "://";
const BLANKS_RE = /(\s+)/;
/** What parts the words of a line: quotes, the operators of a shell and the marks of a list. */
const WORD_EDGES_RE = /[\s;&|(){}[\],'"`]+/;

/** A text without its URLs: each blank-separated piece with a URL mark is dropped. */
export const withoutUrls = (text: string): string =>
  text
    .split(BLANKS_RE)
    .map((piece) => (piece.includes(URL_MARK) ? "" : piece))
    .join("");

/** The first word of a line that names the old generator, as written: `openapi-typescript/x`. */
export const oldNameWord = (line: string): string | undefined =>
  withoutUrls(line)
    .split(WORD_EDGES_RE)
    .find((word) => OLD_NAME_RE.test(word));

/** Whether a piece of text names the old generator outside its URLs. */
export const namesOldName = (text: string): boolean => OLD_NAME_RE.test(withoutUrls(text));
