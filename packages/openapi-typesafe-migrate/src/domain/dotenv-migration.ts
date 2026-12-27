import type { Finding } from "./argument-findings.js";
import type { Locate } from "./command-migration.js";
import { type DotenvEntry, dotenvEntries } from "./dotenv-entries.js";
import { FLAG_RENAMES, GENERATOR_COMMAND } from "./package-names.js";

/**
 * A dotenv file (`.env`, `.env.production`) is data: Node's `dotenv`, Docker `--env-file` and
 * Compose `env_file` take each value whole, to the end of its line (dotenv-entries.ts), and the
 * tool does not see what runs it. So an old name in a value gets a step at the word, never an
 * edit, and a value with old flags of the generator gets one step for the variable. Only a file
 * that a shell sources is read as shell too, and there a rewrite stays only in an entry that the
 * shell and dotenv read alike; any other entry gets the data steps instead (`dotenvFindings`).
 */

/** The generator's name in a value, alone or at the end of a path: not part of a longer name. */
const OLD_NAME_RE = new RegExp(`(?<![\\w-])${GENERATOR_COMMAND}(?![\\w-])`, "g");
/** The blanks and quotes that split a value into the words a command line would have. */
const WORD_SPLIT_RE = /[\s"'`]+/;
const NEWLINE = "\n";

/**
 * The steps for one entry: an old name at each word of its text up to `end`, else one for its
 * old flags.
 */
function entryFindings(entry: DotenvEntry, text: string, end: number, locate: Locate): Finding[] {
  const written = text.slice(entry.lineStart, end);
  const names = [...written.matchAll(OLD_NAME_RE)].map((match) => {
    const start = entry.lineStart + match.index;
    const end = start + GENERATOR_COMMAND.length;
    const manualStep = {
      kind: "old-name-in-command",
      location: locate(start),
      word: GENERATOR_COMMAND,
    } as const;
    return { offset: start, manualStep, wordSpan: { start, end } };
  });
  if (names.length > 0) {
    return names;
  }
  const flags = [
    ...new Set(entry.value.split(WORD_SPLIT_RE).filter((word) => FLAG_RENAMES.has(word))),
  ];
  if (flags.length === 0) {
    return [];
  }
  const manualStep = {
    kind: "flags-in-variable",
    location: locate(entry.valueStart),
    variable: entry.name,
    flags,
  } as const;
  return [{ offset: entry.valueStart, manualStep }];
}

/** The steps of a dotenv file that no shell the tool reads sources: data only. */
export function dotenvDataFindings(text: string, locate: Locate): Finding[] {
  return dotenvEntries(text).flatMap((entry) => entryFindings(entry, text, entry.valueEnd, locate));
}

const isOldNameStep = (finding: Finding): boolean =>
  finding.manualStep?.kind === "old-name-in-command";

/** Where the lines of an entry end: at the end of the line its value ends on. */
function linesEnd(entry: DotenvEntry, text: string): number {
  const end = text.indexOf(NEWLINE, entry.valueEnd);
  return end < 0 ? text.length : end;
}

/**
 * The entry whose lines hold an offset, by binary search over the sorted entries: from its line's
 * start to the end of the line its value ends on, so the text after a value that dotenv cuts
 * (`a.yaml#x -it`, which a shell still reads) is the entry's too.
 */
function entryAt(entries: readonly DotenvEntry[], text: string, offset: number) {
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((entries[middle]?.lineStart ?? 0) <= offset) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const entry = entries[low - 1];
  return entry !== undefined && offset < linesEnd(entry, text) ? entry : undefined;
}

/**
 * The findings of the shell's reading of a dotenv file that a shell sources: an edit in an
 * entry that dotenv reads otherwise (`GEN=openapi-typescript a.yaml`, `-it#x`, a `\r` before
 * the newline) is dropped, with every other edit of the entry, and that entry gets the data
 * steps instead, for all its lines. An entry whose edits are all after its value, in text
 * dotenv drops (`A=1#; npx …`), keeps them: dotenv reads it the same. An
 * entry the shell's reading finds nothing in (a line of a here-document, which the shell does
 * not run) gets the data steps too: dotenv still reads it.
 */
export function dotenvFindings(
  found: readonly Finding[],
  text: string,
  locate: Locate,
  isUsedBySourcers: (name: string) => boolean = () => false,
): Finding[] {
  const entries = dotenvEntries(text);
  const differing = new Set<DotenvEntry>();
  const seen = new Set<DotenvEntry | undefined>();
  const placed = found.map((finding) => {
    const entry = entryAt(entries, text, finding.edit?.start ?? finding.offset);
    seen.add(entry);
    // An edit after the value (`A=1#; npx …`) is in text dotenv drops: it reads the same.
    const isRead = finding.edit !== undefined && finding.edit.start < (entry?.valueEnd ?? 0);
    if (entry !== undefined && !entry.isShellAlike && isRead) {
      differing.add(entry);
    }
    return { finding, entry };
  });
  const kept = placed.flatMap(({ finding, entry }) =>
    finding.edit !== undefined && entry !== undefined && differing.has(entry) ? [] : [finding],
  );
  const steps = entries.flatMap((entry) => {
    if (differing.has(entry)) {
      return entryFindings(entry, text, linesEnd(entry, text), locate);
    }
    if (seen.has(entry)) {
      return [];
    }
    // A shell sets the name to the same text, and a script that sources the file uses it: that
    // use of a value with old flags gets its step there, so one at the entry is a second one.
    const data = entryFindings(entry, text, entry.valueEnd, locate);
    const isStepped = entry.isShellAlike && isUsedBySourcers(entry.name);
    return isStepped ? data.filter(isOldNameStep) : data;
  });
  return [...kept, ...steps];
}
