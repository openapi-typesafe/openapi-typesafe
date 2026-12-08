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

/** The steps for one entry: an old name at each word, else one for its old flags. */
function entryFindings(entry: DotenvEntry, text: string, locate: Locate): Finding[] {
  const written = text.slice(entry.lineStart, entry.valueEnd);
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
  return dotenvEntries(text).flatMap((entry) => entryFindings(entry, text, locate));
}

/** The entry whose line or value holds an offset, by binary search over the sorted entries. */
function entryAt(entries: readonly DotenvEntry[], offset: number): DotenvEntry | undefined {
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
  return entry !== undefined && offset < Math.max(entry.valueEnd, entry.lineStart + 1)
    ? entry
    : undefined;
}

/**
 * The findings of the shell's reading of a dotenv file that a shell sources: an edit in an
 * entry that dotenv reads otherwise (`GEN=openapi-typescript a.yaml`, `-it#x`, a `\r` before
 * the newline) is dropped, and that entry gets the data steps instead.
 */
export function dotenvFindings(found: readonly Finding[], text: string, locate: Locate): Finding[] {
  const entries = dotenvEntries(text);
  const differing = new Set<DotenvEntry>();
  const kept = found.filter((finding) => {
    const entry = finding.edit === undefined ? undefined : entryAt(entries, finding.edit.start);
    if (entry === undefined || entry.isShellAlike) {
      return true;
    }
    differing.add(entry);
    return false;
  });
  return [...kept, ...[...differing].flatMap((entry) => entryFindings(entry, text, locate))];
}
