import { GENERATOR_OPTIONS } from "./generator-options.js";

/**
 * Whether the words after a name in the middle of a line make it a command (ADR-048, round 27):
 * `if exist a.yaml openapi-typescript a.yaml -o x.ts`, `cmd /c openapi-typescript …`,
 * `'time openapi-typescript a.yaml -o x.ts'`. Both must hold: the first word can be the spec or
 * an option (a path or URL, a file name, an expansion, or a word that starts with `-`; a version
 * number is none), and an option of the generator follows in the same command. A sentence that
 * names a file after the name (`made by openapi-typescript from openapi.json`) has no option, so
 * it stays prose. Known limit: a mid-line command with no option at all gets no step.
 */

const OPTION_START = "-";
const OPTION_VALUE = "=";
/** The marks of a path or a URL. */
const PATH_MARKS: readonly string[] = ["/", "\\"];
/** The first characters of an expansion: shell, make and batch. */
const EXPANSION_STARTS: ReadonlySet<string> = new Set(["$", "%"]);
/** The extension of a file name (`a.yaml`); a version number is told apart below. */
const FILE_NAME_RE = /\.[A-Za-z]\w*$/;
/** A version number (`7.13.0`, `v7.1`): no spec. */
const VERSION_RE = /^v?\d+(?:\.\d+)+$/;
/** The characters that end a command on its line. */
const COMMAND_ENDS: readonly string[] = [";", "&", "|"];
const QUOTES_RE = /^["']|["']$/g;
const WORD_RE = /\S+/g;

/** Whether a word can be the spec or an option of the generator (above). */
function isSpecOrOption(word: string): boolean {
  if (word.startsWith(OPTION_START) || EXPANSION_STARTS.has(word[0] ?? "")) {
    return true;
  }
  if (VERSION_RE.test(word)) {
    return false;
  }
  return PATH_MARKS.some((mark) => word.includes(mark)) || FILE_NAME_RE.test(word);
}

/** Whether a word is an option of the generator, alone or with its value (`--output=x.ts`). */
function isGeneratorOption(word: string): boolean {
  const at = word.indexOf(OPTION_VALUE);
  return GENERATOR_OPTIONS.has(at === -1 ? word : word.slice(0, at));
}

/** The text of the command that `after` starts: up to the first operator that ends it. */
function commandText(after: string): string {
  const ends = COMMAND_ENDS.map((end) => after.indexOf(end)).filter((at) => at !== -1);
  return ends.length === 0 ? after : after.slice(0, Math.min(...ends));
}

/** Whether the words after a name in the middle of a line make it a command (above). */
export function isMidLineCommand(after: string): boolean {
  const words = (commandText(after).match(WORD_RE) ?? []).map((word) =>
    word.replace(QUOTES_RE, ""),
  );
  const [first] = words;
  return first !== undefined && isSpecOrOption(first) && words.some(isGeneratorOption);
}
