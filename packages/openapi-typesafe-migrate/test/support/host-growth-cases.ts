import type { GrowthCase } from "./growth-cases.js";
import { migratedProgram } from "./program-oracle.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * The growth shapes of the files of other languages (docs/architecture/migrate-call-graph.md,
 * "One reading of a host file"): many calls in one file, many files that call one script, and
 * programs of brackets, quotes and holes that nothing closes.
 */

const HOLE = "$" + "{";

const PROJECT = {
  "package.json": JSON.stringify({
    devDependencies: { "openapi-typescript": "^7" },
    scripts: { gen: "openapi-typescript a.yaml" },
  }),
  "gen.sh": 'npx openapi-typescript a.yaml "$@"\n',
};

const numbered = (size: number, one: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => one(index)).join("");

/** The steps of the project with one file that the code reader reads. */
const withTasks = (tasks: string) => stepsOf({ ...PROJECT, ".vscode/tasks.json": tasks });

/** The length of a script that starts commands, after the migration with the real parser. */
const withScript = async (script: string): Promise<number> => {
  const text = `import { execSync } from "node:child_process";\n${script}`;
  return (await migratedProgram("gen.mjs", text)).text.length;
};

/** The same for a PowerShell script. */
const withPowerShell = async (script: string): Promise<number> =>
  (await migratedProgram("gen.ps1", script)).text.length;

/** The same for a batch file. */
const withBatch = async (script: string): Promise<number> =>
  (await migratedProgram("gen.bat", script)).text.length;

/** The same for a nix file. */
const withNix = async (script: string): Promise<number> =>
  (await migratedProgram("gen.nix", script)).text.length;

/** The same for a Python file. */
const withPython = async (script: string): Promise<number> =>
  (await migratedProgram("gen.py", `import subprocess\n${script}`)).text.length;

export const HOST_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "a task list of N calls of a script and a package script": {
    base: 100,
    run: (size) =>
      withTasks(
        `{"tasks":[${numbered(size, () => '{"command":"bash gen.sh -it"},{"command":"npm run gen"},\n')}]}`,
      ),
  },
  "N task lists that call one script": {
    base: 50,
    run: (size) =>
      stepsOf({
        ...PROJECT,
        ...Object.fromEntries(
          Array.from({ length: size }, (_, index) => [
            `p${index}/.vscode/tasks.json`,
            '{"tasks":[{"command":"bash","args":["gen.sh","-it"]}]}\n',
          ]),
        ),
      }),
  },
  "a file of N nested lists around a call": {
    base: 1000,
    run: (size) => withTasks(`${"[".repeat(size)}"bash gen.sh"${"]".repeat(size)}`),
  },
  "a file of N nested named objects around a call": {
    base: 1000,
    run: (size) => withTasks(`${'{"a":'.repeat(size)}"bash gen.sh"`),
  },
  "a line of N strings with holes that nothing closes": {
    base: 1000,
    run: (size) => withTasks(`"bash gen.sh"\n${`"${HOLE}" `.repeat(size)}`),
  },
  "a line of N escaped quotes after an open one": {
    base: 5000,
    run: (size) => withTasks(`"bash gen.sh"\n"${'\\"'.repeat(size)}`),
  },
  "a command of N words that a script does not set": {
    base: 1000,
    run: (size) =>
      stepsOf({ ...PROJECT, "gen.sh": `npx openapi-typescript ${`${HOLE}A} `.repeat(size)}\n` }),
  },
  "a TOML file of N tasks that start the generator": {
    base: 500,
    run: (size) =>
      stepsOf({
        ...PROJECT,
        "mise.toml": numbered(
          size,
          (index) => `[tasks.t${index}]\nrun = "npx openapi-typescript a.yaml {{ x }} -it"\n`,
        ),
      }),
  },
  "a TOML task of N templates and N marks that nothing closes": {
    base: 1000,
    run: (size) =>
      stepsOf({
        ...PROJECT,
        "mise.toml": `[tasks.a]\nrun = 'npx openapi-typescript ${"{{x}} {% ".repeat(size)}'\n`,
      }),
  },
  "a TOML key of N names over N entries": {
    base: 1000,
    run: (size) =>
      stepsOf({
        ...PROJECT,
        "mise.toml": `[${"a.".repeat(size)}tasks]\n${numbered(size, (index) => `k${index} = "npx openapi-typescript a"\n`)}`,
      }),
  },
  "a script of N names and N commands that start the generator": {
    base: 200,
    run: (size) =>
      withScript(
        numbered(
          size,
          (index) =>
            `const run${index} = execSync;\nrun${index}("npx openapi-typescript a -it");\n`,
        ),
      ),
  },
  "a script of a chain of N names of one function": {
    base: 200,
    run: (size) =>
      withScript(
        `const run0 = execSync;\n${numbered(size, (index) => `const run${index + 1} = run${index};\nrun${index + 1}("npx openapi-typescript a");\n`)}`,
      ),
  },
  "a script of a command of N joined strings and N holes": {
    base: 200,
    run: (size) =>
      withScript(
        `execSync("npx openapi-typescript a"${' + " b"'.repeat(size)} + \`${`${HOLE}x} `.repeat(size)}\`);\n`,
      ),
  },
  "a Python file of N values of one program and N commands": {
    base: 500,
    run: (size) =>
      withPython(
        `${'npx = "npx"\n'.repeat(size)}${'subprocess.run([npx, "openapi-typescript", "a", "-it"])\n'.repeat(size)}`,
      ),
  },
  "a Python file of N calls in calls": {
    base: 500,
    run: (size) =>
      withPython(
        `${'subprocess.run(["npx", "openapi-typescript", '.repeat(size)}x${"])".repeat(size)}\n`,
      ),
  },
  "a Python command of N joined strings and N fields": {
    base: 500,
    run: (size) =>
      withPython(
        `subprocess.run("npx openapi-typescript a"${' + "b "'.repeat(size)} f"${"{x} ".repeat(size)}", shell=True)\n`,
      ),
  },
  "a script of N runs by one function": {
    base: 1000,
    run: (size) =>
      withScript(`${'execSync("x");\n'.repeat(size)}execSync("npx openapi-typescript a");\n`),
  },
  "a script of N lookups whose names conditions read": {
    base: 500,
    run: (size) =>
      withScript(
        `${numbered(size, (index) => `const p${index} = execSync("which openapi-typescript");\nif (!p${index}) x();\n`)}execSync("npx openapi-typescript a");\n`,
      ),
  },
  "a script of N paths of N names of the module": {
    base: 500,
    run: (size) =>
      withScript(
        numbered(
          size,
          (index) =>
            `import * as p${index} from "path";\nexecSync(\`npx openapi-typescript ${HOLE}p${index}.join(a, "b")}\`);\n`,
        ),
      ),
  },
  "a Python file of N lookups whose names conditions read": {
    base: 500,
    run: (size) =>
      withPython(
        `${numbered(size, (index) => `p${index} = shutil.which("openapi-typescript")\nif not p${index}: x()\n`)}subprocess.run(["npx", "openapi-typescript", "a"])\n`,
      ),
  },
  "a Python condition of N joined lookups": {
    base: 500,
    run: (size) =>
      withPython(
        `if x${' and shutil.which("openapi-typescript")'.repeat(size)}: subprocess.run(["npx", "openapi-typescript", "a"])\n`,
      ),
  },
  "a PowerShell script of N lookups whose names conditions read": {
    base: 500,
    run: (size) =>
      withPowerShell(
        `${numbered(size, (index) => `$p${index} = gcm openapi-typescript\nif (-not $p${index}) { }\n`)}npx openapi-typescript a\n`,
      ),
  },
  "a batch file of N lines": {
    base: 500,
    run: (size) =>
      withBatch('call npx openapi-typescript %A% "%B%/x" -it > x.txt\r\n'.repeat(size)),
  },
  "a batch line of N commands": {
    base: 500,
    run: (size) => withBatch(`npx openapi-typescript a${" && npx x %A% !".repeat(size)}\n`),
  },
  "a batch command of N joined lines": {
    base: 500,
    run: (size) => withBatch(`npx openapi-typescript a${' ^\r\n "b>%A%" 2>x'.repeat(size)}\r\n`),
  },
  "a nix file of N scripts": {
    base: 500,
    run: (size) => withNix(`{ ${"exec = ''npx openapi-typescript a -it''; ".repeat(size)} }\n`),
  },
  "a nix script of N lines with values": {
    base: 500,
    run: (size) =>
      withNix(
        `{ exec = ''\n${"npx openapi-typescript $" + "{a}/x -it\n"}${("cp $" + "{a} '''b'''\n").repeat(size)}''; }\n`,
      ),
  },
  "a nix file of N nested braces": {
    base: 1000,
    run: (size) =>
      withNix(`${"{ a = ".repeat(size)}''npx openapi-typescript''${" }".repeat(size)}\n`),
  },
  "a PowerShell script of N commands in blocks": {
    base: 500,
    run: (size) =>
      withPowerShell(
        'try { npx openapi-typescript $a "$(Get-X "y")" -it } finally { }\n'.repeat(size),
      ),
  },
  "a PowerShell command of N words with blocks and strings": {
    base: 500,
    run: (size) =>
      withPowerShell(`npx openapi-typescript ${'(Foo { npx x }) "a$b" '.repeat(size)}`),
  },
  "a PowerShell script of N lookups in conditions": {
    base: 500,
    run: (size) =>
      withPowerShell(
        "if (-not (Get-Command openapi-typescript)) { npx openapi-typescript a }\n".repeat(size),
      ),
  },
  "a PowerShell script of N nested brackets": {
    base: 1000,
    run: (size) =>
      withPowerShell(`${"Foo { ".repeat(size)}npx openapi-typescript a${" }".repeat(size)}\n`),
  },
  "N openings of a comment after a name that nothing closes": {
    base: 5000,
    run: (size) =>
      stepsOf({ ...PROJECT, "a.mjs": `execSync("bash gen.sh");\n${"a/* ".repeat(size)}` }),
  },
  "N backquotes and tripled quotes that nothing closes": {
    base: 1000,
    run: (size) => withTasks(`"bash gen.sh"\n\`${"\"\"\"\n'''x".repeat(size)}`),
  },
};
