/**
 * The block comments of a language whose comment lines carry no mark of their own (ADR-048,
 * "Fail closed", accounting): a Python docstring, the string that stands first in a module or a
 * body (`"""Runs ``openapi-typescript`` …"""`), and a PowerShell `<# … #>` block. No program
 * runs their text, as no program runs a `#` comment line. A triple-quoted string that a call
 * takes or a name holds (`run("""npx …""")`, `cmd = """…"""`) is no docstring, so it stays a
 * text the accounting reads.
 */

/** A block of one language: the files it is read in, and how its blocks open and close. */
interface BlockKind {
  readonly file: RegExp;
  /** The opening of a block at the start of a line; its first group is the close it needs. */
  readonly open: RegExp;
  /** Whether an opening at this line starts a block, not a part of an expression. */
  readonly isBlockAt: (lines: readonly string[], index: number) => boolean;
}

/** A Python line that holds no code: blank, or a `#` comment. */
const NO_CODE_RE = /^\s*(?:#.*)?$/;
const COMMENT_MARK = "#";
const BODY_MARK = ":";

/** Whether a Python line opens a body (`def f():`, `class A:  # x`). */
function isBodyStart(line: string): boolean {
  const comment = line.indexOf(COMMENT_MARK);
  const code = comment < 0 ? line : line.slice(0, comment);
  return code.trimEnd().endsWith(BODY_MARK);
}

/**
 * Whether a Python string at `index` is a docstring: the first statement of the module or of a
 * body. A string after any other line may be a value an expression takes (`run(\n"""…""")`).
 */
function isDocstringAt(lines: readonly string[], index: number): boolean {
  for (let at = index - 1; at >= 0; at -= 1) {
    const line = lines[at] ?? "";
    if (!NO_CODE_RE.test(line)) {
      return isBodyStart(line);
    }
  }
  return true;
}

const BLOCK_KINDS: readonly BlockKind[] = [
  { file: /\.pyi?$/i, open: /^\s*[rRuUbB]?("""|''')/, isBlockAt: isDocstringAt },
  { file: /\.ps[dm]?1$/i, open: /^\s*<(#)/, isBlockAt: () => true },
];

/** The close of a PowerShell block: its `#` and the `>` after it. */
const POWERSHELL_CLOSE = "#>";

/** Where the close of a block can be found in a line after its opening (above). */
const closeOf = (mark: string): string => (mark === "#" ? POWERSHELL_CLOSE : mark);

/** The indexes of the lines of a file's block comments (above), their open and close lines too. */
export function blockCommentLines(path: string, lines: readonly string[]): ReadonlySet<number> {
  const kind = BLOCK_KINDS.find(({ file }) => file.test(path));
  const found = new Set<number>();
  if (kind === undefined) {
    return found;
  }
  let close: string | undefined;
  for (const [index, line] of lines.entries()) {
    if (close !== undefined) {
      found.add(index);
      close = line.includes(close) ? undefined : close;
      continue;
    }
    const opened = kind.open.exec(line);
    if (opened !== null && kind.isBlockAt(lines, index)) {
      found.add(index);
      const needed = closeOf(opened[1] ?? "");
      const rest = line.slice(opened[0].length);
      close = rest.includes(needed) ? undefined : needed;
    }
  }
  return found;
}
