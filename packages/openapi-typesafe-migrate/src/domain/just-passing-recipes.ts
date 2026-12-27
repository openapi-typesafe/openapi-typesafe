import { recipeHeaders } from "./just-recipe-parameters.js";
import { GENERATOR_COMMAND } from "./package-names.js";

/**
 * Which recipes of a justfile pass their arguments on (round 28): a recipe line that runs the old
 * generator, or runs just again, and pastes a parameter (`{{ flags }}`, `$flags`) or the
 * positional arguments (`"$@"`, `$1`). Only such a recipe gives a caller's words
 * (`just types -it`) to the generator; a call of another recipe gives it none, so it needs no
 * step (crucible's `just lint "$target"`, whose generator line pastes nothing).
 */

/** The recipes of a justfile: every name, and those that pass their arguments on (above). */
export interface JustRecipes {
  readonly names: ReadonlySet<string>;
  readonly passing: ReadonlySet<string>;
}

const NAME_RE = /^@?([A-Za-z_][A-Za-z0-9_-]*)/;
const PARAMETER_NAME_RE = /^[+*$]*([A-Za-z_][A-Za-z0-9_-]*)/;
/** The positional arguments as a shell reads them: `$@`, `$*`, `$1`, `${1}`, `${@}`. */
const POSITIONAL_RE = /\$(?:[@*1-9]|\{[@*1-9])/;
const HOLE_OPEN = "{{";
const HOLE_CLOSE = "}}";
const NON_NAME_RE = /[^A-Za-z0-9_-]+/;
const BLANKS_RE = /\s+/;
/** A shell assignment at the start of a word (`args="$@"`, `local a=$1`). */
const ASSIGNMENT_RE = /(?:^|\s)[A-Za-z_][A-Za-z0-9_]*=/;
const LINE_BREAK = "\n";
const CONTINUATION = "\\";
const JUST_PROGRAM = "just";
const VARIABLE_SIGN = "$";

/** The name and the parameter names of a recipe header (`types *flags:` gives `flags`). */
function headerNames(header: string): { name: string; parameters: string[] } {
  const [first = "", ...words] = header.trim().split(BLANKS_RE);
  const parameters = words.flatMap((word) => PARAMETER_NAME_RE.exec(word)?.[1] ?? []);
  return { name: NAME_RE.exec(first)?.[1] ?? "", parameters };
}

/** The logical lines of a recipe body: a line that a `\` continues is joined to the next. */
function logicalLines(body: string): string[] {
  const joined: string[] = [];
  let pending = "";
  for (const line of body.split(LINE_BREAK)) {
    pending += line;
    if (!line.trimEnd().endsWith(CONTINUATION)) {
      joined.push(pending);
      pending = "";
    }
  }
  return pending === "" ? joined : [...joined, pending];
}

/** Whether a line runs a program that takes pasted words to the generator. */
const runsGeneratorOrJust = (line: string): boolean =>
  line.includes(GENERATOR_COMMAND) || line.split(BLANKS_RE).includes(JUST_PROGRAM);

/** The names that the `{{ }}` holes of a line read, found with indexOf in linear time. */
function holeNames(line: string): Set<string> {
  const names = new Set<string>();
  for (let open = line.indexOf(HOLE_OPEN); open >= 0; ) {
    const close = line.indexOf(HOLE_CLOSE, open + HOLE_OPEN.length);
    if (close < 0) {
      break;
    }
    for (const name of line.slice(open + HOLE_OPEN.length, close).split(NON_NAME_RE)) {
      names.add(name);
    }
    open = line.indexOf(HOLE_OPEN, close + HOLE_CLOSE.length);
  }
  return names;
}

/**
 * Whether a line pastes one of the parameters or the positional arguments. A `$name` counts
 * wherever it is written: a longer name that starts the same only adds a step (fail closed).
 */
function pastesArguments(line: string, parameters: readonly string[]): boolean {
  const holes = holeNames(line);
  return (
    POSITIONAL_RE.test(line) ||
    parameters.some(
      (name) =>
        holes.has(name) ||
        line.includes(`${VARIABLE_SIGN}${name}`) ||
        line.includes(`${VARIABLE_SIGN}{${name}}`),
    )
  );
}

/**
 * Whether a recipe body passes its arguments on: a line that runs the generator or just pastes
 * them, or a line copies them into a variable (`args="$@"`) in a body that runs the generator,
 * which may paste that variable on another line.
 */
function bodyPasses(body: string, parameters: readonly string[]): boolean {
  const lines = logicalLines(body);
  const isCopied = (line: string) => ASSIGNMENT_RE.test(line) && body.includes(GENERATOR_COMMAND);
  return lines.some(
    (line) => (runsGeneratorOrJust(line) || isCopied(line)) && pastesArguments(line, parameters),
  );
}

/** The recipes of a justfile (above). */
export function justRecipes(text: string): JustRecipes {
  const headers = recipeHeaders(text);
  const names = new Set<string>();
  const passing = new Set<string>();
  headers.forEach((header, index) => {
    const { name, parameters } = headerNames(text.slice(header.start, header.end));
    const bodyEnd = headers[index + 1]?.start ?? text.length;
    const lineEnd = text.indexOf(LINE_BREAK, header.end);
    const body = lineEnd < 0 ? "" : text.slice(lineEnd + 1, bodyEnd);
    // The dependencies after the colon (`gen *a: (types a)`) take a parameter as a bare word.
    const dependencies = text.slice(header.end + 1, lineEnd < 0 ? text.length : lineEnd);
    names.add(name);
    const isPassing =
      parameters.some((parameter) => dependencies.split(NON_NAME_RE).includes(parameter)) ||
      bodyPasses(body, parameters);
    if (isPassing) {
      passing.add(name);
    }
  });
  return { names, passing };
}
