import type { Redirect } from "../shell-parser/shell-ast.js";
import { type Destination, fileKey, NONE, RUN } from "./data-destinations.js";
import { processParts } from "./second-shells.js";

/**
 * Where a command's output and its error go (ADR-048, the second-shell fallback): a small table
 * of the two descriptors that data reaches, which the redirections of a command change in bash
 * order, from the outer ones inward (`{ echo "$x" >&2; } 2>&1 | sh` runs `$x`). The analysis
 * concludes "safe" only when it is certain: a descriptor of its own (`>&3`) or a branch that
 * may send the output to two places counts as one that may run.
 */
export interface Descriptors {
  readonly out: Destination;
  readonly err: Destination;
}

/** The operators that send a descriptor somewhere: `<>` opens a file to read and to write. */
const READ_WRITE = "<>";
const OUTPUT_OPERATORS: ReadonlySet<string> = new Set([">", ">>", ">|", READ_WRITE]);
const INPUT = "0";
const NAMED = "{}";
const NAME_CLOSE = "}";
/** A descriptor by number in `/dev/fd/N`: one other than the output or the error may run. */
const DESCRIPTOR_FILE_RE = /^\/(?:dev|proc\/self)\/fd\/\d+$/;
const BOTH_OPERATORS: ReadonlySet<string> = new Set(["&>", "&>>"]);
const DUPLICATE = ">&";
const OUT = "1";
const ERR = "2";
const CLOSED = "-";
/** The files where output reaches no program. */
const DROPPED_FILES: ReadonlySet<string> = new Set(["/dev/null", "/dev/tty"]);
const OUT_FILES: ReadonlySet<string> = new Set(["/dev/stdout", "/dev/fd/1", "/proc/self/fd/1"]);
const ERR_FILES: ReadonlySet<string> = new Set(["/dev/stderr", "/dev/fd/2", "/proc/self/fd/2"]);
/** The input, which a write may reach when `<>` opened it on a file or a pipe. */
const STDIN = "/dev/stdin";
const QUOTES_RE = /["']/g;
const BLANK_RE = /[ \t]/;
const DIGIT_RE = /\d/;

/**
 * The descriptor a redirection is for: the digits before its operator (`2>`), else the output.
 * The parser keeps the operator without them, so they are read from the text before it.
 */
function descriptorOf(source: string, redirect: Redirect): string {
  let at = redirect.target.span.start;
  while (at > 0 && BLANK_RE.test(source[at - 1] ?? "")) {
    at -= 1;
  }
  const end = at - redirect.operator.length;
  if (source[end - 1] === NAME_CLOSE) {
    // `{fd}>F` opens a new descriptor and names it: neither the output nor the error.
    return NAMED;
  }
  let start = end;
  while (start > 0 && DIGIT_RE.test(source[start - 1] ?? "")) {
    start -= 1;
  }
  const fallback = redirect.operator === READ_WRITE ? INPUT : OUT;
  return start === end ? fallback : source.slice(start, end);
}

/** Where one redirection sends what it gets, given where the two descriptors go before it. */
function targetOf(source: string, redirect: Redirect, table: Descriptors): Destination {
  const text = source.slice(redirect.target.span.start, redirect.target.span.end);
  const name = text.replace(QUOTES_RE, "");
  if (redirect.operator === DUPLICATE) {
    // A descriptor of its own (`>&3`, `>&"${COPROC[1]}"`) may lead to a shell.
    return name === OUT ? table.out : name === ERR ? table.err : name === CLOSED ? NONE : RUN;
  }
  if (processParts(redirect.target.parts).length > 0) {
    return RUN;
  }
  if (OUT_FILES.has(name)) {
    return table.out;
  }
  if (ERR_FILES.has(name)) {
    return table.err;
  }
  if (DESCRIPTOR_FILE_RE.test(name) || name === STDIN) {
    return RUN;
  }
  return DROPPED_FILES.has(name) ? NONE : { kind: "key", key: fileKey(text) };
}

/** The table after one redirection; one of another descriptor or of the input changes nothing. */
function redirectedOnce(source: string, redirect: Redirect, table: Descriptors): Descriptors {
  const { operator } = redirect;
  if (BOTH_OPERATORS.has(operator)) {
    const target = targetOf(source, redirect, table);
    return { out: target, err: target };
  }
  if (!OUTPUT_OPERATORS.has(operator) && operator !== DUPLICATE) {
    return table;
  }
  const descriptor = descriptorOf(source, redirect);
  if (descriptor === OUT) {
    return { ...table, out: targetOf(source, redirect, table) };
  }
  return descriptor === ERR ? { ...table, err: targetOf(source, redirect, table) } : table;
}

/** Where the two descriptors go after the redirections of a command, applied in order. */
export function redirected(
  source: string,
  redirects: readonly Redirect[],
  start: Descriptors,
): Descriptors {
  let table = start;
  for (const redirect of redirects) {
    table = redirectedOnce(source, redirect, table);
  }
  return table;
}

/** The places that output and nothing else reaches, from the quietest. */
const QUIET_ORDER: readonly string[] = ["none", "output", "key"];

/**
 * Where output goes that may go to either place: the less quiet one, when the other is quieter
 * (nowhere, then the terminal, then a file); else, for two files, two programs or a program and
 * a file, a place that may run it.
 */
export function eitherOf(left: Destination, right: Destination): Destination {
  if (left.kind === "key" && right.kind === "key") {
    return left.key === right.key ? left : RUN;
  }
  if (left.kind === right.kind) {
    return left;
  }
  const leftRank = QUIET_ORDER.indexOf(left.kind);
  const rightRank = QUIET_ORDER.indexOf(right.kind);
  if (leftRank === -1 || rightRank === -1) {
    return RUN;
  }
  return leftRank > rightRank ? left : right;
}

/** The table of either of two paths, descriptor by descriptor. */
export const eitherTable = (left: Descriptors, right: Descriptors): Descriptors => ({
  out: eitherOf(left.out, right.out),
  err: eitherOf(left.err, right.err),
});
