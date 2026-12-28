import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of just recipes in the call graph (docs/architecture/
 * migrate-call-graph.md, stage 2): what a call of just gives the parameters and the variables
 * that a recipe reads, and what the justfile gives them itself.
 */

const manifest = (scripts?: Readonly<Record<string, string>>): string =>
  `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts }, null, 2)}\n`;

const FORWARD = 'npx openapi-typescript a.yaml "$@"\n';
const GENERATOR = "npx openapi-typescript a.yaml";
const JUST = ["justfile"];
const SCRIPT = ["gen.sh"];
const CI = ["ci.sh:1"];

/** A case of a justfile, with `ci.sh` and `gen.sh` where the case has them. */
const justCase = (
  name: string,
  justfile: string,
  { ci, ...result }: { ci?: string } & Pick<CallGraphCase, "kept" | "callers" | "unchanged">,
  more: CallGraphCase["files"] = {},
): CallGraphCase => ({
  name,
  files: {
    "package.json": manifest(),
    justfile,
    ...(justfile.includes("gen.sh") ? { "gen.sh": FORWARD } : {}),
    ...(ci === undefined ? {} : { "ci.sh": `${ci}\n` }),
    ...more,
  },
  ...result,
  fixedIn: 2,
  isBuilt: true,
});

const POSITIONAL = `set positional-arguments\ngen *a:\n    ${GENERATOR} "$@"\n`;
const DIRECT = `gen *f:\n    ${GENERATOR} {{f}}\n`;

/** How a recipe reads the words of a call. */
const READ_CASES: readonly CallGraphCase[] = [
  justCase("a recipe reads its positional arguments", POSITIONAL, {
    ci: "just gen -it",
    kept: JUST,
    callers: CI,
  }),
  justCase("a recipe with positional arguments that nothing calls", POSITIONAL, {
    kept: [],
    callers: [],
  }),
  justCase(
    "a recipe reads no positional argument without the setting",
    `gen *a:\n    ${GENERATOR} "$@"\n`,
    { ci: "just gen -it", kept: [], callers: [] },
  ),
  justCase(
    "a recipe's positional attribute gives its shell the arguments",
    `[positional-arguments]\ngen *a:\n    ${GENERATOR} "$@"\n`,
    { ci: "just gen -it", kept: JUST, callers: CI },
  ),
  justCase(
    "a default that a recipe reads by position",
    `set positional-arguments\ngen f="-it":\n    ${GENERATOR} "$1"\n`,
    { kept: JUST, callers: ["justfile:2"] },
  ),
  justCase("an exported parameter the shell of a recipe reads", `gen $f:\n    ${GENERATOR} $f\n`, {
    ci: "just gen -it",
    kept: JUST,
    callers: CI,
  }),
  justCase("a quoted interpolation", "gen *f:\n    bash gen.sh '{{f}}'\n", {
    ci: "just gen -it",
    kept: SCRIPT,
    callers: CI,
  }),
  justCase(
    "a function of a shebang recipe reads the recipe's parameter",
    `gen *f:\n    #!/usr/bin/env bash\n    g() { bash gen.sh {{f}}; }\n    g\n`,
    { ci: "just gen -it", kept: SCRIPT, callers: CI },
  ),
  justCase(
    "a shell variable of a shebang recipe copies its parameter",
    `gen *f:\n    #!/usr/bin/env bash\n    x="{{f}}"\n    bash gen.sh $x\n`,
    { ci: "just gen -it", kept: SCRIPT, callers: CI },
  ),
  justCase(
    "a function of a shebang recipe is called with an old flag",
    `gen:\n    #!/usr/bin/env bash\n    g() { ${GENERATOR} "$@"; }\n    g -it\n`,
    { kept: [], callers: [], unchanged: { justfile: "g --immutable" } },
  ),
  justCase(
    "a call of one recipe does not keep the generator of another",
    `${DIRECT}other spec:\n    npx openapi-typescript {{spec}}\n`,
    {
      ci: "just gen -it",
      kept: JUST,
      callers: CI,
      unchanged: { justfile: "npx openapi-typesafe {{spec}}" },
    },
  ),
];

/** Which recipe and which name the words of a command line reach. */
const CALL_CASES: readonly CallGraphCase[] = [
  justCase("a second recipe takes the words after its name", `lint:\n    echo\n${DIRECT}`, {
    ci: "just lint gen -it",
    kept: JUST,
    callers: CI,
  }),
  justCase(
    "a variadic recipe takes the names of the recipes after it",
    `lint *a:\n    echo {{a}}\ngen *f:\n    bash gen.sh {{f}}\n`,
    { ci: "just lint gen -it", kept: [], callers: [] },
  ),
  justCase("an alias of a recipe", `alias g := gen\n${DIRECT}`, {
    ci: "just g -it",
    kept: JUST,
    callers: CI,
  }),
  justCase("a recipe name the shell computes", DIRECT, {
    ci: 'just "$R" -it',
    kept: JUST,
    callers: CI,
  }),
  justCase(
    "a name after a word the shell computes",
    "lint a:\n    echo\ngen *f:\n    bash gen.sh {{f}}\n",
    { ci: "just lint $X gen -it", kept: SCRIPT, callers: CI },
  ),
  justCase(
    "just with no recipe runs the first one",
    `f := ""\ngen:\n    bash gen.sh {{f}}\nother:\n    echo\n`,
    { ci: "just f=-it", kept: SCRIPT, callers: CI },
  ),
  justCase(
    "a recipe runs just by its own path",
    `${DIRECT}ci:\n    {{just_executable()}} gen -it\n`,
    { kept: JUST, callers: ["justfile:4"] },
  ),
  justCase("a function passes its word to just", DIRECT, {
    ci: 'r() { just gen "$1"; }\nr -it',
    kept: JUST,
    callers: ["ci.sh:2"],
  }),
  justCase(
    "a chain of package.json scripts to a recipe",
    DIRECT,
    { kept: ["justfile"], callers: ["package.json:7"] },
    { "package.json": manifest({ g: "just gen", ci: "npm run g -- -it" }) },
  ),
  justCase(
    "a recipe passes a spaced interpolation to an npm script",
    "t *f:\n    npm run gen -- {{ f }}\n",
    { ci: "just t -it", kept: ["package.json"], callers: CI },
    { "package.json": manifest({ gen: "openapi-typescript a.yaml" }) },
  ),
  justCase("a recipe that no justfile defines", `other:\n    ${GENERATOR}\n`, {
    ci: 'just gen "$T"',
    kept: [],
    callers: [],
  }),
];

/** What reaches a recipe through another one, a variable or a default. */
const VALUE_CASES: readonly CallGraphCase[] = [
  justCase("a dependency passes a literal", `${DIRECT}ci: (gen "-it")\n    echo\n`, {
    kept: JUST,
    callers: ["justfile:3"],
  }),
  justCase("a dependency passes a parameter on", `${DIRECT}ci *g: (gen g)\n`, {
    ci: "just ci -it",
    kept: JUST,
    callers: CI,
  }),
  justCase(
    "a dependency runs with the variables a call sets",
    'f := ""\ngen:\n    bash gen.sh {{f}}\nci: gen\n',
    { ci: "just f=-it ci", kept: SCRIPT, callers: CI },
  ),
  justCase(
    "just run again does not keep the variables a call sets",
    'f := ""\ngen:\n    bash gen.sh {{f}}\nci:\n    just gen\n',
    { ci: "just f=-it ci", kept: [], callers: [] },
  ),
  justCase(
    "a variable reads the one a call sets",
    'b := ""\nf := b + " --enum"\ngen:\n    bash gen.sh {{f}}\n',
    { ci: "just b=-it gen", kept: SCRIPT, callers: CI },
  ),
  justCase(
    "a default reads the variable a call sets",
    'b := ""\ngen f=b:\n    bash gen.sh {{f}}\n',
    { ci: "just b=-it gen", kept: SCRIPT, callers: CI },
  ),
  justCase(
    "a word given in place of a default that reads a variable",
    'b := ""\ngen f=b:\n    bash gen.sh {{f}}\n',
    { ci: "just b=-it gen x.ts", kept: [], callers: [] },
  ),
  justCase("a variable's own value reaches a script", 'f := "-it"\ngen:\n    bash gen.sh {{f}}\n', {
    kept: SCRIPT,
    callers: ["justfile:3"],
  }),
  justCase("a default reaches a script", 'gen f="-it":\n    bash gen.sh {{f}}\n', {
    kept: SCRIPT,
    callers: ["justfile:2"],
  }),
  justCase(
    "a value just computes reaches a script",
    'f := env("F")\ngen:\n    bash gen.sh {{f}}\n',
    { kept: [], callers: ["justfile:3"] },
  ),
  justCase(
    "a path just computes is no flag",
    'root := justfile_directory()\ngen:\n    bash gen.sh {{root}}/a.json {{ root / "b" }}\n',
    { kept: [], callers: [] },
  ),
  justCase(
    "a recipe of an imported file depends on one",
    `import 'ci.just'\n${DIRECT}`,
    { kept: JUST, callers: ["ci.just:1"] },
    { "ci.just": 'ci: (gen "-it")\n' },
  ),
];

export const JUST_GENERATOR_CASES: readonly CallGraphCase[] = [
  ...READ_CASES,
  ...CALL_CASES,
  ...VALUE_CASES,
];
