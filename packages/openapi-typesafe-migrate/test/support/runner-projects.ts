import { picker } from "./shell-grammar.js";

/**
 * Seeded projects for the differential fuzz of the call graph (runner-fuzz.test.ts): a chain of
 * bodies, where the first runs the generator and each next one calls the body before it. A body
 * is a package.json script, a shell file or a just recipe, and `ci.sh` calls the last one. The
 * `wrapper` kind writes what wrappers of a generator do: variables that hold several words, an
 * option a file takes for itself, a function that runs its words, a file that runs itself. The
 * real npm and just decide what the generator gets (runner-oracle.ts).
 */

export type RunnerKind = "manifest" | "wrapper" | "just" | "import";

export const RUNNER_KINDS: readonly RunnerKind[] = ["manifest", "wrapper", "just", "import"];

/** The files of a project; `ci.sh` starts it. */
export type RunnerProject = Readonly<Record<string, string>>;

type Random = ReturnType<typeof picker>;
type BodyKind = "script" | "file" | "recipe";

interface Body {
  readonly kind: BodyKind;
  readonly name: string;
}

/** The parts of a project as they are written. */
interface Draft {
  readonly random: Random;
  readonly pool: WordPool;
  readonly bodies: Body[];
  readonly scripts: Record<string, string>;
  readonly files: Record<string, string>;
  readonly recipes: string[];
  readonly isPositional: boolean;
}

const BODY_KINDS: Readonly<Record<RunnerKind, readonly BodyKind[]>> = {
  manifest: ["script", "script", "file"],
  wrapper: ["file", "file", "script"],
  just: ["recipe", "recipe", "script", "file"],
  import: ["recipe", "recipe", "file"],
};
const MAX_CALLS = 3;
const GENERATOR = "npx openapi-typescript a.yaml";
/** The words `ci.sh` passes: old flags alone, between other words, and inside one word. */
const CALLER_WORDS = [
  "-it",
  "x",
  "--enum",
  "x -it",
  "x y -it",
  "",
  "a -it b",
  "'-it --enum'",
  "''",
];
const SCRIPT_WORDS = ["", "", "", "x", "--enum", "-it", "x -it"];
const SHELL_READS = [
  '"$@"',
  '"$1"',
  '"$2"',
  `"\${@:2}"`,
  `"\${@: -1}"`,
  `\${1+"$@"}`,
  "$1",
  "$@",
  'x "$@"',
  '"$2" "$1"',
  '"$q"',
];
const SHELL_STARTS = [
  "",
  "",
  "",
  "shift; ",
  'q="$1"; ',
  'if [ "$1" = x ]; then shift; fi; ',
  'set -- "$2" "$1"; ',
];
/** The words a project of a kind is written with. */
interface WordPool {
  readonly starts: readonly string[];
  readonly reads: readonly string[];
  readonly callerWords: readonly string[];
  /** What stands before a call. */
  readonly prefixes: readonly string[];
  /** The first lines of `ci.sh`. */
  readonly preludes: readonly string[];
  readonly maxBodies: number;
}

const PLAIN_POOL: WordPool = {
  starts: SHELL_STARTS,
  reads: SHELL_READS,
  callerWords: CALLER_WORDS,
  prefixes: [""],
  preludes: [""],
  maxBodies: 4,
};
const HELD_WORDS = ["b.yaml -it", "-it", "-it", "x --enum"];
/** A file that runs itself once more, with a flag of its own. */
const againWith = (flag: string): string =>
  `if [ -z "$D" ]; then export D=1; bash "$0" ${flag} "$@"; exit; fi; `;
const WRAPPER_POOL: WordPool = {
  starts: [
    "",
    '[ "$1" = -o ] && shift; ',
    '[ "$1" = -o ] && shift; ',
    'if [ "$1" = -o ]; then OUT="$2"; shift 2; fi; ',
    ...HELD_WORDS.map((words) => `F="${words}"; `),
    'F="x"; F+=" -it"; ',
    againWith("-it"),
    againWith("--enum"),
  ],
  reads: ['"$@"', '"$@"', '"$@"', '"$1"', `"\${@: -1}"`, "$F", '"$F"', '"$@" $F', '-o "$F" "$@"'],
  callerWords: ['-o "$E"', '-o "$E"', "-o $E", "$E", '"$E"', 'x "$E"', "--enum", "-it", ""],
  prefixes: ["", "", "run ", "env "],
  preludes: HELD_WORDS.map((words) => `E="${words}"\nrun() { "$@"; }\n`),
  maxBodies: 2,
};
const SCRIPT_CALLS = ["npm run", "npm run --silent", "npm"];
const RECIPE_CALLS = ["just", "just", "just v=-it", "just --set v x"];
const PARAMETERS = [[], ["a"], ["a", "*r"], ["*r"], ["+r"], ["a='-it'"], ["a=v"], ["b", "a=b"]];
const PARAMETER_NAME_RE = /[a-z]/;
const VARIABLE_VALUES = ["''", "'-it'", "'--enum'"];
const POSITIONAL_READS = ['"$@"', '"$1"', `"\${@:2}"`];
const POSITIONAL_SETTING = "set positional-arguments\n";

/** A call of a body with some words: `npm` alone is written with its `run`. */
function callOf({ random }: Draft, { kind, name }: Body, words: string): string {
  switch (kind) {
    case "file":
      return `bash ./${name}.sh ${words}`;
    case "recipe":
      return `${random.pick(RECIPE_CALLS)} ${name} ${words}`;
    case "script": {
      const start = random.pick(SCRIPT_CALLS);
      const end = random.chance(0.8) ? "-- " : "";
      return `${start === "npm" ? "npm run" : start} ${name} ${end}${words}`;
    }
  }
}

/** The command of a new body: the generator, or a call of the body before it. */
function innerCommand(draft: Draft, words: string): string {
  const before = draft.bodies.at(-1);
  return before === undefined ? `${GENERATOR} ${words}` : callOf(draft, before, words);
}

/** A second shell of a script, with the words after its own name. */
const inShell = (command: string): string => `sh -c '${command.replaceAll("'", "")}' _`;

function addScript(draft: Draft, name: string): void {
  const { random, scripts } = draft;
  scripts[name] = random.chance(0.2)
    ? inShell(innerCommand(draft, random.pick(['"$@"', '"$1"'])))
    : innerCommand(draft, random.pick(SCRIPT_WORDS)).trim();
}

function addFile(draft: Draft, name: string): void {
  const { random, pool, files } = draft;
  const start = random.pick(pool.starts);
  const read = random.pick(pool.reads);
  files[`${name}.sh`] = random.chance(0.15)
    ? `${start}bash -c "${innerCommand(draft, "$1").replaceAll('"', "")}"\n`
    : `${start}${innerCommand(draft, read)}\n`;
}

function addRecipe(draft: Draft, name: string): void {
  const { random, recipes, isPositional } = draft;
  const parameters = random.pick(PARAMETERS);
  const names = parameters.map((written) => PARAMETER_NAME_RE.exec(written)?.[0] ?? "");
  const reads = [
    ...names.flatMap((read) => [
      `{{${read}}}`,
      `{{${read}}}`,
      `"{{${read}}}"`,
      `{{quote(${read})}}`,
    ]),
    "{{v}}",
    ...(isPositional ? POSITIONAL_READS : []),
  ];
  const head = [name, ...parameters].join(" ");
  recipes.push(`${head}:\n    ${innerCommand(draft, random.pick(reads))}\n`);
}

const ADD_BODY = { script: addScript, file: addFile, recipe: addRecipe } as const;

/** The justfile, or the two files of one just module, with the settings in either of them. */
function justFiles({ random, recipes, isPositional }: Draft, kind: RunnerKind): RunnerProject {
  const variable = `v := ${random.pick(VARIABLE_VALUES)}\n`;
  const setting = isPositional ? POSITIONAL_SETTING : "";
  if (kind !== "import") {
    return { justfile: [setting + variable, ...recipes].join("\n") };
  }
  const isRootSetting = random.chance(0.5);
  const cut = Math.floor(recipes.length * (random.chance(0.5) ? 1 : 0));
  const root = [`import 'lib.just'\n${isRootSetting ? setting + variable : ""}`];
  const library = [isRootSetting ? "" : setting + variable];
  return {
    justfile: [...root, ...recipes.slice(0, cut)].join("\n"),
    "lib.just": [...library, ...recipes.slice(cut)].join("\n"),
  };
}

/** A number from 1 to `most`. */
const countUpTo = ({ pick }: Random, most: number): number =>
  pick(Array.from({ length: most }, (_, index) => index + 1));

function runnerProject(random: Random, kind: RunnerKind): RunnerProject {
  const isPositional = random.chance(0.35);
  const pool = kind === "wrapper" ? WRAPPER_POOL : PLAIN_POOL;
  const parts = { bodies: [], scripts: {}, files: {}, recipes: [] };
  const draft: Draft = { random, pool, ...parts, isPositional };
  for (let at = countUpTo(random, pool.maxBodies); at > 0; at -= 1) {
    const body = { kind: random.pick(BODY_KINDS[kind]), name: `b${draft.bodies.length}` };
    ADD_BODY[body.kind](draft, body.name);
    draft.bodies.push(body);
  }
  const top = draft.bodies.at(-1) as Body;
  const prelude = random.pick(pool.preludes);
  const calls = Array.from({ length: countUpTo(random, MAX_CALLS) }, () => {
    const body = random.chance(0.8) ? top : random.pick(draft.bodies);
    return `${random.pick(pool.prefixes)}${callOf(draft, body, random.pick(pool.callerWords))}`;
  });
  const manifest = { devDependencies: { "openapi-typescript": "^7" }, scripts: draft.scripts };
  return {
    ...draft.files,
    ...(draft.recipes.length > 0 ? justFiles(draft, kind) : {}),
    "package.json": `${JSON.stringify(manifest, null, 2)}\n`,
    "ci.sh": `${prelude}${calls.join("\n")}\n`,
  };
}

/** `count` projects of a kind from one seed. */
export function runnerProjects(kind: RunnerKind, seed: number, count: number): RunnerProject[] {
  const random = picker(seed);
  return Array.from({ length: count }, () => runnerProject(random, kind));
}
