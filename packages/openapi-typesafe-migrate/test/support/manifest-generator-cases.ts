import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of a generator that a package.json script runs directly
 * (docs/architecture/migrate-call-graph.md, stage 2). The scripts of one manifest are one file,
 * so an old flag that a sure call in another script passes is renamed with the generator; any
 * other caller keeps the script's name, and every old flag of its callers with it.
 */

const manifest = (scripts: Readonly<Record<string, string>>): string =>
  `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts }, null, 2)}\n`;

const GEN = "openapi-typescript a.yaml";
/** The lines of the first, second and third scripts of `manifest` (above). */
const [FIRST, SECOND, THIRD] = ["package.json:6", "package.json:7", "package.json:8"] as const;
const KEPT = ["package.json"];

const stage2 = (
  name: string,
  files: CallGraphCase["files"],
  result: Pick<CallGraphCase, "kept" | "callers" | "unchanged">,
): CallGraphCase => ({ name, files, ...result, fixedIn: 2 });

/** A case of one manifest, whose texts after the migration hold `text`. */
const renamed = (name: string, scripts: Readonly<Record<string, string>>, text: string) =>
  stage2(
    name,
    { "package.json": manifest(scripts) },
    { kept: [], callers: [], unchanged: { "package.json": text } },
  );

/** A case of one manifest whose generator is kept, with a step at each place of `callers`. */
const kept = (
  name: string,
  scripts: Readonly<Record<string, string>>,
  callers: readonly string[],
): CallGraphCase => stage2(name, { "package.json": manifest(scripts) }, { kept: KEPT, callers });

const RENAMED_CASES: readonly CallGraphCase[] = [
  renamed(
    "a script passes an old flag to the generator of another script",
    { gen: GEN, ci: "npm run gen -- -it" },
    "npm run gen -- --immutable",
  ),
  renamed(
    "a chain of scripts passes an old flag on",
    { gen: GEN, m: "pnpm gen", ci: "pnpm m -it" },
    "pnpm m --immutable",
  ),
  renamed(
    "an old flag reaches the generators of two scripts",
    { a: GEN, b: GEN, m: "npm run a && pnpm b", ci: "pnpm m -it" },
    "pnpm m --immutable",
  ),
  renamed(
    "a script runs another after a cd to its own folder",
    { gen: GEN, ci: "cd . && npm run gen -- -it" },
    "npm run gen -- --immutable",
  ),
  renamed(
    "npm reads an old flag before its end of options itself",
    { gen: GEN, ci: "npm run gen -it" },
    "npm run gen -it",
  ),
  renamed(
    "a script passes the generator the value of its last option",
    { gen: `${GEN} -o`, ci: 'npm run gen -- "$OUT"' },
    String.raw`npm run gen -- \"$OUT\"`,
  ),
  renamed(
    "a runner runs the scripts of another pattern with an old flag",
    { gen: GEN, "lint:a": "eslint", ci: 'run-p "lint:* -- -it"' },
    'run-p \\"lint:* -- -it',
  ),
  renamed(
    "a script passes a word whose start is no flag through a task's placeholder",
    { gen: GEN, ci: 'run-s "gen -- -o out/{1}" --', top: "npm run ci -- x" },
    "npm run ci -- x",
  ),
];

const KEPT_CASES: readonly CallGraphCase[] = [
  stage2(
    "one of two callers passes words the tool cannot see",
    { "package.json": manifest({ gen: GEN, a: "npm run gen -- -it", b: "npm run gen -- $X" }) },
    { kept: [], callers: [THIRD], unchanged: { "package.json": "npm run gen -- --immutable" } },
  ),
  stage2(
    "a script passes an old flag to an sh -c text that forwards its words",
    { "package.json": manifest({ gen: `sh -c '${GEN} "$@"' sh`, ci: "npm run gen -- -it" }) },
    { kept: [], callers: [SECOND], unchanged: { "package.json": `sh -c '${GEN}` } },
  ),
  kept(
    "a script runs a name the shell expands with an old flag",
    { gen: GEN, ci: "S=gen; npm run $S -- -it" },
    [SECOND],
  ),
  kept(
    "a runner runs every script of a pattern with an old flag",
    { "types:a": GEN, ci: 'run-p "types:* -- -it"' },
    [SECOND],
  ),
  kept(
    "a script defines the package manager it calls",
    { gen: GEN, ci: "npm() { echo; }; npm run gen -- -it" },
    [SECOND],
  ),
  stage2(
    "a script that ends its options gets an old flag from another script",
    { "package.json": manifest({ gen: `${GEN} -o a.ts --`, ci: "npm run gen -- -it" }) },
    { kept: [], callers: [FIRST], unchanged: { "package.json": "npm run gen -- --immutable" } },
  ),
  kept(
    "a task's placeholder passes the runner's words on",
    { gen: GEN, ci: 'run-s "gen -- {@} -o x.ts" --', top: "npm run ci -- -it" },
    [SECOND, THIRD],
  ),
  stage2(
    "pnpm runs a name the shell expands in another package with an old flag",
    {
      "package.json": manifest({ ci: "pnpm --filter web run $S -it" }),
      "web/package.json": manifest({ gen: GEN }),
    },
    { kept: ["web/package.json"], callers: [FIRST] },
  ),
  stage2(
    "bun runs a file of the project with words the tool cannot see",
    { "package.json": manifest({ gen: GEN }), "ci.sh": 'bun run "$ROOT/src/index.ts" "$@"\n' },
    { kept: [], callers: [] },
  ),
  stage2(
    "a script and a shell file both pass an old flag to the generator of a script",
    {
      "package.json": manifest({ gen: GEN, ci: "npm run gen -- -it" }),
      "ci.sh": "npm run gen -- -it\n",
    },
    {
      kept: KEPT,
      callers: ["ci.sh:1", SECOND],
      unchanged: { "package.json": "npm run gen -- -it" },
    },
  ),
];

export const MANIFEST_GENERATOR_CASES: readonly CallGraphCase[] = [...RENAMED_CASES, ...KEPT_CASES];
