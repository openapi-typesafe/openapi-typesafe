/**
 * The errors of the tool's own code. Any error thrown while the tool reads or migrates a file is
 * a bug of the tool, never a fact about the project: the readers report what they cannot read as
 * values (`unreadable`, `skipped`), not as errors.
 */

/** The text that names an error in the report and the log: its kind and its message. */
export function bugText(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  return `${error.name}: ${error.message}`;
}

/**
 * A bug of the tool met while a reader of the whole project read one file (the files make
 * includes, the commands of every script, the coverage of the steps). The plan of the project
 * cannot go on without that reader, so the run stops, names the file and changes nothing.
 */
export class FileReadingBugError extends Error {
  override readonly name = "FileReadingBugError";
  readonly path: string;
  readonly bug: string;

  constructor(path: string, error: unknown) {
    super(`${path}: ${bugText(error)}`, { cause: error });
    this.path = path;
    this.bug = bugText(error);
  }
}

/** The error that names the file; an error of a file read inside this one keeps its own file. */
const naming = (path: string, error: unknown): FileReadingBugError =>
  error instanceof FileReadingBugError ? error : new FileReadingBugError(path, error);

/** The work of a project-wide reader on one file, whose error names the file. */
export function readingFile<T>(path: string, work: () => T): T {
  try {
    return work();
  } catch (error) {
    throw naming(path, error);
  }
}

/** `readingFile` for work that waits for reads. */
export async function readingFileAsync<T>(path: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw naming(path, error);
  }
}
