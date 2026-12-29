import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of just modules (docs/architecture/migrate-call-graph.md, "Just
 * front-end"): the files an `import` joins are one module, `mod` names another, and a call runs
 * the justfile of its folder or of its `-f`. The real just 1.60 gives the generator the old flag
 * in every case that keeps its name.
 */

const MANIFEST = `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } }, null, 2)}\n`;
const GEN_FILE = 'npx openapi-typescript a.yaml "$@"\n';
const RECIPE = "gen *a:\n    bash gen.sh {{a}}\n";
const OTHER = "gen *a:\n    @other {{a}}\n";

/** A project whose `gen.sh` gets an old flag through just, given by `callers`. */
const passed = (
  name: string,
  files: Readonly<Record<string, string>>,
  callers: readonly string[] = ["ci.sh:1"],
): CallGraphCase => ({
  name: `just: ${name}`,
  files: { "package.json": MANIFEST, "gen.sh": GEN_FILE, ...files },
  ...{ kept: ["gen.sh"], callers, fixedIn: 2 },
});

/** A project whose `gen.sh` gets no old flag. */
const clean = (name: string, files: Readonly<Record<string, string>>): CallGraphCase => ({
  ...passed(name, files, []),
  kept: [],
});

const IMPORT_CASES: readonly CallGraphCase[] = [
  passed("positional-arguments of the root reaches an imported recipe", {
    justfile: "set positional-arguments\nimport 'g.just'\n",
    "g.just": 'gen *a:\n    bash gen.sh "$@"\n',
    "ci.sh": "just gen -it\n",
  }),
  passed("positional-arguments of an import reaches a recipe of the root", {
    justfile: "import 'g.just'\ngen *a:\n    bash gen.sh \"$@\"\n",
    "g.just": "set positional-arguments\n",
    "ci.sh": "just gen -it\n",
  }),
  passed("a call sets a variable of an import that a recipe of the root reads", {
    justfile: "import 'g.just'\ngen:\n    bash gen.sh {{f}}\n",
    "g.just": "f := ''\n",
    "ci.sh": "just f=-it gen\n",
  }),
  passed(
    "a recipe of an import reads a variable of the root, named where it is set",
    {
      justfile: "f := '-it'\nimport 'g.just'\n",
      "g.just": "gen:\n    bash gen.sh {{f}}\n",
      "ci.sh": "just gen\n",
    },
    ["justfile:1"],
  ),
  passed(
    "a recipe of the root reads a variable of an import, named where it is set",
    {
      justfile: "import 'g.just'\ngen:\n    bash gen.sh {{f}}\n",
      "g.just": "# flags\nf := '-it'\n",
      "ci.sh": "just gen\n",
    },
    ["g.just:2"],
  ),
  passed("an alias of the root runs an imported recipe", {
    justfile: "alias g := gen\nimport 'g.just'\n",
    "g.just": RECIPE,
    "ci.sh": "just g -it\n",
  }),
  passed(
    "a variable of the root overrides the one of an import",
    {
      justfile: "set allow-duplicate-variables\nf := '-it'\nimport 'g.just'\n",
      "g.just": "f := ''\ngen:\n    bash gen.sh {{f}}\n",
      "ci.sh": "just gen\n",
    },
    ["justfile:2"],
  ),
  {
    name: "just: the generator of a variable of an import and its old flag in the root",
    files: {
      "package.json": MANIFEST,
      justfile: "import 'g.just'\ntypes:\n    {{gen}} a.yaml -it\n",
      "g.just": "gen := 'npx openapi-typescript'\n",
    },
    ...{ kept: [], callers: [], fixedIn: 2 },
    unchanged: { justfile: "{{gen}} a.yaml --immutable", "g.just": "npx openapi-typesafe" },
  },
  {
    name: "just: a recipe of an imported file runs the generator itself",
    files: {
      "package.json": MANIFEST,
      justfile: "import '.just/gen.just'\n",
      ".just/gen.just": "gen:\n    @npx openapi-typescript a.yaml -it\n",
    },
    ...{ kept: [], callers: [], fixedIn: 2 },
    unchanged: { ".just/gen.just": "@npx openapi-typesafe a.yaml --immutable" },
  },
  clean("two roots that import one file run their own recipes", {
    "a/justfile": "import '../common.just'\ngen *a:\n    bash ../gen.sh {{a}}\n",
    "b/justfile": `import '../common.just'\n${OTHER}`,
    "common.just": "x:\n    echo\n",
    "one.sh": "cd a\njust gen\n",
    "ci.sh": "cd b\njust gen -it\n",
  }),
];

const MODULE_CASES: readonly CallGraphCase[] = [
  ["a space", "just ci gen -it\n", "mod ci\nx:\n    echo\n"],
  ["a double colon", "just ci::gen -it\n", "mod ci\nx:\n    echo\n"],
  ["another recipe before it", "just x ci gen -it\n", "mod ci\nx:\n    echo\n"],
  ["an alias", "just g -it\n", "mod ci\nalias g := ci::gen\n"],
].flatMap(([how = "", line = "", justfile = ""]) => [
  passed(`a call names a module by ${how}`, { justfile, "ci.just": RECIPE, "ci.sh": line }),
]);

const FOLDER_CASES: readonly CallGraphCase[] = [
  passed("a module in a folder", {
    justfile: "mod ci\n",
    "ci/justfile": "gen *a:\n    bash ../gen.sh {{a}}\n",
    "ci.sh": "just ci gen -it\n",
  }),
  clean("a call runs the justfile of its own folder", {
    "a/justfile": "gen *a:\n    bash ../gen.sh {{a}}\n",
    "tools/justfile": OTHER,
    "one.sh": "cd a && just gen\n",
    "ci.sh": "cd tools && just gen -it\n",
  }),
  clean("a call runs the justfile of its -f", {
    "a/justfile": "gen *a:\n    bash ../gen.sh {{a}}\n",
    "b/justfile": OTHER,
    "ci.sh": "just -f a/justfile gen\njust --justfile b/justfile gen -it\n",
  }),
  clean("a call names the folder of a recipe", {
    "a/justfile": "gen *a:\n    bash ../gen.sh {{a}}\n",
    "b/justfile": OTHER,
    "ci.sh": "just b/gen -it\n",
  }),
  passed("a folder with no justfile of its own runs the one above", {
    justfile: RECIPE,
    "web/x.txt": "x\n",
    "ci.sh": "(cd web && just gen -it)\n",
  }),
  passed("a call in a folder the tool does not see runs any justfile", {
    "a/justfile": "gen *a:\n    bash ../gen.sh {{a}}\n",
    "b/justfile": OTHER,
    "ci.sh": 'cd "$D" && just gen -it\n',
  }),
];

const COMMAND_CASES: readonly CallGraphCase[] = [
  passed(
    "a function passes every word of just on",
    {
      justfile: RECIPE,
      "ci.sh": 'j() { just "$@"; }\nj gen -it\n',
    },
    ["ci.sh:2"],
  ),
  passed("an option with a value stands before the recipe", {
    justfile: RECIPE,
    "ci.sh": "just --dump-format json gen -it\n",
  }),
  passed(
    "the default of a parameter holds an old flag",
    { justfile: "f := '-it'\n\ngen a=f:\n    bash gen.sh {{a}}\n", "ci.sh": "just gen\n" },
    ["justfile:1"],
  ),
  passed(
    "a dependency gets a variable that holds an old flag",
    { justfile: `f := '-it'\n\nall: (gen f)\n${RECIPE}`, "ci.sh": "just all\n" },
    ["justfile:1"],
  ),
];

export const JUST_MODULE_CASES: readonly CallGraphCase[] = [
  ...IMPORT_CASES,
  ...MODULE_CASES,
  ...FOLDER_CASES,
  ...COMMAND_CASES,
];
