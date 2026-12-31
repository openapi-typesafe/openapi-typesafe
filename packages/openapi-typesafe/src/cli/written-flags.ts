import { camelCase } from "scule";
import { cliError } from "./cli-errors.js";
import {
  BOOLEAN_FLAG_NAMES,
  KNOWN_FLAG_NAMES,
  LONG_PREFIX,
  NEGATION_PREFIX,
  SHORT_PREFIX,
  VALUE_FLAG_NAMES,
  VALUE_SEPARATOR,
} from "./cli-flag-names.js";

/**
 * Checks of the flags as the user wrote them, before yargs-parser reads them: yargs-parser accepts
 * any spelling and value, so what it cannot tell apart is checked here.
 */

/** Flags of older versions that were removed or renamed, with the message for each. */
const REMOVED_FLAGS: readonly (readonly [string, string])[] = [
  ["-ap", `The -ap alias has been deprecated. Use "--additional-properties" instead.`],
  ["--immutable-types", `The --immutable-types flag has been renamed to "--immutable".`],
  [
    "--support-array-length",
    `The --support-array-length flag has been renamed to "--array-length".`,
  ],
  ["-it", `The -it alias has been deprecated. Use "--immutable" instead.`],
  ["--redoc", `The --redoc config flag has been renamed to "--redocly" (or -c as shorthand).`],
];

const OPTIONS_END = "--";
const BOOLEAN_VALUES: ReadonlySet<string> = new Set(["true", "false"]);

/** A negative number is an argument, not a flag, as yargs-parser reads it. */
const NEGATIVE_NUMBER = /^-(\d+(\.\d+)?|\.\d+)$/;

/** The command line in two parts: after `--` every argument is an input, also `--enum`. */
export interface CommandLine {
  /** The arguments before `--`. */
  readonly options: readonly string[];
  /** `--` and the arguments after it; empty without `--`. */
  readonly rest: readonly string[];
}

export function commandLineOf(argv: readonly string[]): CommandLine {
  const end = argv.indexOf(OPTIONS_END);
  return end === -1
    ? { options: argv, rest: [] }
    : { options: argv.slice(0, end), rest: argv.slice(end) };
}

/** Whether an argument before `--` is a flag, not a value or an input; `-` alone is none. */
export function isFlag(arg: string): boolean {
  return arg.startsWith(SHORT_PREFIX) && arg !== SHORT_PREFIX && !NEGATIVE_NUMBER.test(arg);
}

/** A flag as written: its name (`--redoc`, `-o`) and the text after `=`, if any. */
export interface WrittenFlag {
  readonly name: string;
  readonly value: string | undefined;
}

function writtenFlagOf(arg: string): WrittenFlag {
  const at = arg.indexOf(VALUE_SEPARATOR);
  return at === -1
    ? { name: arg, value: undefined }
    : { name: arg.slice(0, at), value: arg.slice(at + VALUE_SEPARATOR.length) };
}

/** The flags of the arguments before `--`. */
export function writtenFlags(options: readonly string[]): WrittenFlag[] {
  return options.filter(isFlag).map(writtenFlagOf);
}

/** A flag without its `--no-`, so `--no-output` is `--output`; any other flag stays as written. */
function withoutNegation(name: string): string {
  return name.startsWith(NEGATION_PREFIX)
    ? `${LONG_PREFIX}${name.slice(NEGATION_PREFIX.length)}`
    : name;
}

/**
 * The spellings yargs-parser reads as a removed flag: a short flag as written, a long flag in
 * kebab-case and camelCase (`--immutable-types`, `--immutableTypes`), as for the known flags.
 */
function removedFlagSpellings(flag: string): string[] {
  return flag.startsWith(LONG_PREFIX)
    ? [flag, `${LONG_PREFIX}${camelCase(flag.slice(LONG_PREFIX.length))}`]
    : [flag];
}

/**
 * An old flag fails by its name, with or without `--no-` and also with a value
 * (`--redoc=redocly.yaml`). Another spelling (`--Immutable-Types`) is unknown, as for any flag.
 */
export function rejectRemovedFlags(flags: readonly WrittenFlag[]): void {
  const names = new Set(flags.map(({ name }) => withoutNegation(name)));
  for (const [flag, message] of REMOVED_FLAGS) {
    if (removedFlagSpellings(flag).some((spelling) => names.has(spelling))) {
      throw cliError("CLI_FLAG_REMOVED", message);
    }
  }
}

/**
 * A boolean flag takes `=true` or `=false`, and its `--no-` form takes no value. yargs-parser read
 * any other value as false (`--enum=1`, `--alphabetize=yes`), which turned the option off.
 */
export function rejectInvalidBooleans(flags: readonly WrittenFlag[]): void {
  for (const { name, value } of flags) {
    const negated = name.startsWith(NEGATION_PREFIX)
      ? `${LONG_PREFIX}${name.slice(NEGATION_PREFIX.length)}`
      : undefined;
    const isNegatedWithValue = negated !== undefined && BOOLEAN_FLAG_NAMES.has(negated);
    const isInvalid = BOOLEAN_FLAG_NAMES.has(name) && !BOOLEAN_VALUES.has(value ?? "true");
    if (value !== undefined && (isNegatedWithValue || isInvalid)) {
      throw cliError(
        "CLI_FLAG_INVALID",
        `${name}=${value}: a boolean flag takes no value, or =true or =false.`,
      );
    }
  }
}

/**
 * A flag that takes a value has no `--no-` form: yargs-parser gave it the value false, which the
 * CLI read as the text "false" (`--no-output` wrote a file named `false`). Only the spellings
 * yargs-parser reads as the flag count; `--no-Output` is unknown and changes nothing.
 */
export function rejectNegatedValueFlags(flags: readonly WrittenFlag[]): void {
  for (const { name } of flags) {
    if (name.startsWith(NEGATION_PREFIX) && VALUE_FLAG_NAMES.has(withoutNegation(name))) {
      throw cliError(
        "CLI_FLAG_INVALID",
        `${name}: a flag that takes a value has no --no- form. Leave the flag out instead.`,
      );
    }
  }
}

/**
 * Whether the CLI does not read the flag: only a spelling yargs-parser reads as a flag is known, so
 * the kebab-case or camelCase name or the short alias, with or without `--no-`. Any other spelling
 * is unknown (`--Enum`, `--root_types`, `--enum-Values`), as the help text names no such flag.
 */
function isUnknownFlag({ name }: WrittenFlag): boolean {
  return !KNOWN_FLAG_NAMES.has(withoutNegation(name));
}

/** The names of the unknown flags, each once, as written (`--Enum`, `-x`), for the notice. */
export function unknownFlagNames(flags: readonly WrittenFlag[]): string[] {
  return [...new Set(flags.filter(isUnknownFlag).map(({ name }) => name))];
}

/** An argument that stands right after a flag, as the value of that flag would. */
export interface WordAfterFlag {
  readonly flag: string;
  readonly word: string;
}

/** The words right after an unknown flag, for the error that names them as extra inputs. */
export function wordsAfterUnknownFlags(options: readonly string[]): WordAfterFlag[] {
  return options.flatMap((word, index) => {
    const before = options[index - 1];
    if (before === undefined || !isFlag(before) || isFlag(word)) {
      return [];
    }
    const flag = writtenFlagOf(before);
    return flag.value === undefined && isUnknownFlag(flag) ? [{ flag: flag.name, word }] : [];
  });
}

/**
 * The arguments without the unknown flags, which the CLI ignores. yargs-parser gives an undeclared
 * flag the next argument (`--Enum api.yaml` read stdin), and it turns a declared `--enum-Values`
 * into `--enumValues` too, which set the option. Removed, an unknown flag takes no value and
 * changes nothing; `--flag=value` goes with its value.
 */
export function withoutUnknownFlags(options: readonly string[]): string[] {
  return options.filter((arg) => !isFlag(arg) || !isUnknownFlag(writtenFlagOf(arg)));
}
