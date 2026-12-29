import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of a script that runs itself (docs/architecture/migrate-call-graph.md,
 * "Cycles"): a flag it adds there reaches its generator, and a cycle keeps the name.
 */

const MANIFEST = `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } }, null, 2)}\n`;
const GEN = 'npx openapi-typescript a.yaml "$@"';

/** A script whose first run starts it again by `again`, called by ci.sh with `flag`. */
const project = (name: string, again: string, flag: string, kept: readonly string[]) => ({
  name: `${name} (${again})`,
  files: {
    "package.json": MANIFEST,
    "gen.sh": `if [ -z "$D" ]; then\n  export D=1\n  ${again}\nelse\n  ${GEN}\nfi\n`,
    "ci.sh": `bash gen.sh ${flag}\n`,
  },
  kept: kept.length === 0 ? [] : ["gen.sh"],
  callers: kept,
  fixedIn: 2 as const,
});

export const OWN_RUN_CASES: readonly CallGraphCase[] = [
  project("a script that runs itself", 'bash "$0" -it "$@"', "--enum", ["gen.sh:3"]),
  project("a script that runs itself by its name", 'D=1 ./gen.sh "$@" -it', "--enum", ["gen.sh:3"]),
  project("a script that runs itself by its path", 'exec "$(dirname "$0")/gen.sh" -it', "", [
    "gen.sh:3",
  ]),
  project("a sourced name", 'bash "$BASH_SOURCE" -it', "", ["gen.sh:3"]),
  project("a wrapper runs it again", 'sudo -E "$0" -it "$@"', "", ["gen.sh:3"]),
  project("a cycle with no old flag", 'bash "$0" --enum "$@"', "--enum", []),
  project("a script that prints its name", 'echo "$0" -it', "--enum", []),
  project("a script that copies itself", 'cp "$0" "$OUT"', "--enum", []),
  project("an old flag through a cycle", 'exec bash "$0" "$@"', "-it", ["ci.sh:1"]),
];
