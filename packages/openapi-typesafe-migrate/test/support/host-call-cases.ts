/**
 * The kinds of files that call what the project defines, each written around one command, and
 * the kinds of callee (docs/architecture/migrate-call-graph.md, "Parts" of stage 3). Every kind
 * of file is run against every callee with an old flag at the call: the generator's name may
 * change only with a step at the call.
 */

/** A calling file: its path and its text around a command. */
export interface HostCallFile {
  readonly name: string;
  readonly path: string;
  readonly textOf: (command: string) => string;
}

/** The old flag that each command ends in. */
export const OLD_FLAG = "-it";

const quoted = (value: unknown): string => JSON.stringify(value);
const words = (command: string): string[] => command.split(" ");
/** The command with its old flag on the next line, as a shell continues it. */
const continued = (command: string, indent: string): string =>
  command.replace(` ${OLD_FLAG}`, ` \\\n${indent}  ${OLD_FLAG}`);
const [first, rest] = [
  (command: string) => words(command)[0],
  (one: string) => words(one).slice(1),
];

const step = (run: string): string =>
  `on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: ${run}\n`;
const hook = (entry: string): string =>
  "repos:\n  - repo: local\n    hooks:\n      - id: a\n        name: a\n" +
  `        language: system\n        entry: ${entry}\n`;
const WORKFLOW = ".github/workflows/a.yml";
const PRE_COMMIT = ".pre-commit-config.yaml";

/** The YAML and JSON files, whose formats say which strings are commands. */
const CONFIG_FILES: readonly HostCallFile[] = [
  { name: "a workflow step", path: WORKFLOW, textOf: step },
  {
    name: "a workflow block",
    path: WORKFLOW,
    textOf: (command) => step(`|\n          ${continued(command, "          ")}`),
  },
  {
    name: "a composite action",
    path: ".github/actions/g/action.yml",
    textOf: (command) =>
      `runs:\n  using: composite\n  steps:\n    - shell: bash\n      run: ${command}\n`,
  },
  {
    name: "a GitLab job",
    path: ".gitlab-ci.yml",
    textOf: (command) => `a:\n  script:\n    - ${command}\n`,
  },
  {
    name: "a Compose list",
    path: "compose.yml",
    textOf: (command) => `services:\n  a:\n    image: x\n    command: ${quoted(words(command))}\n`,
  },
  {
    name: "a Taskfile",
    path: "Taskfile.yml",
    textOf: (command) => `version: "3"\ntasks:\n  a:\n    cmds:\n      - ${command}\n`,
  },
  {
    name: "a lefthook config",
    path: "lefthook.yml",
    textOf: (command) => `pre-commit:\n  commands:\n    a:\n      run: ${command}\n`,
  },
  { name: "a pre-commit entry", path: PRE_COMMIT, textOf: hook },
  {
    name: "a pre-commit entry with args",
    path: PRE_COMMIT,
    textOf: (command) =>
      `${hook(command.replace(` ${OLD_FLAG}`, ""))}        args: ["${OLD_FLAG}"]\n`,
  },
  {
    name: "a lint-staged YAML config",
    path: ".lintstagedrc.yaml",
    textOf: (command) => `"*.yaml": ${command}\n`,
  },
  {
    name: "a lint-staged JSON config",
    path: ".lintstagedrc.json",
    textOf: (command) => `{"*.yaml": ${quoted(command)}}\n`,
  },
  {
    name: "a simple-git-hooks config",
    path: ".simple-git-hooks.json",
    textOf: (command) => `{"pre-commit": ${quoted(command)}}\n`,
  },
  {
    name: "an Nx project",
    path: "project.json",
    textOf: (command) =>
      `{"targets":{"a":{"options":{"commands":[${quoted(command)}, "echo ok"]}}}}\n`,
  },
  {
    name: "a Deno task",
    path: "deno.json",
    textOf: (command) => `{"tasks":{"a":{"command":${quoted(command)}}}}\n`,
  },
  {
    name: "a VS Code task with args",
    path: ".vscode/tasks.json",
    textOf: (command) =>
      `{"tasks":[{"label":"a","command":${quoted(first(command))},\n"args":${quoted(rest(command))}}]}\n`,
  },
];

export const HOST_CALL_FILES: readonly HostCallFile[] = CONFIG_FILES;

/** What a command calls: the project that defines it, and the text that runs the generator. */
export interface HostCallee {
  readonly name: string;
  readonly command: string;
  readonly files: Readonly<Record<string, string>>;
  /** The file that runs the generator, and what is before its name there. */
  readonly generator: readonly [path: string, before: string];
}

const manifest = (scripts: Readonly<Record<string, string>>): string =>
  JSON.stringify({ name: "x", scripts, devDependencies: { "openapi-typescript": "^7.0.0" } });
const GEN = { gen: "openapi-typescript a.yaml -o a.ts" };

export const HOST_CALLEES: readonly HostCallee[] = [
  {
    name: "a package.json script",
    command: `npm run gen -- ${OLD_FLAG}`,
    files: { "package.json": manifest(GEN) },
    generator: ["package.json", '"gen":"'],
  },
  {
    name: "a package.json script that runs another",
    command: `pnpm ci-gen ${OLD_FLAG}`,
    files: { "package.json": manifest({ ...GEN, "ci-gen": "pnpm gen" }) },
    generator: ["package.json", '"gen":"'],
  },
  {
    name: "a shell script",
    command: `bash gen.sh ${OLD_FLAG}`,
    files: { "package.json": manifest({}), "gen.sh": 'npx openapi-typescript a.yaml "$@"\n' },
    generator: ["gen.sh", "npx "],
  },
  {
    name: "a just recipe",
    command: `just gen ${OLD_FLAG}`,
    files: {
      "package.json": manifest({}),
      justfile: "gen *args:\n    npx openapi-typescript a.yaml {{args}}\n",
    },
    generator: ["justfile", "npx "],
  },
];
