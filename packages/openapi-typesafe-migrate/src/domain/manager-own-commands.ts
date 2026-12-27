/**
 * The commands that a package manager runs itself, before any package.json script of the same
 * name (round 21): `bun test` is bun's own test runner and `yarn add` yarn's own command, so a
 * script named `test` or `add` does not run there and gets no words from the call. npm runs no
 * script by a bare name, only by `run` and its script commands (package-script-calls.ts). The
 * lists are the commands of each manager's CLI reference (pnpm 10, yarn 1 and 4, bun 1.2).
 */

const PNPM_COMMANDS = [
  ...["add", "install", "i", "update", "up", "upgrade", "remove", "rm", "uninstall", "un"],
  ...["link", "ln", "unlink", "import", "rebuild", "rb", "prune", "fetch", "patch"],
  ...["patch-commit", "patch-remove", "audit", "list", "ls", "outdated", "why", "exec", "dlx"],
  ...["create", "init", "publish", "pack", "store", "env", "setup", "deploy", "licenses"],
  ...["server", "root", "bin", "config", "c", "approve-builds", "doctor", "self-update"],
  ...["dedupe", "ignored-builds", "cat-file", "cat-index", "find-hash"],
];
const YARN_COMMANDS = [
  ...["add", "audit", "autoclean", "bin", "cache", "check", "config", "create", "dedupe"],
  ...["generate-lock-entry", "global", "help", "import", "info", "init", "install", "licenses"],
  ...["link", "list", "login", "logout", "node", "outdated", "owner", "pack", "policies"],
  ...["publish", "remove", "tag", "team", "unlink", "unplug", "upgrade", "upgrade-interactive"],
  ...["version", "versions", "why", "workspace", "workspaces", "exec", "dlx", "up", "plugin"],
  ...["constraints", "explain", "npm", "patch", "patch-commit", "rebuild", "set", "search"],
  ...["stage", "sdks"],
];
const BUN_COMMANDS = [
  ...["test", "x", "repl", "exec", "install", "i", "add", "a", "remove", "rm", "update"],
  ...["outdated", "audit", "link", "unlink", "publish", "patch", "patch-commit", "pm", "info"],
  ...["why", "build", "init", "create", "c", "upgrade", "completions", "discord", "help"],
];

/** The own commands of each manager that runs a script by its bare name. */
const OWN_COMMANDS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["pnpm", new Set(PNPM_COMMANDS)],
  ["yarn", new Set(YARN_COMMANDS)],
  ["bun", new Set(BUN_COMMANDS)],
]);

/** Whether a manager runs a command of this name itself, not a script (above). */
export const isOwnManagerCommand = (manager: string, name: string): boolean =>
  OWN_COMMANDS.get(manager)?.has(name) === true;
