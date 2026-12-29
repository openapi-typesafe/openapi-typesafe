import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of a package.json script that bun runs (docs/architecture/
 * migrate-call-graph.md, "Package managers"): its `npm run` is a `bun run`.
 */

const scripts = (b: string, name = "web"): string =>
  `${JSON.stringify({ name, devDependencies: { "openapi-typescript": "^7" }, scripts: { gen: "openapi-typescript a.yaml -o x.ts", b } }, null, 2)}\n`;

/** The word that bun hands on, as the migration writes it. */
const EDITED = { "package.json": '"b": "npm run gen --immutable"' };

const project = (
  name: string,
  files: Readonly<Record<string, string>>,
  callers: readonly string[],
  unchanged?: Readonly<Record<string, string>>,
): CallGraphCase => ({
  name,
  files,
  kept: callers.length === 0 ? [] : ["package.json"],
  callers,
  ...(unchanged === undefined ? {} : { unchanged }),
  fixedIn: 2,
});

export const BUN_SCRIPT_CASES: readonly CallGraphCase[] = [
  project(
    "bun hands the words of a call on through npm run",
    { "package.json": scripts("npm run gen"), "ci.sh": "bun run b -it\n" },
    ["ci.sh:1"],
  ),
  project(
    "an old flag that bun hands on and npm keeps is renamed",
    { "package.json": scripts("npm run gen -it"), "ci.sh": "bun run b\n" },
    [],
    EDITED,
  ),
  project(
    "a project that bun locks",
    { "package.json": scripts("npm run gen -it"), "bun.lock": "{}\n" },
    [],
    EDITED,
  ),
  project(
    "npm keeps the words of a call",
    { "package.json": scripts("npm run gen"), "ci.sh": "npm run b -- -it\n" },
    [],
  ),
  project(
    "bun hands on a new flag",
    { "package.json": scripts("npm run gen"), "ci.sh": "bun run b --enum\n" },
    [],
  ),
];
