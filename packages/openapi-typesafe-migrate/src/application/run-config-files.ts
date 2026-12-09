/**
 * The files the migration does not read whose role is to run commands (ADR-048, round 20): an
 * old generator name left in one may start a program the migration removes. Any other unread
 * file (docs, lockfiles, code comments, editor and linter settings, templates) only mentions the
 * name, and gets no step for it. The list is data: a task runner the tool learns to read moves
 * from here to its reader.
 */

const SHEBANG = "#!";
const PATH_SEPARATOR = "/";

/** Run configs by file name, wherever they are. */
const RUN_CONFIG_NAMES: ReadonlySet<string> = new Set([
  ...["netlify.toml", "vercel.json", "Procfile", "Earthfile", "Jenkinsfile", "Tiltfile"],
  ...["mise.toml", ".mise.toml", "shell.nix", "flake.nix", "default.nix", "nodemon.json"],
  ...[".replit", "devcontainer.json", ".devcontainer.json"],
]);

/** Run configs by folder: the files named, or every file of the folder for an empty list. */
const RUN_CONFIG_FOLDERS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [".vscode", new Set(["tasks.json", "launch.json"])],
  [".devcontainer", new Set<string>()],
]);

/** Whether an unread file runs commands: a script with a shebang, or a run config (above). */
export function isRunConfig(path: string, text: string): boolean {
  if (text.startsWith(SHEBANG)) {
    return true;
  }
  const parts = path.split(PATH_SEPARATOR);
  const name = parts.at(-1) ?? "";
  const folder = RUN_CONFIG_FOLDERS.get(parts.at(-2) ?? "");
  return (
    RUN_CONFIG_NAMES.has(name) || (folder !== undefined && (folder.size === 0 || folder.has(name)))
  );
}
