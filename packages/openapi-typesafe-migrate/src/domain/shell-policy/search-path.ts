import type { Finding, Locate } from "../argument-findings.js";
import { commandRoles } from "../command-roles.js";
import type { FileVariables, VariableReference } from "../file-variables.js";
import { GENERATOR_COMMAND } from "../package-names.js";
import { projectPathFrom } from "../relative-references.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";
import { decisionFinding, OLD_NAME_STEP } from "./decision-findings.js";
import { type FoldersAt, folderTimeline } from "./folder-timeline.js";
import type { GluedSignatures } from "./glued-flags.js";
import type { PriorShell } from "./prior-names.js";
import type { SourceFolders } from "./source-paths.js";

/**
 * How the shell finds a program it runs by a bare name (`openapi-typescript …`): through the
 * folders of `PATH`. A PATH change before the command (`export PATH=./bin:$PATH`, a prefix
 * `PATH=… cmd`, `$GITHUB_PATH`, a CI or Dockerfile `PATH`) that adds a project folder holding a
 * file of the generator's name makes the name run that file, a wrapper the migration does not
 * rename; an added folder the tool cannot read may hold one. Either way the command gets a step.
 * A folder of installed packages (`node_modules/.bin`), one outside the project, and a project
 * folder with no such file change nothing. A runner (`npx`, `pnpm exec`) finds the package
 * itself, so only a bare name is read here.
 */

/** The project's files that the shell may run for the generator's name. */
export interface ProgramFolders {
  /** Whether the project folder (`""` for its root) holds `openapi-typescript`, `.cmd`, `.ps1`. */
  holdsGenerator(folder: string): boolean;
  /**
   * What the PATH a user's shell starts with in a folder does to the generator's name (direnv,
   * direnv-path.ts); none for a shell the runner starts (a CI step, a container).
   */
  startPathIn?(folder: string): SearchPathChange | undefined;
}

/** Where a text runs, for the folders its PATH names: the folders it may run from, its files. */
export interface ProgramSite {
  readonly folders: readonly string[];
  readonly programs?: ProgramFolders | undefined;
  /**
   * The folders at each command, after the text's `cd` commands (folder-timeline.ts); the run
   * folders everywhere without. A relative PATH entry is read from them where the program runs.
   */
  readonly foldersAt?: FoldersAt;
  /**
   * What the PATH the shell starts with does to the generator's name: a direnv `.envrc` above
   * the run folder that adds a folder (direnv-path.ts); undefined for the runner's own PATH.
   */
  readonly startPath?: SearchPathChange | undefined;
  /** The glued signatures of values computed so far, shared by the reads of one project. */
  readonly signatures?: GluedSignatures | undefined;
}

/**
 * What a PATH change before a bare generator name does: it adds a project folder holding a file
 * of the name, or a folder the tool cannot read.
 */
export type SearchPathChange = "wrapper" | "open";
export type PathChange = SearchPathChange | "none";

const PATH_NAME = "PATH";
/** A use of PATH, placed where the PATH that reaches a word is read. */
const PATH_USE = { value: "$PATH", raw: "$PATH" };
const PATH_ASSIGNMENT = `${PATH_NAME}=`;
/** The words before a program that keep it a bare name: assignments and plain wrappers. */
const BARE_WRAPPERS: ReadonlySet<string> = new Set(["env", "exec", "command", "nohup"]);
const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
/** The PATH before a set, as a shell (`$PATH`, `${PATH}`) or make (`$(PATH)`) writes it. */
const OLD_PATH_RE = /^\$(?:PATH|\{PATH\}|\(PATH\))$/;
const PACKAGE_BIN_RE = /(?:^|\/)node_modules\/\.bin$/;
const HOME_RE = /^(?:~|\$HOME\b|\$\{HOME\}|\$\(HOME\))/;
/** The folder a shell runs in, or make's own (`$(CURDIR)`), which runs its recipes there. */
const CURRENT_RE =
  /^(?:\$PWD\b|\$\{PWD\}|\$\(pwd\)|`pwd`|\$\(CURDIR\)|\$\{CURDIR\}|\$\(shell pwd\))/;
const ROOT_RE =
  /^(?:\$GITHUB_WORKSPACE\b|\$\{GITHUB_WORKSPACE\}|\$CI_PROJECT_DIR\b|\$\{CI_PROJECT_DIR\})/;
/** Absolute folders of the system or a user, which no project is copied to. */
const SYSTEM_RE = /^\/(?:usr|bin|sbin|opt|snap|nix|home|root|etc|var|tmp|lib)(?:\/|$)/;
const COMPUTED_RE = /[$`]/;
const QUOTES_RE = /["']/g;

/** Whether the program at `index` is found through PATH: no runner before it. */
const isBareProgram = (words: ShellCommand, index: number): boolean =>
  words.slice(0, index).every(({ value }) => ASSIGNMENT_RE.test(value) || BARE_WRAPPERS.has(value));

/** The project folders one PATH entry names, or what it does when it names none. */
function entryFolders(entry: string, site: ProgramSite): readonly string[] | "skip" | "open" {
  let end = entry.length;
  while (end > 1 && entry[end - 1] === "/") {
    end -= 1;
  }
  const text = entry.slice(0, end);
  if (OLD_PATH_RE.test(text) || PACKAGE_BIN_RE.test(text) || HOME_RE.test(text)) {
    return "skip";
  }
  const current = text.replace(CURRENT_RE, ".").replace(/^\.\//, "");
  if (ROOT_RE.test(current)) {
    const folder = projectPathFrom("", `.${current.replace(ROOT_RE, "")}`);
    return folder === undefined ? "skip" : [folder];
  }
  if (current.startsWith("/")) {
    return SYSTEM_RE.test(current) ? "skip" : "open";
  }
  if (COMPUTED_RE.test(current)) {
    return "open";
  }
  // A folder the tool does not know (after a `cd` it cannot read) may hold any file.
  if (site.folders.length === 0) {
    return "open";
  }
  return site.folders.flatMap((folder) => projectPathFrom(folder, current || ".") ?? []);
}

/** What the PATH values that may reach a command do to its bare program. */
function pathChange(values: readonly string[], isOpen: boolean, site: ProgramSite): PathChange {
  let change: PathChange = isOpen ? "open" : "none";
  const entries = values.flatMap((value) => value.replace(QUOTES_RE, "").split(/[:\s]+/));
  for (const entry of entries) {
    const folders = entryFolders(entry, site);
    if (folders === "open" || (folders !== "skip" && site.programs === undefined)) {
      change = "open";
    } else if (
      folders !== "skip" &&
      folders.some((folder) => site.programs?.holdsGenerator(folder))
    ) {
      return "wrapper";
    }
  }
  return change;
}

/** What one PATH value does to a bare program: as a reader of all the values decides it. */
export const pathValueChange = (value: string, site: ProgramSite): PathChange =>
  pathChange([value], false, site);

/** The values that the PATH assignments among `words` write. */
const ownPathSets = (words: readonly ShellWord[]): string[] =>
  pathWords(words).map(({ value }) => value.slice(PATH_ASSIGNMENT.length));

const pathWords = (words: readonly ShellWord[]): ShellWord[] =>
  words.filter(({ value }) => value.startsWith(PATH_ASSIGNMENT));

/** Whether a reference has no value of its own: code the tool does not read may give it. */
const isUnread = (reference: VariableReference | undefined): boolean =>
  reference?.open !== undefined && reference.value.trim() === "";

/** What a command's program finds in the PATH a set or the file gives, as `$PATH` reads it. */
function referencedPath(program: ShellWord, variables: FileVariables) {
  // At the word's end: a set of the earlier texts sits at the text's start, which a program
  // there would come before.
  return variables.referenceAt({ ...PATH_USE, start: program.end, end: program.end });
}

/** The start PATH of a user's shell in any of the folders: a wrapper first, else any change. */
function userStartPath(folders: readonly string[], programs: ProgramFolders | undefined) {
  const found = folders.map((folder) => programs?.startPathIn?.(folder));
  return found.includes("wrapper") ? "wrapper" : found.find((change) => change !== undefined);
}

/** What a text's commands find through PATH with: where it runs, the project's files. */
export interface PathContext {
  readonly site: ProgramSite;
}

/** The PATH context of a text: its run folders and the project's program files. */
export function pathContext(where: PathWhere, invocations?: readonly Invocation[]): PathContext {
  const folders = where.sourced?.folders ?? [""];
  const programs = where.programs ?? where.sourced?.programs;
  const startPath = where.sourced?.startPath ?? userStartPath(folders, programs);
  if (invocations === undefined) {
    return { site: { folders, programs, startPath } };
  }
  const from = where.sourced ?? { folders };
  const foldersAt = folderTimeline(invocations, from, where.prior?.isFolderChanged === true);
  return { site: { folders, programs, foldersAt, startPath } };
}

/** Where a text runs, for its PATH: its site, the project's program files, the earlier texts. */
interface PathWhere {
  readonly sourced?: (ProgramSite & SourceFolders) | undefined;
  readonly programs?: ProgramFolders | undefined;
  readonly prior?: PriorShell | undefined;
}

/**
 * What a PATH change does to the bare generator name at `index`: it may make it run a file of
 * the project, or one the tool cannot read; the command then gets a step instead of a rename.
 * The PATH from outside the text and its earlier texts is the runner's, which holds no project
 * folder: an unknown one changes nothing, only a known value is read.
 */
function searchPathChange(
  words: ShellCommand,
  index: number,
  context: PathContext & { variables: FileVariables },
): SearchPathChange | undefined {
  return words[index]?.value === GENERATOR_COMMAND
    ? pathChangeAt(words, index, context)
    : undefined;
}

/**
 * What a PATH change does where a variable that holds the bare generator name runs as the
 * program (`GEN=openapi-typescript`, then `$GEN …`): the value runs there, so the rule reads the
 * PATH of the use, not of the set (held-path-uses.ts).
 */
export function heldPathChange(
  words: ShellCommand,
  index: number,
  context: PathContext & { variables: FileVariables },
): SearchPathChange | undefined {
  const program = words[index];
  const reference = program === undefined ? undefined : context.variables.referenceAt(program);
  return reference !== undefined && holdsBareGenerator(reference)
    ? pathChangeAt(words, index, context)
    : undefined;
}

/** Whether a variable's value runs the generator by its bare name, found through PATH. */
function holdsBareGenerator({ reader, value }: VariableReference): boolean {
  const [command] = reader.commands(value);
  const index = command === undefined ? undefined : commandRoles(command).program;
  return (
    command !== undefined &&
    index !== undefined &&
    command[index]?.value === GENERATOR_COMMAND &&
    isBareProgram(command, index)
  );
}

/** What a PATH change does to the program at `index`, which the shell finds through PATH. */
function pathChangeAt(
  words: ShellCommand,
  index: number,
  context: PathContext & { variables: FileVariables },
): SearchPathChange | undefined {
  const program = words[index];
  if (program === undefined || !isBareProgram(words, index)) {
    return undefined;
  }
  const reference = referencedPath(program, context.variables);
  const reached = reference === undefined ? [] : [reference.value];
  const values = [...ownPathSets(words.slice(0, index)), ...reached];
  // A use that code the tool does not read may set has no value; a known one keeps its own.
  const isOpen = isUnread(reference);
  const { site } = context;
  const folders = site.foldersAt === undefined ? site.folders : site.foldersAt(program.start);
  const change = pathChange(values, isOpen, { ...site, folders: folders ?? [] });
  // The PATH the shell started with stays after the text's own folders: either may decide.
  const changes = [change, site.startPath];
  if (changes.includes("wrapper")) {
    return "wrapper";
  }
  return changes.includes("open") ? "open" : undefined;
}

/**
 * The step of a bare generator name that a PATH change may make run another file, with why; none
 * where the shell finds the package.
 */
export function searchPathStep(
  words: ShellCommand,
  index: number,
  context: PathContext & { variables: FileVariables; locate: Locate },
): Finding[] | undefined {
  const searchPath = searchPathChange(words, index, context);
  const program = words[index];
  if (searchPath === undefined || program === undefined) {
    return undefined;
  }
  return decisionFinding(OLD_NAME_STEP, program, context.locate).map((finding): Finding => {
    const step = finding.manualStep;
    return step?.kind === "old-name-in-command"
      ? { ...finding, manualStep: { ...step, searchPath } }
      : finding;
  });
}
