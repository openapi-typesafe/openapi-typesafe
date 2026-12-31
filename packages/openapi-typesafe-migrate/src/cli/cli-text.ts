import type { ProjectRootState } from "../application/ports.js";

/** The command's own text: help, usage errors and the closing notes. */

export const HELP_TEXT = `Usage
  openapi-typesafe-migrate [options]

Move a project from openapi-typescript, openapi-fetch, openapi-react-query and
openapi-typescript-helpers to the openapi-typesafe packages. Without --write it only reports.

Options
  --write        Write the changes (default: dry run)
  --root <dir>   The project directory (default: the current directory)
  --log <file>   The JSON Lines log file (default: a new file in the temporary directory)
  --help, -h     Show this help
  --version, -v  Show the version

Exit codes
  0  Done
  1  The migration failed (the message and the log say why), a bug of the tool skipped a
     file (then nothing is written), a file could not be written (the report names what
     was written), or the log could not be created
  2  Unknown option or argument
`;

export const usageError = (message: string): string =>
  `${message}\nRun openapi-typesafe-migrate --help for the options.\n`;

export const logNote = (path: string): string => `Log: ${path}\n`;

/** Before the first write in a git tree where `count` files have uncommitted changes. */
export const uncommittedNotice = (count: number): string =>
  `Note: ${count === 1 ? "1 file has" : `${count} files have`} uncommitted changes. The ` +
  "migration writes its own next to them, so git diff will show both together.\n";

const ROOT_PROBLEMS: Readonly<Record<Exclude<ProjectRootState, "directory">, string>> = {
  missing: "does not exist",
  "not-a-directory": "is not a folder; --root takes the project folder",
};

/** The project folder, as resolved from `--root` or the current directory, cannot be listed. */
export const rootError = (root: string, state: Exclude<ProjectRootState, "directory">): string =>
  `The project folder ${root} ${ROOT_PROBLEMS[state]}\n`;

/** A bug of the tool in a reader of the whole project, met in the file at `path`; one line. */
export const readingBugError = (path: string, bug: string): string =>
  `The tool failed while reading ${path} (${bug}), a bug of the tool: nothing was changed. ` +
  "Please report the bug.";

/** `path` is the `--log` value as given; without one the log goes to the temporary directory. */
export const logError = (path: string | undefined, message: string): string =>
  `Cannot create the log ${path ?? "in the temporary directory"}: ${message}\n`;
