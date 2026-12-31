import { projectPathFrom } from "./relative-references.js";

/**
 * The Makefiles a `make` call reads (ADR-048, nineteenth review): the default Makefile of the
 * folder it runs in (GNUmakefile, makefile, Makefile, the first that exists), after each `-C dir`
 * in turn, or the files `-f` names there. A call whose folder the tool does not know (after a
 * `cd "$D"`, in a container), or whose `-C` or `-f` expands, may read any Makefile.
 */

/** The names make reads in a folder when no `-f` names a file, in make's order. */
const DEFAULT_MAKEFILES = ["GNUmakefile", "makefile", "Makefile"] as const;
/** The options of make that name the folder it runs in, and the Makefile it reads. */
export const MAKE_FOLDER_OPTIONS: readonly string[] = ["-C", "--directory"];
export const MAKE_FILE_OPTIONS: readonly string[] = ["-f", "--file", "--makefile"];
const FOLDER_OPTIONS: ReadonlySet<string> = new Set(MAKE_FOLDER_OPTIONS);
const FILE_OPTIONS: ReadonlySet<string> = new Set(MAKE_FILE_OPTIONS);
const SHORT_FOLDER = "-C";
const SHORT_FILE = "-f";
const LONG_VALUE_RE = /^(--directory|--file|--makefile)=(.*)$/;
const EXPANSION_RE = /[$`]/;
const PATH_SEPARATOR = "/";

/** The `-C` folders and `-f` files of a make call's words, in order. */
interface MakeLocations {
  readonly folders: string[];
  readonly files: string[];
}

/** One option of the words at `at` with its value, and the words it takes. */
function optionAt(words: readonly string[], at: number) {
  const word = words[at] as string;
  const long = LONG_VALUE_RE.exec(word);
  if (long !== null) {
    return { option: long[1] as string, value: long[2] as string, size: 1 };
  }
  if (FOLDER_OPTIONS.has(word) || FILE_OPTIONS.has(word)) {
    return { option: word, value: words[at + 1], size: 2 };
  }
  const short = [SHORT_FOLDER, SHORT_FILE].find((one) => word.startsWith(one));
  return short === undefined || word === short
    ? undefined
    : { option: short, value: word.slice(short.length), size: 1 };
}

/** The folders and files a make call's words name; undefined where one expands or is missing. */
function makeLocations(words: readonly string[]): MakeLocations | undefined {
  const found: MakeLocations = { folders: [], files: [] };
  for (let at = 0; at < words.length; ) {
    const option = optionAt(words, at);
    if (option === undefined) {
      at += 1;
      continue;
    }
    if (option.value === undefined || EXPANSION_RE.test(option.value)) {
      return undefined;
    }
    const isFolder = FOLDER_OPTIONS.has(option.option);
    (isFolder ? found.folders : found.files).push(option.value);
    at += option.size;
  }
  return found;
}

/** The project path of a file in a folder. */
const inFolder = (folder: string, name: string): string =>
  folder === "" ? name : `${folder}${PATH_SEPARATOR}${name}`;

/** The Makefiles one call reads from one starting folder. */
function readFrom(start: string, locations: MakeLocations, makefiles: ReadonlySet<string>) {
  let folder: string | undefined = start;
  for (const next of locations.folders) {
    folder = folder === undefined ? undefined : projectPathFrom(folder, next);
  }
  if (folder === undefined) {
    return [];
  }
  const at = folder;
  if (locations.files.length > 0) {
    const named = locations.files.map((file) => projectPathFrom(at, file));
    return named.filter((path): path is string => path !== undefined);
  }
  const first = DEFAULT_MAKEFILES.map((name) => inFolder(at, name)).find((path) =>
    makefiles.has(path),
  );
  return first === undefined ? [] : [first];
}

/**
 * The project's Makefiles that a make call reads, from the words after `make` and the folders
 * the call may start in; undefined where it may read any of them (above).
 */
export function makefilesRead(
  words: readonly string[],
  starts: readonly string[] | undefined,
  makefiles: ReadonlySet<string>,
): readonly string[] | undefined {
  const locations = makeLocations(words);
  if (locations === undefined || starts === undefined) {
    return undefined;
  }
  return [...new Set(starts.flatMap((start) => readFrom(start, locations, makefiles)))];
}
