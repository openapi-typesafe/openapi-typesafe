import { appendAll } from "../list-append.js";
import { projectPathFrom } from "../relative-references.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import {
  type PathChange,
  type ProgramFolders,
  pathValueChange,
  type SearchPathChange,
} from "./search-path.js";
import type { SourcedRead } from "./sourced-scripts.js";

/**
 * What a direnv `.envrc` does to the PATH of the shells started in its folder and below: direnv
 * runs it in its folder and keeps the PATH it leaves (direnv stdlib: `PATH_add bin`,
 * `path_add PATH bin`; `export PATH=$PWD/bin:$PATH`), with what the files it loads give
 * (`source_env .envrc.local` runs another `.envrc`, `dotenv` reads a `.env`, `.env` by
 * default). A script or a recipe run from there finds the generator's name in a folder it adds
 * first, so a wrapper there, or a folder the tool cannot read, gives the bare name a step
 * (search-path.ts). A loaded file the tool cannot read may add any folder.
 */

const PATH_ADD = "PATH_add";
const PATH_ADD_TO = "path_add";
const PATH_NAME = "PATH";
const PATH_ASSIGNMENT = `${PATH_NAME}=`;
const ENTRY_SEPARATOR = ":";
const SEPARATOR = "/";
const DIRENV_FILE = ".envrc";
const DOTENV_FILE = ".env";
/** Commands that run another `.envrc` (a file, or a folder that holds one). */
const SOURCE_ENV: ReadonlySet<string> = new Set(["source_env", "source_env_if_exists"]);
/** Commands that read a `.env` file, `.env` without a name. */
const DOTENV: ReadonlySet<string> = new Set(["dotenv", "dotenv_if_exists"]);
/** A `PATH=value` line of a `.env`, with an optional `export`. */
const DOTENV_PATH_RE = /^[ \t]*(?:export[ \t]+)?PATH[ \t]*=[ \t]*(.*)$/gm;
const QUOTES_RE = /^(["'])(.*)\1$/;

/** A file an `.envrc` loads, as a project path, and how direnv reads it. */
export interface EnvrcLoad {
  readonly path: string;
  readonly kind: "envrc" | "dotenv";
}

/** The project path a loaded name gives from the `.envrc`'s folder, or undefined outside. */
const loadedPath = (folder: string, name: string): string | undefined =>
  name.startsWith(SEPARATOR) ? undefined : projectPathFrom(folder, name);

/** The files a command of an `.envrc` loads: by `source_env` (a file or a folder) or `dotenv`. */
function commandLoads(values: readonly string[], folder: string): EnvrcLoad[] {
  const [program = "", name] = values;
  if (SOURCE_ENV.has(program) && name !== undefined) {
    return [name, `${name}${SEPARATOR}${DIRENV_FILE}`].flatMap((one) => {
      const path = loadedPath(folder, one);
      return path === undefined ? [] : [{ path, kind: "envrc" as const }];
    });
  }
  const path = DOTENV.has(program) ? loadedPath(folder, name ?? DOTENV_FILE) : undefined;
  return path === undefined ? [] : [{ path, kind: "dotenv" }];
}

/** The PATH values an `.envrc` writes, and the files it loads. */
function envrcReads(text: string, folder: string) {
  const values: string[] = [];
  const loads: EnvrcLoad[] = [];
  for (const { words } of findInvocations(text).invocations) {
    const [program, target, ...rest] = words.map((word) => word.value);
    if (program === PATH_ADD) {
      values.push([target, ...rest].join(ENTRY_SEPARATOR));
    } else if (program === PATH_ADD_TO && target === PATH_NAME) {
      values.push(rest.join(ENTRY_SEPARATOR));
    }
    for (const { value } of words.filter((word) => word.value.startsWith(PATH_ASSIGNMENT))) {
      values.push(value.slice(PATH_ASSIGNMENT.length));
    }
    appendAll(
      loads,
      commandLoads(
        words.map((word) => word.value),
        folder,
      ),
    );
  }
  return { values, loads };
}

/** The files an `.envrc` in `folder` loads, which the caller reads first. */
export const envrcLoads = (text: string, folder: string): EnvrcLoad[] =>
  envrcReads(text, folder).loads;

/** The PATH values of a `.env` text. */
const dotenvPathValues = (text: string): string[] =>
  [...text.matchAll(DOTENV_PATH_RE)].map(([, value = ""]) => {
    const trimmed = value.trim();
    return QUOTES_RE.exec(trimmed)?.[2] ?? trimmed;
  });

/** What the `.envrc` reads give, read through `readOf`; each file once, so a cycle ends. */
interface EnvrcReading {
  readonly programs: ProgramFolders;
  readonly readOf: (path: string) => SourcedRead;
  readonly seen: Set<string>;
}

/** The changes of the PATH a loaded file gives. */
function loadChanges(load: EnvrcLoad, reading: EnvrcReading): PathChange[] {
  const read = reading.readOf(load.path);
  if (reading.seen.has(load.path) || read.kind === "missing") {
    return [];
  }
  reading.seen.add(load.path);
  if (read.kind === "unknown") {
    return ["open"];
  }
  const folder = load.path.slice(0, Math.max(load.path.lastIndexOf(SEPARATOR), 0));
  if (load.kind === "envrc") {
    return envrcChanges(read.text, folder, reading);
  }
  const site = { folders: [folder], programs: reading.programs };
  return dotenvPathValues(read.text).map((value) => pathValueChange(value, site));
}

/** The changes of the PATH an `.envrc` text gives, with those of the files it loads. */
function envrcChanges(text: string, folder: string, reading: EnvrcReading): PathChange[] {
  const { values, loads } = envrcReads(text, folder);
  const site = { folders: [folder], programs: reading.programs };
  return [
    ...values.map((value) => pathValueChange(value, site)),
    ...loads.flatMap((load) => loadChanges(load, reading)),
  ];
}

/**
 * What the PATH an `.envrc` in `folder` leaves does to the generator's bare name: a wrapper
 * first, an open folder, or nothing (undefined).
 */
export function envrcPathChange(
  text: string,
  folder: string,
  context: Omit<EnvrcReading, "seen">,
): SearchPathChange | undefined {
  const changes = envrcChanges(text, folder, { ...context, seen: new Set() });
  if (changes.includes("wrapper")) {
    return "wrapper";
  }
  return changes.includes("open") ? "open" : undefined;
}
