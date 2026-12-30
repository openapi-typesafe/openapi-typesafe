import { folderFrom } from "./github-env-scripts.js";

/**
 * The folder a command starts in (docs/architecture/migrate-call-graph.md, "The answer record"): it
 * decides which manifest or justfile a call reaches, so it is a part of the call.
 */

/** The keys that name the folder of the commands beside or below them, in every format. */
export const FOLDER_KEYS: ReadonlySet<string> = new Set([
  ...["cwd", "dir", "root", "workdir", "working_dir", "working_directory"],
  ...["working-directory", "workingDirectory", "workingDir"],
]);

/** What moves a program to another folder, or gives a command one the reader may not see. */
export const MOVES_FOLDER_RE = /\b(?:chdir|cwd|current_dir)\b|\.Dir\b|\b(?:cd|dir|directory)\s*\(/;

/** The programs that run a command where the project's folders say nothing: in a container. */
export const CONTAINER_PROGRAMS: ReadonlySet<string> = new Set([
  ...["docker", "docker-compose", "podman", "podman-compose", "nerdctl", "kubectl", "ssh"],
]);

/** A folder that a file writes for a command; its path is undefined where it is computed. */
export interface WrittenFolder {
  readonly path: string | undefined;
}

/** Where a command may start. */
export interface StartFolders {
  /** The project folder (`""` for the root), or undefined for one the tool does not know. */
  readonly folder: string | undefined;
  /** For a text that does not say its folder, the other one it may start in: its package's. */
  readonly packageFolder?: string | undefined;
}

/** The names that an editor or a CI service gives the project's root. */
const ROOT_NAME_RE =
  /^(?:\$?\{\{? *(?:github\.workspace|workspace\w+|config_root) *\}?\}|\$\(Build\.S\w+\))\/?/;
const HERE = ".";

/** The folder of a project path, `""` for the root. */
export const folderOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf("/"), 0));

/** The folders a command may start in, each once. */
export const startsOf = ({ folder, packageFolder = folder }: StartFolders) => [
  ...new Set([folder, packageFolder]),
];

/** The folders of a command, each moved; a second one that is not there stays so. */
export const movedFolders = (
  { folder, packageFolder }: StartFolders,
  moved: (from: string) => string | undefined,
): StartFolders => ({
  folder: folder === undefined ? undefined : moved(folder),
  packageFolder: packageFolder === undefined ? undefined : moved(packageFolder),
});

/** Where a command starts that writes a folder, from where it would start without it. */
export function startIn(start: StartFolders, { path }: WrittenFolder): StartFolders {
  const named = path?.replace(ROOT_NAME_RE, "") || HERE;
  return movedFolders(start, (from) => (path === undefined ? undefined : folderFrom(from, named)));
}
