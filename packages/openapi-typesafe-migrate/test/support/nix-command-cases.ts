import type { KeptCase, ProgramCase } from "./javascript-command-cases.js";

/** Nix files that give nix a script which starts the generator. */

const GEN = "npx openapi-typescript";
const HOLE = "$" + "{";
const script = (key: string, lines: string): string => `{\n  ${key} = ''\n    ${lines}\n  '';\n}\n`;

/** Commands that are renamed, with their flags. */
export const RENAMED_NIX: readonly ProgramCase[] = [
  ["a phase", script("buildPhase", `runHook preBuild\n    ${GEN} a.yaml -it`)],
  [
    "a hook with a path of nix",
    script("preBuild", `${GEN} ${HOLE}spec}/a.json \\\n      -o b.ts -it`),
  ],
  ["a script of devenv", script('scripts."gen".exec', `cd web\n    ${GEN} a.yaml -it`)],
  ["a hook on one line", `{ shellHook = ''${GEN} a.yaml -it''; }\n`],
  ["an escaped value of the shell", script("buildPhase", `${GEN} ''${HOLE}SPEC} -it`)],
  ["a script in a script", script("command", `x ${HOLE}f { exec = ''${GEN} a -it''; }}`)],
  [
    "texts beside it",
    `# it's ''\n/* '' */\n{ a = "x ${HOLE}b "c"} ''"; exec = ''${GEN} a -it''; }\n`,
  ],
  ["two quotes in the text", script("exec", `echo '''x'''\n    ${GEN} a.yaml -it`)],
];

/** Commands whose name stays with a step that names what blocks it. */
export const KEPT_NIX: readonly KeptCase[] = [
  [
    "a list of words",
    script("exec", `${GEN} ${HOLE}lib.escapeShellArgs args} -o b.ts`),
    `${HOLE}lib.escapeShellArgs args}`,
  ],
  ["a value at a flag place", script("exec", `${GEN} a.yaml ${HOLE}flags}`), `${HOLE}flags}`],
];

/** Texts that nix does not run for sure: they never change. */
export const UNCHANGED_NIX: readonly ProgramCase[] = [
  ["a package", "{ openapi-typescript = callPackage ./openapi-typescript { }; }\n"],
  ["a description", script("description", `${GEN} a.yaml -it`)],
  ["a comment", `# exec = ''${GEN} a.yaml -it'';\n{ }\n`],
  ["an open text", `{ exec = ''${GEN} a.yaml -it\n`],
  ["an open brace", `{ a = { exec = ''${GEN} a.yaml -it''; }\n`],
  ["a needless brace", `{ exec = ''${GEN} a.yaml -it''; } }\n`],
  ["an open comment", `{ exec = ''${GEN} a.yaml -it''; } /* x\n`],
];
