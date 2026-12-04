import { literalAt } from "./just-expressions.js";
import { parameterWords, type RecipeHeader } from "./just-recipe-parameters.js";

/**
 * The paths that a file written by a recipe may have, where its path holds a parameter
 * (`write f="gen.sh":` with `cat > {{f}}`). Just fills `{{f}}` with the parameter's default, an
 * argument of a recipe that depends on it (`run: (write "gen.sh")`), or a word of the command
 * line. The tool knows the first two: a parameter with such values gives one path for each;
 * one with a value that is no string literal, or none at all, leaves the path unknown, so the
 * written file may be any file (shared-file-runs.ts) and gets a step when any file runs.
 */

/** The keys that a written file key of a recipe's script may be. */
export type WrittenPaths = (key: string) => readonly string[];

/** `{{ name }}`, the name in group 1. */
const INTERPOLATION_RE = /\{\{[ \t]*([A-Za-z_][A-Za-z0-9_-]*)[ \t]*\}\}/g;
/** The most paths one written path is read as; past it, the path is unknown. */
const MAX_PATHS = 64;
const OPEN_PAREN = "(";
const CLOSE_PAREN = ")";
const LINE_BREAK = "\n";
/** A parameter with a value that the tool cannot read: an expression, a backtick. */
const UNKNOWN = undefined;

type ParameterValues = Map<string, string[] | typeof UNKNOWN>;

/** The text of a word that is one string literal, else undefined. */
function stringLiteral(text: string, start: number, end: number): string | undefined {
  const literal = literalAt(text, start);
  return literal?.kind === "string" && literal.end === end ? literal.content : undefined;
}

/** Adds a value of a parameter, or makes it unknown. */
function addValue(values: ParameterValues, name: string, value: string | undefined): void {
  const known = values.has(name) ? values.get(name) : [];
  values.set(name, value === undefined || known === UNKNOWN ? UNKNOWN : [...known, value]);
}

/** The values that the defaults of a recipe's parameters give. */
function defaultValues(header: RecipeHeader, values: ParameterValues): void {
  for (const { name, literals } of header.defaults) {
    const [only] = literals;
    const isOneString = literals.length === 1 && only?.kind === "string";
    addValue(values, name, isOneString ? only.content : undefined);
  }
}

/** The arguments of the dependencies with arguments of a header: `(write "gen.sh")`. */
function dependencyCalls(text: string, header: RecipeHeader) {
  const lineEnd = text.indexOf(LINE_BREAK, header.end);
  // The search stays on the header's line, so each header costs its own line only.
  const line = text.slice(header.end, lineEnd === -1 ? text.length : lineEnd);
  const calls: RecipeCall[] = [];
  for (let open = line.indexOf(OPEN_PAREN); open !== -1; ) {
    const close = line.indexOf(CLOSE_PAREN, open);
    const end = header.end + (close === -1 ? line.length : close);
    const [name, ...words] = parameterWords(text, header.end + open + 1, end);
    if (name !== undefined) {
      calls.push({ name: text.slice(name.start, name.end), words });
    }
    open = close === -1 ? -1 : line.indexOf(OPEN_PAREN, close);
  }
  return calls;
}

/** A call of a recipe with arguments, from a dependency list. */
interface RecipeCall {
  readonly name: string;
  readonly words: readonly { start: number; end: number }[];
}

/** Adds the values that the arguments of a call give the parameters of the called recipe. */
function addCallValues(
  text: string,
  called: RecipeHeader | undefined,
  call: RecipeCall,
  values: ParameterValues | undefined,
) {
  for (const [index, word] of call.words.entries()) {
    const name = called?.parameters[index];
    if (name !== undefined && values !== undefined) {
      addValue(values, name, stringLiteral(text, word.start, word.end));
    }
  }
}

/** The known values of the parameters of each recipe, by recipe name. */
function recipeValues(text: string, headers: readonly RecipeHeader[]) {
  const byName = new Map(headers.map((header) => [header.name, header]));
  const values = new Map(headers.map((header) => [header.name, new Map() as ParameterValues]));
  for (const header of headers) {
    defaultValues(header, values.get(header.name) as ParameterValues);
    for (const call of dependencyCalls(text, header)) {
      addCallValues(text, byName.get(call.name), call, values.get(call.name));
    }
  }
  return values;
}

/** The paths of a key with each parameter replaced by each value, else the key itself. */
function filledPaths(key: string, values: ParameterValues): readonly string[] {
  const parts = [...key.matchAll(INTERPOLATION_RE)];
  let paths = [""];
  let copied = 0;
  for (const part of parts) {
    const options = values.get(part[1] as string);
    if (options === UNKNOWN) {
      return [key];
    }
    const before = key.slice(copied, part.index);
    paths = paths.flatMap((path) => options.map((option) => `${path}${before}${option}`));
    copied = part.index + part[0].length;
    if (paths.length > MAX_PATHS) {
      return [key];
    }
  }
  // A path that keeps another interpolation (`{{f}}{{g + "x"}}`) is not plain, so it may be any
  // file (shared-file-runs.ts) whatever the parameters fill.
  return paths.map((path) => `${path}${key.slice(copied)}`);
}

/** The index of the last header that starts at or before `offset`, -1 for none: a binary search. */
function lastHeaderBefore(headers: readonly RecipeHeader[], offset: number): number {
  let low = 0;
  let high = headers.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if ((headers[middle] as RecipeHeader).start <= offset) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/**
 * The written paths of the scripts of each recipe, by the offset of a script in the file: the
 * recipe is the one whose header comes last before it.
 */
export function recipeWrittenPaths(
  text: string,
  headers: readonly RecipeHeader[],
): (offset: number) => WrittenPaths {
  const values = recipeValues(text, headers);
  return (offset) => {
    const header = headers[lastHeaderBefore(headers, offset)];
    const known = header === undefined ? undefined : values.get(header.name);
    return (key) => (known === undefined ? [key] : filledPaths(key, known));
  };
}
