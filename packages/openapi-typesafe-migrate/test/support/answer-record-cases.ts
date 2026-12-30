/**
 * Calls that a reader of the migration sees only in part, for the answer record of the net
 * (docs/architecture/migrate-call-graph.md, "The answer record"): a call that starts in another
 * folder, words under a condition, a command in a container, and text that is easy to misread.
 */

/** A file that calls a script with an old flag. */
export interface CallingFile {
  readonly name: string;
  readonly path: string;
  readonly text: string;
}

const CALL = "npm run gen -- -it";
const LIST = '["npm", "run", "gen", "--", "-it"]';
const step = (more: string): string =>
  `on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: ${CALL}\n${more}`;
const circle = (job: string, run: string): string =>
  `version: 2.1\njobs:\n  a:\n    docker: [{image: x}]\n${job}    steps:\n      - run:\n          command: ${CALL}\n${run}`;
const task = (more: object): string =>
  `${JSON.stringify({ tasks: [{ label: "a", command: CALL, ...more }] })}\n`;

/** The files whose text says that the call starts in `web/`. */
export const WEB_FOLDER_FILES: readonly CallingFile[] = [
  { name: "a JavaScript cwd", path: "b.mjs", text: `execSync("${CALL}", { cwd: "web" });\n` },
  { name: "a Python cwd", path: "b.py", text: `subprocess.run(${LIST}, cwd="web", check=True)\n` },
  {
    name: "a workflow step",
    path: ".github/workflows/a.yml",
    text: step("        working-directory: web\n"),
  },
  {
    name: "a composite action",
    path: ".github/actions/g/action.yml",
    text: `runs:\n  using: composite\n  steps:\n    - shell: bash\n      run: ${CALL}\n      working-directory: web\n`,
  },
  {
    name: "an Azure step",
    path: "azure-pipelines.yml",
    text: `steps:\n  - script: ${CALL}\n    workingDirectory: $(Build.SourcesDirectory)/web\n`,
  },
  {
    name: "a CircleCI job",
    path: ".circleci/config.yml",
    text: circle("    working_directory: web\n", ""),
  },
  {
    name: "a CircleCI step",
    path: ".circleci/config.yml",
    text: circle("", "          working_directory: web\n"),
  },
  {
    name: "a Taskfile",
    path: "Taskfile.yml",
    text: `version: "3"\ntasks:\n  a:\n    dir: web\n    cmds:\n      - ${CALL}\n`,
  },
  {
    name: "a lefthook command",
    path: "lefthook.yml",
    text: `pre-commit:\n  commands:\n    a:\n      root: web\n      run: ${CALL}\n`,
  },
  {
    name: "a VS Code task",
    path: ".vscode/tasks.json",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: VS Code fills it.
    text: task({ options: { cwd: "${workspaceFolder}/web" } }),
  },
  {
    name: "an Nx target",
    path: "web/project.json",
    text: `{"targets":{"a":{"options":{"command":"${CALL}","cwd":"web"}}}}\n`,
  },
  { name: "a mise task", path: "mise.toml", text: `[tasks.a]\ndir = "web"\nrun = "${CALL}"\n` },
  { name: "a mise file", path: "web/mise.toml", text: `[tasks.a]\nrun = "${CALL}"\n` },
  { name: "a mise folder", path: "web/.mise/config.toml", text: `[tasks.a]\nrun = "${CALL}"\n` },
  {
    name: "a pyproject file",
    path: "web/pyproject.toml",
    text: `[tool.poe.tasks]\na = { cmd = "${CALL}" }\n`,
  },
  { name: "a Rakefile", path: "web/Rakefile", text: `sh "${CALL}"\n` },
  { name: "a lint-staged file", path: "web/.lintstagedrc.json", text: `{"*.yaml":"${CALL}"}\n` },
];

/** The files whose call may start in `web/` or in another folder. */
export const OPEN_FOLDER_FILES: readonly CallingFile[] = [
  { name: "a Python chdir", path: "b.py", text: `os.chdir("web")\nos.system("${CALL}")\n` },
  { name: "a computed cwd", path: "b.py", text: `subprocess.run(${LIST}, cwd=ROOT / "web")\n` },
  { name: "options in a name", path: "b.mjs", text: `const o = { cwd: d };\nrun("${CALL}", o);\n` },
  {
    name: "a Jenkins dir",
    path: "Jenkinsfile",
    text: `node { dir('web') { sh '${CALL}' } }\n`,
  },
  {
    name: "a Compose service",
    path: "compose.yml",
    text: `services:\n  a:\n    image: x\n    working_dir: /app/web\n    command: ${CALL}\n`,
  },
  { name: "a program of the package", path: "web/scripts/b.py", text: `subprocess.run(${LIST})\n` },
  { name: "a script of the package", path: "web/scripts/b.sh", text: `${CALL}\n` },
  { name: "docker compose run", path: "b.sh", text: `docker compose run web ${CALL}\n` },
  {
    name: "docker compose exec",
    path: "b.py",
    text: 'os.system("docker compose exec web pnpm gen -it")\n',
  },
  { name: "docker run", path: "b.mjs", text: `execSync("docker run img ${CALL}");\n` },
];

const lines = (words: readonly string[], end: string): string =>
  `[\n${words.map((word) => `  ${word},\n`).join("")}]${end}`;
const NPM = ['"run"', '"gen"', '"--"'];

/** The files whose words are under a condition, joined, or after text that is easy to misread. */
export const HIDDEN_WORD_FILES: readonly CallingFile[] = [
  { name: "nix develop", path: "mise.toml", text: `[tasks.a]\nrun = "nix develop -c ${CALL}"\n` },
  {
    name: "a flag under a condition",
    path: "b.mjs",
    text: 'spawnSync("npm", ["run", "gen", "--", ...(immutable ? ["-it"] : [])], o);\n',
  },
  {
    name: "a flag under a condition, over lines",
    path: "b.mjs",
    text: `spawnSync("npm", ${lines([...NPM, '...(immutable ? ["-it"] : [])'], ", o);")}\n`,
  },
  {
    name: "a flag under a condition in Python",
    path: "b.py",
    text: 'subprocess.run(["npm", "run", "gen", "--", *(["-it"] if immutable else [])])\n',
  },
  {
    name: "a list joined to a list",
    path: "b.py",
    text: 'subprocess.run(["npm", "run", "gen", "--"] + (["-it"] if immutable else []))\n',
  },
  {
    name: "joined lines",
    path: "b.mjs",
    text: `execSync(${lines(['"npm run gen --"', '"-it"'], '.join(" "), o);')}\n`,
  },
  {
    name: "joined words",
    path: "b.mjs",
    text: `execSync(${lines(['"npm"', ...NPM, '"-it"'], '.join(" "), o);')}\n`,
  },
  {
    name: "filtered words",
    path: "b.mjs",
    text: `spawnSync("npm", ${lines([...NPM, 'immutable && "-it"'], ".filter(Boolean), o);")}\n`,
  },
  {
    name: "filtered words in a name",
    path: "b.mjs",
    text: `const args = ${lines([...NPM, '"-it"'], ".filter(Boolean);")}\nspawnSync("npm", args);\n`,
  },
  {
    name: "words after a regular expression that is returned",
    path: "b.mjs",
    text: `const f = (x) => {\n  return /['"\`]/.test(x);\n};\nspawnSync("npm", ${lines([...NPM, '"-it"'], ");")}\n`,
  },
  {
    name: "words after a class with a comment sign",
    path: "b.mjs",
    text: `const f = (x) => {\n  return /[/*]x/.test(x);\n};\nspawnSync("npm", ${lines([...NPM, '"-it"'], ");")}\n`,
  },
  {
    name: "words after a media type in JSX",
    path: "b.jsx",
    text: `const a = <p>Drop image/* here</p>;\nspawnSync("npm", ${lines([...NPM, '"-it"'], ");")}\n`,
  },
  {
    name: "words after a backtick in JSX",
    path: "b.jsx",
    text: `const a = <p>Press the \` key</p>;\nspawnSync("npm", ${lines([...NPM, '"-it"'], ");")}\nconst b = \`x\`;\n`,
  },
  {
    name: "words after a raw string of Go",
    path: "b.go",
    text: `const root = \`C:\\\`\nvar c = exec.Command("npm",\n  "run",\n  "gen",\n  "--",\n  "-it",\n)\n`,
  },
];

/** Texts that give no old flag to a script `api` or `gen`. */
export const OTHER_COMMAND_FILES: readonly CallingFile[] = [
  { name: "kubectl exec", path: "x.sh", text: 'kubectl -n "$NS" exec api -it -- sh\n' },
  {
    name: "kubectl in a document",
    path: "a.md",
    text: "```sh\nkubectl -n $NS exec api -it\n```\n",
  },
  {
    name: "kubectl in Python",
    path: "b.py",
    text: 'os.system(f"kubectl -n {ns} exec api -it -- sh")\n',
  },
  { name: "docker compose exec", path: "x.sh", text: 'docker compose -f "$F" exec api -it psql\n' },
  {
    name: "two commands in a list",
    path: "b.mjs",
    text: 'const c = ["pnpm gen", "docker exec -it db psql"];\n',
  },
  { name: "a comment at the end", path: "x.sh", text: "pnpm gen # docker exec -it db psql\n" },
];

/** The calls that a reader reads and that give no old flag to the root's `gen`. */
const READ_CALLS: Readonly<Record<string, string>> = {
  "another script": 'execSync("pnpm lint gen -it", o);',
  "a program that prints": 'execSync("echo gen -it", o);',
  "words of another script": 'spawnSync("pnpm", ["lint", "gen", "-it"], o);',
};
/** The calls of `gen` that no reader reads: a string that the program runs later. */
const LATER_CALLS: Readonly<Record<string, string>> = {
  "a list": 'for (const c of ["pnpm gen -it"]) execSync(c, o);',
  "a name": 'const c = "pnpm gen -it"; execSync(c, o);',
  "a key": 'const t = { a: "echo gen -it", b: "pnpm gen -it" }; execSync(t.b, o);',
};

/** Files that write a read call and an unread one on one line, in both orders. */
export const ONE_LINE_FILES: readonly CallingFile[] = Object.entries(READ_CALLS).flatMap(
  ([read, first]) =>
    Object.entries(LATER_CALLS).flatMap(([later, second]) => [
      { name: `${read}, then ${later}`, path: "b.mjs", text: `${first} ${second}\n` },
      { name: `${later}, then ${read}`, path: "b.mjs", text: `${second} ${first}\n` },
    ]),
);

/** The files whose commands start in the folder of another line, which the tool only guesses. */
export const GUESSED_FOLDER_FILES: readonly CallingFile[] = [
  {
    name: "a GitLab script",
    path: ".gitlab-ci.yml",
    text: `a:\n  script:\n    - cd web\n    - ${CALL}\n`,
  },
  {
    name: "a GitLab before_script",
    path: ".gitlab-ci.yml",
    text: `a:\n  before_script:\n    - cd web\n  script:\n    - ${CALL}\n`,
  },
  {
    name: "an AWS buildspec",
    path: "buildspec.yml",
    text: `version: 0.2\nphases:\n  build:\n    commands:\n      - cd web\n      - ${CALL}\n`,
  },
  {
    name: "a Drone step",
    path: ".drone.yml",
    text: `kind: pipeline\nsteps:\n  - name: a\n    commands:\n      - cd web\n      - ${CALL}\n`,
  },
  {
    name: "a Travis script",
    path: ".travis.yml",
    text: `before_script: cd web\nscript:\n  - ${CALL}\n`,
  },
  {
    name: "a justfile setting",
    path: "justfile",
    text: `set working-directory := "web"\n\na:\n  ${CALL}\n`,
  },
  {
    name: "a make recipe in one shell",
    path: "Makefile",
    text: `.ONESHELL:\na:\n\tcd web\n\t${CALL}\n`,
  },
  {
    name: "a checkout with a path",
    path: ".github/workflows/a.yml",
    text: `on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - uses: actions/checkout@v6\n        with: { path: src }\n      - run: cd src/web\n      - run: ${CALL}\n`,
  },
];
