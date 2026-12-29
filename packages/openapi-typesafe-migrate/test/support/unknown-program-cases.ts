import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * Commands whose program, or a part of whose words, the tool does not model, with an old flag for
 * what the project defines (docs/architecture/migrate-call-graph.md, stage 3): the generator is
 * renamed, and the call has a step. The clean ones hold an old flag that is not the callee's.
 */

const SCRIPT =
  '{"devDependencies":{"openapi-typescript":"^7"},"scripts":{"gen":"openapi-typescript a.yaml"}}\n';
const PLAIN = '{"devDependencies":{"openapi-typescript":"^7"}}\n';
const GENERATOR = "npx openapi-typescript a.yaml";
/** A braced expansion, written so that no template reads it. */
const braced = (body: string): string => ["$", "{", body, "}"].join("");
const PM = braced("PM:-pnpm");
const ALL = `"${braced("a[@]")}"`;

type Files = Readonly<Record<string, string>>;

/** A case whose generator is renamed, with a step at each of `callers`. */
const stepped = (name: string, files: Files, callers: readonly string[]): CallGraphCase => ({
  ...{ name: `an unknown program: ${name}`, kept: [], callers, fixedIn: 3 },
  files: { "package.json": SCRIPT, ...files },
});
const script = (name: string, text: string, line: number): CallGraphCase =>
  stepped(name, { "ci.sh": text }, [`ci.sh:${line}`]);
const just = (name: string, files: Files, callers: readonly string[]): CallGraphCase =>
  stepped(name, { "package.json": PLAIN, ...files }, callers);

const SHELL_CASES: readonly CallGraphCase[] = [
  script("a manager with a default", `PM=${PM}\n$PM gen -it\n`, 2),
  script("a manager with a default, on one line", `PM=${PM}; $PM gen -it\n`, 1),
  script(
    "a manager that an if chooses",
    "if test -f yarn.lock; then PM=yarn; else PM=npm; fi\n$PM run gen -- -it\n",
    2,
  ),
  script("a runner in a parameter", '"$1" gen -it\n', 1),
  script("a runner the shell finds", "$(command -v pnpm) gen -it\n", 1),
  script("an array over lines", `a=(\n  pnpm\n  gen -it\n)\n${ALL}\n`, 1),
  script("an array of a runner's own words", `a=(run gen -- -it)\nnpm ${ALL}\n`, 1),
  script("an array of the words after the manager", `a=(gen -it)\npnpm ${ALL}\n`, 1),
  stepped("a manager in a batch file", { "ci.bat": "%PM% gen -it\r\n" }, ["ci.bat:1"]),
  stepped("a script that cmd continues", { "ci.cmd": "call npm run gen -- ^\r\n  -it\r\n" }, [
    "ci.cmd:1",
  ]),
  stepped("a template of a manager", { "a.tmpl": "{{ .pm }} gen -it\n" }, ["a.tmpl:1"]),
];

/** The graph reads these words as a command, so the call keeps the name with its step. */
const KEPT_CASES: readonly CallGraphCase[] = [
  script("an array of a whole command", `a=(pnpm gen -it)\n${ALL}\n`, 1),
  script("a command in a variable", 'CMD="pnpm gen -it"\n$CMD\n', 1),
].map((one) => ({ ...one, kept: ["package.json"] }));

const FORWARD = `${GENERATOR} "$@"\n`;
const JUST_CASES: readonly CallGraphCase[] = [
  just(
    "a variable of a just module",
    {
      justfile: "mod ci\nx:\n    echo\n",
      "ci.just": `f := "--enum"\ngen:\n    ${GENERATOR} {{f}}\n`,
      "ci.sh": "just ci::f=-it ci::gen\n",
    },
    ["ci.sh:1"],
  ),
  just(
    "a variable of a just module, in a script",
    {
      justfile: "mod ci\nx:\n    echo\n",
      "ci.just": `f := "--enum"\ngen:\n    bash gen.sh {{f}}\n`,
      "gen.sh": FORWARD,
      "ci.sh": "just ci::f=-it ci::gen\n",
    },
    ["ci.sh:1"],
  ),
];

/**
 * The recipe of each writes the generator itself and reads a hole, which keeps the name with a
 * step there; the script it runs instead is renamed, and the call has the step.
 */
const RECIPE_CASES: readonly CallGraphCase[] = [
  [
    "a just option with its value",
    '[arg("a", long="types")]\n',
    "a",
    { "ci.sh": "just gen --types=-it\n" },
    "ci.sh:1",
  ],
  [
    "a just option before its value",
    '[arg("a", long="types")]\n',
    "a",
    { "ci.sh": "just gen --types -it\n" },
    "ci.sh:1",
  ],
  ["just in a variable", "", "*a", { "ci.sh": "$JUST gen -it\n" }, "ci.sh:1"],
].map(([name, before, parameter, files, at]) =>
  just(
    name as string,
    {
      justfile: `${before}gen ${parameter}:\n    bash gen.sh {{a}}\n`,
      "gen.sh": FORWARD,
      ...(files as Files),
    },
    [at as string],
  ),
);

/**
 * just reads a header on inside parentheses and after a mark, so the graph does too and keeps the
 * name; a value joined over lines is one it does not know.
 */
const HEADERS_OVER_LINES: readonly CallGraphCase[] = [
  ["a dependency over lines", 'ci: (gen\n    "-it")\n'],
  ["a dependency after a mark", 'ci: (gen \\\n    "-it")\n'],
  ["a default for a dependency after a mark", "ci a='-it': \\\n    (gen a)\n"],
  ["a default for a dependency in a group", "ci a='-it': (gen \\\n    a)\n"],
  ["a joined argument over lines", "ci a='-it' b='': (gen a +\n    b)\n"],
  ["a default over lines", "ci a=('-' +\n    'it'): (gen a)\n"],
].map(([name = "", header = ""]) => ({
  ...just(
    name,
    {
      justfile: `gen *a:\n    bash gen.sh {{a}}\n${header}`,
      "gen.sh": FORWARD,
      "ci.sh": "just ci\n",
    },
    ["justfile:3"],
  ),
  kept: header.includes("+") ? [] : ["gen.sh"],
}));

const SCRIPT_AND_RECIPE = just(
  "a dependency on a recipe with a script's name",
  {
    "package.json": SCRIPT,
    justfile: "gen a b:\n    npm run gen -- {{a}}\nci: (gen 'y' '-it')\n",
  },
  [],
);

const DEFAULT_AND_DEPENDENCY = just(
  "a dependency after a default, whose flag the recipe drops",
  {
    justfile: `[positional-arguments]\ngen a b:\n    ${FORWARD.trim().replace("@", "{@:3}")}\nci a='-it': (gen 'x' '-it')\n`,
  },
  [],
);

/** The graph reads a computed name in a recipe as a call it cannot see, so the script keeps it. */
const COMPUTED_JUST: CallGraphCase = {
  ...just(
    "the just that runs",
    {
      justfile: "ci:\n    {{just_executable()}} gen -it\ngen *a:\n    bash gen.sh {{a}}\n",
      "gen.sh": FORWARD,
    },
    ["justfile:2"],
  ),
  kept: ["gen.sh"],
};

const clean = (name: string, text: string): CallGraphCase => ({
  ...{ name: `an unknown program: ${name}`, kept: [], callers: [], fixedIn: 0 },
  files: { "package.json": SCRIPT, "ci.sh": text },
});

const CLEAN_CASES: readonly CallGraphCase[] = [
  clean("a flag before the name", "docker run -it $IMAGE gen\n"),
  clean("a flag the generator still has", "$PM gen --enum\n"),
  clean("a flag of the next command", "$PM gen && docker run -it x\n"),
  clean("a name inside a longer one", "$PM gen-all -it\n"),
  clean("a comment", "# $PM gen -it\n"),
];

export const UNKNOWN_PROGRAM_CASES: readonly CallGraphCase[] = [
  ...SHELL_CASES,
  ...KEPT_CASES,
  ...JUST_CASES,
  ...RECIPE_CASES,
  COMPUTED_JUST,
  ...HEADERS_OVER_LINES,
  SCRIPT_AND_RECIPE,
  DEFAULT_AND_DEPENDENCY,
  ...CLEAN_CASES,
];
