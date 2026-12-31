import { COMPOSE_RUN, CONTAINER_RUN } from "./container-cli-options.js";

/**
 * The programs that run another program or install packages, so the migration can tell the
 * generator command and package names from the words of other commands. `docker run -it` keeps
 * its flag, `npm run openapi-typescript` names a script, and `npm i openapi-fetch` a package.
 */

/** A program that runs the program named by its first argument that is not an option. */
export interface Launcher {
  /** The words that start it: `npx`, or `pnpm dlx`. */
  readonly words: readonly string[];
  /** Options whose value is the next word, so that word is not the program. */
  readonly valueOptions: ReadonlySet<string>;
  /** Options whose value is a package to install first (`npx -p <package>`). */
  readonly packageOptions: ReadonlySet<string>;
  /** Arguments before the program that are not options: the image of `docker run <image>`. */
  readonly operands: number;
  /**
   * Options with a value that may stand between the words that start it, beside options with none
   * (`npm --prefix web x`, `pnpm -s --package x dlx`); none may stand there when undefined.
   */
  readonly optionsBefore?: ReadonlySet<string>;
}

const NONE: ReadonlySet<string> = new Set();
/** `npx -p`, `pnpm dlx --package`, `yarn dlx -p`, `bunx -p`. */
const PACKAGE_OPTIONS: ReadonlySet<string> = new Set(["-p", "--package"]);
const PNPM_PACKAGE_OPTIONS: ReadonlySet<string> = new Set(["--package"]);
/** The options of npm and npx that name the folder whose program they run. */
const NPM_FOLDER_OPTIONS: ReadonlySet<string> = new Set(["--prefix", "-C"]);
/** Options of npm, pnpm and yarn that take a value and may come before the subcommand. */
export const PACKAGE_MANAGER_OPTIONS: ReadonlySet<string> = new Set([
  "--filter",
  "-F",
  "--dir",
  "-C",
  "--prefix",
  "--cwd",
  "--workspace",
]);

const launcher = (
  words: readonly string[],
  packageOptions: ReadonlySet<string> = NONE,
  valueOptions: ReadonlySet<string> = NONE,
): Launcher => {
  const allValueOptions = new Set([...valueOptions, ...packageOptions]);
  return { words, packageOptions, valueOptions: allValueOptions, operands: 0 };
};

/**
 * Options of `docker run`, `docker exec` and `docker compose run` that take a value, from the
 * tables the run reader knows (container-cli-options.ts, round 21).
 */
const CONTAINER_OPTIONS: ReadonlySet<string> = new Set([
  ...CONTAINER_RUN.values,
  ...COMPOSE_RUN.values,
]);

/** `docker run <image> <command>`: the image comes first, then the command run in it. */
const container = (words: readonly string[]): Launcher => ({
  ...launcher(words, NONE, CONTAINER_OPTIONS),
  operands: 1,
});

/** A launcher with arguments before the program: the duration of `timeout 60 <command>`. */
const withOperands = (
  words: readonly string[],
  operands: number,
  valueOptions: ReadonlySet<string> = NONE,
): Launcher => ({ ...launcher(words, NONE, valueOptions), operands });

/** A command of npm, which may name its folder before the subcommand (`npm --prefix web exec`). */
const npmLauncher = (words: readonly string[], valueOptions: readonly string[] = []): Launcher => ({
  ...launcher(words, PACKAGE_OPTIONS, new Set([...NPM_FOLDER_OPTIONS, ...valueOptions])),
  optionsBefore: NPM_FOLDER_OPTIONS,
});

/** Options of `xargs` that take a value (GNU and BSD). */
const XARGS_OPTIONS: ReadonlySet<string> = new Set([
  "-I",
  "-J",
  "-L",
  "-n",
  "-P",
  "-R",
  "-S",
  "-s",
  "-d",
  "-E",
  "-a",
  "--max-args",
  "--max-procs",
  "--max-lines",
  "--delimiter",
  "--arg-file",
]);

/** Options of `node`, which `tsx` and `ts-node` take too, that are followed by a value. */
const NODE_OPTIONS: ReadonlySet<string> = new Set([
  "-r",
  "--require",
  "--import",
  "--loader",
  "--env-file",
]);

/**
 * The launchers, longest first, so `pnpm dlx` wins over `pnpm`. A bare `pnpm <name>`, `yarn
 * <name>` or `bun <name>` runs the binary `<name>` when no script has that name; `run` names a
 * script first, so `npm run`, `yarn run` and `bun run` are no launchers: a word after them that
 * names an old package is reported (command-migration.ts).
 */
export const LAUNCHERS: readonly Launcher[] = [
  npmLauncher(["npm", "exec"]),
  npmLauncher(["npm", "x"]),
  launcher(["pnpm", "exec"], NONE, PACKAGE_MANAGER_OPTIONS),
  {
    ...launcher(["pnpm", "dlx"], PNPM_PACKAGE_OPTIONS),
    // pnpm documents its package option before the subcommand: `pnpm --package=x dlx y`.
    optionsBefore: new Set([...PACKAGE_MANAGER_OPTIONS, ...PNPM_PACKAGE_OPTIONS]),
  },
  launcher(["yarn", "dlx"], PACKAGE_OPTIONS),
  launcher(["yarn", "exec"]),
  launcher(["bun", "x"], PACKAGE_OPTIONS),
  withOperands(["yarn", "workspace"], 1),
  launcher(["dotenvx", "run"], NONE, new Set(["-f", "--env-file", "-e", "--env", "--convention"])),
  launcher(
    ["doppler", "run"],
    NONE,
    new Set(["-p", "--project", "-c", "--config", "--token", "--mount", "--scope"]),
  ),
  launcher(["nx", "exec"], NONE, new Set(["--projects", "-p", "--exclude"])),
  launcher(["deno", "run"], NONE, new Set(["--config", "-c", "--import-map", "--location"])),
  launcher(["deno", "x"]),
  npmLauncher(["npx"], ["-c", "--call"]),
  launcher(["pnpx"], PACKAGE_OPTIONS),
  launcher(["bunx"], PACKAGE_OPTIONS),
  // Like a bare `pnpm <name>`, a bare `bun <name>` runs the binary when no script has the name.
  launcher(["bun"], NONE, new Set(["--cwd", "--filter", "-F"])),
  launcher(["corepack"]),
  launcher(["pnpm"], NONE, PACKAGE_MANAGER_OPTIONS),
  launcher(["yarn"], NONE, PACKAGE_MANAGER_OPTIONS),
  launcher(["node"], NONE, NODE_OPTIONS),
  launcher(["tsx"], NONE, NODE_OPTIONS),
  launcher(["ts-node"], NONE, new Set([...NODE_OPTIONS, "-P", "--project", "-O", "--compiler"])),
  launcher(["cross-env"]),
  launcher(["dotenv"], NONE, new Set(["-e", "-c", "-v"])),
  // env-cmd loads an env file and runs its command (round 27, rb-env-cmd).
  launcher(["env-cmd"], NONE, new Set(["-f", "--file", "-r", "--rc-file", "-e", "--environments"])),
  launcher(["env"], NONE, new Set(["-u", "--unset", "-C", "--chdir"])),
  launcher(["exec"], NONE, new Set(["-a"])),
  launcher(["command"]),
  launcher(["builtin"]),
  // `type`, `which` and `hash` look a program up as `command -v` does, so its name is renamed
  // with the runs it guards (round 29); `hash -p <file> <name>` gives the name a file.
  launcher(["type"]),
  launcher(["which"]),
  launcher(["hash"], NONE, new Set(["-p"])),
  launcher(["time"]),
  launcher(["nice"], NONE, new Set(["-n", "--adjustment"])),
  withOperands(["timeout"], 1, new Set(["-s", "--signal", "-k", "--kill-after"])),
  launcher(["xargs"], NONE, XARGS_OPTIONS),
  launcher(["nohup"]),
  // stdbuf runs its command with other buffering of its streams (round 24).
  launcher(["stdbuf"], NONE, new Set(["-i", "-o", "-e", "--input", "--output", "--error"])),
  // `busybox sh -c` runs its applet; `nix develop -c bash -c` runs a command in a dev shell.
  launcher(["busybox"]),
  launcher(["nix", "develop"]),
  launcher(["sudo"], NONE, new Set(["-u", "-g"])),
  // The init programs of containers run their arguments as the container's command, so an
  // entrypoint `["tini", "--"]` gives the generator the command's flags.
  launcher(["tini"], NONE, new Set(["-p", "-e"])),
  launcher(["docker-init"], NONE, new Set(["-p", "-e"])),
  launcher(["dumb-init"], NONE, new Set(["-r", "--rewrite"])),
  launcher(["catatonit"]),
  withOperands(["gosu"], 1),
  withOperands(["su-exec"], 1),
  // The shell form of Dockerfile instructions runs the rest of the line in a shell.
  launcher(["RUN"], NONE, new Set(["--mount", "--network", "--security"])),
  launcher(["CMD"]),
  launcher(["ENTRYPOINT"]),
  container(["docker", "run"]),
  container(["docker", "exec"]),
  container(["docker", "compose", "run"]),
  container(["docker", "compose", "exec"]),
  container(["podman", "run"]),
  container(["podman", "exec"]),
];

/**
 * A subcommand that installs, updates or removes the packages named by its other arguments, or
 * that asks about them (twenty-fourth review): none runs a package's program. A question about
 * the installed tree (`npm ls x`, `npm why x`) asks about the successor after the run, so its
 * names are renamed like an install's; a question to the registry (`npm view x version`) asks
 * about the package of that name, which still exists there, so its words are data.
 */
export interface Installer {
  readonly words: readonly string[];
  /**
   * Whether it removes the packages it names (`npm uninstall x`): a removal of an old package
   * is no install of its successor, so its name is kept (round 21, command-migration.ts).
   */
  readonly isRemoval: boolean;
  /** Whether it asks the registry about the packages it names: its words are data. */
  readonly isRegistryQuery?: boolean;
}

const installers = (manager: string, subcommands: readonly string[]): Installer[] =>
  subcommands.map((subcommand) => ({ words: [manager, subcommand], isRemoval: false }));

const registryQueries = (manager: string, subcommands: readonly string[]): Installer[] =>
  subcommands.map((subcommand) => ({
    words: [manager, subcommand],
    isRemoval: false,
    isRegistryQuery: true,
  }));

const removers = (manager: string, subcommands: readonly string[]): Installer[] =>
  subcommands.map((subcommand) => ({ words: [manager, subcommand], isRemoval: true }));

const NPM_INSTALL = ["install", "i", "add", "update", "up"];
const NPM_REMOVE = ["uninstall", "remove", "rm", "r", "un", "unlink"];
// `outdated` and `fund` ask about the installed tree too (round 23).
const NPM_TREE_QUERIES = ["ls", "list", "la", "ll", "why", "explain", "outdated", "fund"];
// `docs`, `repo`, `bugs` open a package's pages, `pack` fetches its tarball, `search` searches
// the registry: none runs the package (round 23).
const NPM_REGISTRY_QUERIES = [
  ...["view", "info", "show", "v", "docs", "home", "repo", "bugs", "issues", "pack"],
  ...["search", "s", "se", "find"],
];

export const INSTALLERS: readonly Installer[] = [
  ...installers("npm", NPM_INSTALL),
  ...installers("npm", NPM_TREE_QUERIES),
  ...registryQueries("npm", NPM_REGISTRY_QUERIES),
  ...installers("pnpm", ["ls", "list", "ll", "why", "outdated"]),
  ...registryQueries("pnpm", ["view", "info", "docs", "home", "repo", "bugs", "pack", "search"]),
  ...installers("yarn", ["why", "list", "outdated"]),
  ...registryQueries("yarn", ["info"]),
  // Yarn 2 and later ask the registry with `yarn npm info`.
  { words: ["yarn", "npm", "info"], isRemoval: false, isRegistryQuery: true },
  ...removers("npm", NPM_REMOVE),
  ...installers("pnpm", ["add", "update", "up"]),
  ...removers("pnpm", ["remove", "rm", "uninstall", "un"]),
  ...installers("yarn", ["add", "upgrade", "up"]),
  ...removers("yarn", ["remove"]),
  // Yarn 1 installs global packages with `yarn global add`.
  { words: ["yarn", "global", "add"], isRemoval: false },
  { words: ["yarn", "global", "remove"], isRemoval: true },
  ...installers("bun", ["add", "a", "update", "install", "i"]),
  ...removers("bun", ["remove", "rm"]),
  ...installers("deno", ["add", "install", "i"]),
  ...removers("deno", ["remove", "uninstall"]),
];

/** `npm:` names a package in Deno commands (`deno run npm:openapi-typescript`). */
export const NPM_SPECIFIER_PREFIX = "npm:";
