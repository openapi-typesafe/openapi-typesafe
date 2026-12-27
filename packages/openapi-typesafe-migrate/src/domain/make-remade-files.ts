import type { MakeRule } from "./make-lines.js";
import { targetMatches } from "./make-rules.js";
import { projectPathFrom } from "./relative-references.js";

/**
 * Whether make may make a missing file that a Makefile includes. Make tries to make every
 * included file it cannot find, and reads it when that works (GNU make manual, "How Makefiles
 * Are Remade"); an `-include` too, which it passes over only when no rule makes the file. A rule
 * can make it when one of its targets may name the file: the file itself (`config.mk:
 * ./configure`), a pattern (`%.mk`, also make's match-anything `%:`), or a target from a
 * reference. So can one of make's built-in rules, from a project file with the file's name and
 * a source suffix (`.env.sh`, `.env.c`), or a version control file (`RCS/.env,v`, `SCCS/s..env`).
 * The tool does not know the text of a file make makes, so it reads such an include as unknown.
 */

/** Where make reads the Makefile: the folder it runs in, and the project's files. */
export interface RemakePlace {
  readonly folder: string;
  readonly isListed: (path: string) => boolean;
}

/**
 * The suffixes of make's built-in rules (GNU make 4.4 `.SUFFIXES`, as `make -p` prints it): a
 * built-in rule makes a file from a file of the same name with one of them, through a chain of
 * such files (`%: %.o`, `%.o: %.c`).
 */
const BUILT_IN_SUFFIXES = [
  ...[".out", ".a", ".ln", ".o", ".c", ".cc", ".C", ".cpp", ".p", ".f", ".F", ".m", ".r", ".y"],
  ...[".l", ".ym", ".yl", ".s", ".S", ".mod", ".sym", ".def", ".h", ".info", ".dvi", ".tex"],
  ...[".texinfo", ".texi", ".txinfo", ".w", ".ch", ".web", ".sh", ".elc", ".el"],
];
/** The version control files that make's built-in rules check a file out of (`%:: RCS/%,v`). */
const VERSION_CONTROL_FORMS: readonly ((name: string) => string)[] = [
  (name) => `${name},v`,
  (name) => `RCS/${name},v`,
  (name) => `RCS/${name}`,
  (name) => `s.${name}`,
  (name) => `SCCS/s.${name}`,
];
const SEPARATOR = "/";
const REFERENCE = "$";

/** The project files that make's built-in rules can make the file at `path` from. */
function builtInSources(path: string): string[] {
  const nameStart = path.lastIndexOf(SEPARATOR) + 1;
  const folder = path.slice(0, nameStart);
  const name = path.slice(nameStart);
  const sources = BUILT_IN_SUFFIXES.map((suffix) => `${name}${suffix}`);
  return [
    ...sources,
    ...[name, ...sources].flatMap((one) => VERSION_CONTROL_FORMS.map((form) => form(one))),
  ].map((one) => `${folder}${one}`);
}

/** Whether a target of a rule, written from make's folder, may name the project file `path`. */
function namesFile(target: string, path: string, folder: string): boolean {
  const written = target.includes(REFERENCE) ? target : projectPathFrom(folder, target);
  return written !== undefined && targetMatches(written, path) !== "never";
}

/** Whether make may make the missing project file `path`, with the rules of the Makefile. */
export function mayBeMade(path: string, rules: readonly MakeRule[], place: RemakePlace): boolean {
  const hasRule = rules.some(({ targets }) =>
    targets.some((target) => namesFile(target, path, place.folder)),
  );
  return hasRule || builtInSources(path).some(place.isListed);
}
