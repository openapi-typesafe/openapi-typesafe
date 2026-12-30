/** Files of JavaScript that start the generator, and strings beside them that start nothing. */

/** A name and the file. */
export type ProgramCase = readonly [name: string, text: string];

/** A case whose name is kept, with what its step says blocks it. */
export type KeptCase = readonly [name: string, text: string, blockedBy: string];

const HOLE = "$" + "{";
const FUNCTIONS = "exec, execFileSync, execSync, spawnSync";
const ESM = `import { ${FUNCTIONS} } from "node:child_process";\n`;
const SPEC = 'const spec = "a b.yaml";\nconst out = "b.ts";\n';
const GEN = "npx openapi-typescript";

/** Commands that are renamed, with their flags; node runs each before and after. */
export const RENAMED_JAVASCRIPT: readonly ProgramCase[] = [
  [
    "a value that ends an option",
    `${ESM}const out = "b.ts";\nspawnSync("npx", ["openapi-typescript", "a.yaml", \`--output=${HOLE}out}\`, "-it"]);\n`,
  ],
  [
    "a program with its Windows name",
    `${ESM}spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["openapi-typescript", "a.yaml", "-it"]);\n`,
  ],
  ["a line", `${ESM}execSync("${GEN} a.yaml -o b.ts -it");\n`],
  ["a line with escapes", `${ESM}execSync("${GEN} \\"a b.yaml\\" -it");\n`],
  ["a line in single quotes", `${ESM}execSync('${GEN} "a b.yaml" -it');\n`],
  ["a template", `${ESM}${SPEC}execSync(\`${GEN} "${HOLE}spec}" -o ${HOLE}out} -it\`);\n`],
  ["a template over lines", `${ESM}${SPEC}execSync(\`${GEN} \\\n  ${HOLE}out} -it\n\`);\n`],
  [
    "a template in a template",
    `${ESM}${SPEC}execSync(\`${GEN} ${HOLE}[out].map((o) => \`x/${HOLE}o}\`)[0]} -it\`);\n`,
  ],
  ["joined strings", `${ESM}${SPEC}execSync("${GEN} " + out + " -o " + out +\n  " -it");\n`],
  [
    "a program and its words",
    `${ESM}${SPEC}spawnSync("npx", [\n  "openapi-typescript", // it's\n  spec, "-it"]);\n`,
  ],
  [
    "words that a shell joins",
    `${ESM}${SPEC}spawnSync("npx", ["openapi-typescript", out, "-it"], { shell: true });\n`,
  ],
  [
    "a program in a folder",
    `${ESM}execFileSync("node_modules/.bin/openapi-typescript", ["-it"]);\n`,
  ],
  ["a later command", `${ESM}execSync("echo a && ${GEN} a.yaml -it > /dev/null");\n`],
  ["a namespace", `import * as cp from "child_process";\ncp.execSync("${GEN} a.yaml -it");\n`],
  ["a default import", `import cp from "child_process";\ncp.execSync("${GEN} a.yaml");\n`],
  ["a name of its own", `import { execSync as sh } from "child_process";\nsh("${GEN} a.yaml");\n`],
  [
    "a promise",
    `import { promisify } from "node:util";\n${ESM}const run = promisify(exec);\nawait run("${GEN} a.yaml -it");\n`,
  ],
  [
    "a path of its parts",
    `import { join } from "node:path";\n${ESM}execSync(\`${GEN} ${HOLE}join(process.cwd().slice(0, 1), "a.yaml")}\`);\n`,
  ],
  [
    "a path of the module",
    `import path from "node:path";\n${ESM}execSync(\`${GEN} -it ${HOLE}path.posix.join("x", "a.yaml")}\`);\n`,
  ],
  ["a word with a quote", `${ESM}spawnSync("npx", ["openapi-typescript", "it's $x", "-it"]);\n`],
];

/** Commands whose name stays with a step that names what blocks it. */
export const KEPT_JAVASCRIPT: readonly KeptCase[] = [
  [
    "a joined list",
    `${ESM}execSync(\`${GEN} ${HOLE}list.join(" ")} -o b.ts\`);\n`,
    `${HOLE}list.join(" ")}`,
  ],
  [
    "a list named like the module",
    `${ESM}execSync(\`${GEN} ${HOLE}path.join(" ")} -o b.ts\`);\n`,
    `${HOLE}path.join(" ")}`,
  ],
  [
    "a list in a variable path",
    `${ESM}const path = ["a.yaml", "-it"];\nconst blank = " ";\nexecSync(\`${GEN} ${HOLE}path.join(blank)}\`);\n`,
    `${HOLE}path.join(blank)}`,
  ],
  [
    "a list that takes the name of the module",
    `import path from "node:path";\n${ESM}const gen = (path) => execSync(\`${GEN} ${HOLE}path.join(blank)}\`);\n`,
    `${HOLE}path.join(blank)}`,
  ],
  [
    "a function beside an import of join",
    `import { join } from "node:path";\n${ESM}const resolve = (one) => one;\nexecSync(\`${GEN} ${HOLE}resolve("a.yaml")}\`);\n`,
    `${HOLE}resolve("a.yaml")}`,
  ],
  [
    "a function join that is not of paths",
    `${ESM}execSync(\`${GEN} ${HOLE}join("a.yaml", "-it")}\`);\n`,
    `${HOLE}join("a.yaml", "-it")}`,
  ],
  ["the one value of a line", `${ESM}execSync(\`${GEN} ${HOLE}spec}\`);\n`, `${HOLE}spec}`],
  ["a value joined at the end", `${ESM}execSync("${GEN} a.yaml " + rest);\n`, "rest"],
  [
    "a variable of the shell",
    `${ESM}execSync("${GEN} $ARGS -o b.ts", { env: { ARGS: "a.yaml -it" } });\n`,
    "$ARGS",
  ],
  [
    "an empty word",
    `import { spawnSync } from "node:child_process";\nspawnSync("npx", ["openapi-typescript", "a", ""]);\n`,
    '""',
  ],
  ["a value after the spec", `${ESM}execSync("${GEN} a.yaml " + flags);\n`, "flags"],
  [
    "a hole joined to a flag",
    `${ESM}execSync(\`${GEN} a.yaml --enum${HOLE}x}\`);\n`,
    `--enum${HOLE}x}`,
  ],
  ["a spread", `${ESM}spawnSync("npx", ["openapi-typescript", ...args]);\n`, "...args"],
  [
    "a spread of a condition",
    `${ESM}spawnSync("npx", ["openapi-typescript", "a", ...(imm ? ["-it"] : [])]);\n`,
    '...(imm ? ["-it"] : [])',
  ],
  [
    "a spread of a condition over lines",
    `${ESM}spawnSync(\n  "npx",\n  [\n    "openapi-typescript",\n    "a",\n    ...(imm\n      ? ["-it"]\n      : []),\n  ],\n);\n`,
    '...(imm\n      ? ["-it"]\n      : [])',
  ],
  [
    "a word of a condition",
    `${ESM}spawnSync("npx", ["openapi-typescript", "a", imm ? "-it" : ""]);\n`,
    'imm ? "-it" : ""',
  ],
];

/** Texts that this file does not start, or whose words are not known: they never change. */
export const UNCHANGED_JAVASCRIPT: readonly ProgramCase[] = [
  [
    "a function with a second value",
    `${ESM}let run = execSync;\nrun = console.log;\nrun("${GEN} a.yaml -it");\n`,
  ],
  [
    "a function that is declared twice",
    `${ESM}var run = execSync;\nvar run = console.log;\nrun("${GEN} a.yaml -it");\n`,
  ],
  [
    "a filtered list",
    `${ESM}spawnSync("npx", ["openapi-typescript", imm && "-it"].filter(Boolean));\n`,
  ],
  ["a list and more", `${ESM}spawnSync("npx", ["openapi-typescript", "a"].concat(x));\n`],
  ["a joined list", `${ESM}execSync(["${GEN} a.yaml", ...x].join(" "));\n`],
  [
    "a joined list over lines",
    `${ESM}execSync(\n  [\n    "${GEN}",\n    imm ? "-it" : "",\n  ].join(" "),\n);\n`,
  ],
  ["a pattern", `${ESM}const RE = /x/;\nRE.exec("${GEN} a.yaml");\n`],
  ["a method of another object", `${ESM}job.execSync("${GEN} a.yaml");\n`],
  ["a function of its own", `function execSync() {}\nexecSync("${GEN} a.yaml");\n`],
  ["a parameter", `${ESM}const f = (execSync) => execSync("${GEN} a.yaml");\n`],
  ["a body of a function named run", `${ESM}function run() {\n  const x = "${GEN} a.yaml";\n}\n`],
  ["a message", `${ESM}console.error("Run ${GEN} a.yaml");\n`],
  ["a fixture", `const step = { command: "pnpm openapi-typescript a.yaml" };\n`],
  ["a test of a call", `${ESM}if (cmd.includes("openapi-typescript a.yaml -o b.ts")) f();\n`],
  ["a key", `${ESM}const x = { "${GEN} a.yaml": 1 };\n`],
  ["a doc comment", `${ESM}/** execSync("${GEN} a.yaml") */\nf();\n`],
  ["a commented call", `${ESM}// execSync("${GEN} a.yaml");\n`],
  ["a call in a string", `${ESM}const x = 'execSync("${GEN} a.yaml")';\n`],
  ["a version", `${ESM}execSync("npx openapi-typescript@7 a.yaml -it");\n`],
  ["an escape in the name", `${ESM}execSync("npx openapi\\u002dtypescript a.yaml");\n`],
  ["an octal escape", `require("child_process").execSync("${GEN} \\101");\n`],
  ["a value in single quotes of a flag", `${ESM}execSync(\`${GEN} a -it'${HOLE}x}'\`);\n`],
  ["a held command", `${ESM}const cmd = "${GEN} a.yaml";\nexecSync(cmd);\n`],
  [
    "a string after a regular expression with a quote",
    `${ESM}const f = () => {\n  return /"/.test(a) ? 'execSync("${GEN} a")' : "";\n};\n`,
  ],
  [
    "a string after a regular expression with a comment sign",
    `${ESM}const x = /[/*]x/;\nconst y = 'execSync("${GEN} a")'; /* */\n`,
  ],
  ["a text of a template", `${ESM}const x = \`\nexecSync("${GEN} a.yaml");\n\`;\n`],
];

const RUN_LOCAL = 'execFileSync("openapi-typescript", ["a.yaml", "-it"]);\n';

/** Lookups that guard a run: node finds the one generator that is installed before and after. */
export const LOOKUP_JAVASCRIPT: readonly ProgramCase[] = [
  [
    "a statement",
    `${ESM}try { execSync("command -v openapi-typescript"); } catch { process.exit(0); }\n${RUN_LOCAL}`,
  ],
  ["a status", `${ESM}if (spawnSync("which", ["openapi-typescript"]).status === 0) ${RUN_LOCAL}`],
  [
    "a name that conditions read",
    `${ESM}const p = execSync("which openapi-typescript").toString().trim();\nif (!p) process.exit(0);\n${RUN_LOCAL}`,
  ],
];

/** Lookups that keep the old name: their result is run. */
export const KEPT_LOOKUPS_JAVASCRIPT: readonly ProgramCase[] = [
  [
    "which",
    `${ESM}const p = execSync("which openapi-typescript").toString().trim();\nexecFileSync(p, ["a.yaml", "-it"]);\n`,
  ],
  [
    "command -v",
    `${ESM}const p = execSync("command -v openapi-typescript").toString().trim();\nexecFileSync(p, ["a.yaml", "-it"]);\n`,
  ],
];

/** Ways to start a command that the tool does not follow: the name stays, and a step gives it. */
export const REPORTED_JAVASCRIPT: readonly ProgramCase[] = [
  ["execa", `import { execaCommand } from "execa";\nawait execaCommand("${GEN} a.yaml -it");\n`],
  ["zx", `import { $ } from "zx";\nawait $\`${GEN} a.yaml -it\`;\n`],
  ["Bun.spawn", `Bun.spawn(["sh", "-c", "${GEN} a.yaml -it"]);\n`],
  [
    "a dynamic import",
    `const { execSync } = await import("node:child_process");\nexecSync("${GEN} a.yaml -it");\n`,
  ],
];

/** The text of an element is no code, whatever quotes it holds. */
export const JSX_TEXT = `${ESM}const x = <p>don't execSync("${GEN} a.yaml") \`</p>;\n`;
