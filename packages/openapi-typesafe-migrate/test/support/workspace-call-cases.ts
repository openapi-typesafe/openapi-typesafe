import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of a call that names one package of the workspace (docs/architecture/
 * migrate-call-graph.md, "Package managers"): only that package's script gets its words.
 */

const manifest = (name: string): string =>
  `${JSON.stringify({ name, devDependencies: { "openapi-typescript": "^7" }, scripts: { gen: "openapi-typescript a.yaml -o x.ts" } }, null, 2)}\n`;

const ROOT = `${JSON.stringify({ name: "root", workspaces: ["packages/*"] }, null, 2)}\n`;
const FILES = {
  "package.json": ROOT,
  "packages/a/package.json": manifest("web"),
  "packages/b/package.json": manifest("@acme/api"),
  "packages/c/package.json": manifest("@acme/web"),
};
const A = "packages/a/package.json";
const B = "packages/b/package.json";
const C = "packages/c/package.json";

const selects = (name: string, call: string, kept: readonly string[]): CallGraphCase => ({
  name: `${name} (${call})`,
  files: { ...FILES, "ci.sh": `${call}\n` },
  kept,
  callers: kept.length === 0 ? [] : ["ci.sh:1"],
  fixedIn: 2,
});

export const WORKSPACE_CALL_CASES: readonly CallGraphCase[] = [
  selects("a pnpm filter of one name", "pnpm --filter web gen -it", [A]),
  selects("a pnpm filter with -r", "pnpm -r --filter=@acme/api run gen -it", [B]),
  selects("a pnpm filter of a name without its scope", "pnpm -F api gen -it", [B]),
  selects("a bun filter of one name", "bun --filter web gen -it", [A]),
  selects("two pnpm filters", "pnpm --filter web --filter @acme/api gen -it", [A, B]),
  selects("a yarn workspace", "yarn workspace @acme/web gen -it", [C]),
  selects("an npm workspace by name", "npm run gen -w @acme/web -- -it", [C]),
  selects("a filter of no package", "pnpm --filter other gen -it", []),
  selects("a glob filter", "pnpm --filter '@acme/*' gen -it", [A, B, C]),
  selects("a filter of dependencies", "pnpm --filter web... gen -it", [A, B, C]),
  selects("a filter that the run gives", 'pnpm --filter "$P" gen -it', [A, B, C]),
  selects("a filter that leaves a package out", "pnpm --filter '!web' gen -it", [A, B, C]),
];
