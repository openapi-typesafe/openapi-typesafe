import type { HostLanguage } from "./host-programs.js";

/**
 * Programs that test the result of a lookup and run it too, in a way that no reader follows: in a
 * string, by another name of the variable, or chosen by `or`. The last run is an ordinary one, so
 * a lookup that is taken for "only tested" would get the new name, and its old flag would stay.
 */

const HOLE = "$" + "{";
const DOLLAR = "$";
const PYTHON_WHICH = 'shutil.which("openapi-typescript")';
const PYTHON_RUN = 'subprocess.run(["npx", "openapi-typescript", "b.yaml", "-it"])';
const python = (...lines: readonly string[]): string =>
  ["import os, shutil, subprocess, sys", ...lines, PYTHON_RUN, ""].join("\n");
const NODE_WHICH = 'execSync("which openapi-typescript").toString().trim()';
const javascript = (...lines: readonly string[]): string =>
  [
    'import { execFileSync, execSync } from "node:child_process";',
    ...lines,
    'execSync("npx openapi-typescript b.yaml -it");',
    "",
  ].join("\n");
const TOOL = `${DOLLAR}tool`;
const powershell = (...lines: readonly string[]): string =>
  [`${TOOL} = Get-Command openapi-typescript`, ...lines, "npx openapi-typescript b.yaml -it"].join(
    "\n",
  );

export const RUN_LOOKUPS: readonly (readonly [string, HostLanguage, string])[] = [
  [
    "an f-string",
    "python",
    python(
      `exe = ${PYTHON_WHICH}`,
      'if not exe: sys.exit("missing")',
      'subprocess.run(f"{exe} a.yaml -it", shell=True)',
    ),
  ],
  [
    "a string that gets the variables",
    "python",
    python(
      `exe = ${PYTHON_WHICH}`,
      "if exe is None:\n    sys.exit(1)",
      'os.system("%(exe)s a.yaml -it" % locals())',
    ),
  ],
  [
    "or in brackets",
    "python",
    python(
      `exe = (os.environ.get("NO_TOOL") or ${PYTHON_WHICH})`,
      'subprocess.run([exe, "a.yaml", "-it"])',
    ),
  ],
  [
    "or in a call",
    "python",
    python(
      `exe = str(os.environ.get("NO_TOOL") or ${PYTHON_WHICH})`,
      'subprocess.run([exe, "a.yaml", "-it"])',
    ),
  ],
  [
    "or on its own line",
    "python",
    python(
      `exe = (\n    os.environ.get("NO_TOOL")\n    or ${PYTHON_WHICH}\n)`,
      'subprocess.run([exe, "a.yaml", "-it"])',
    ),
  ],
  [
    "or in a returned value",
    "python",
    python(
      `def find():\n    return (os.environ.get("NO_TOOL") or ${PYTHON_WHICH})`,
      'subprocess.run([find(), "a.yaml", "-it"])',
    ),
  ],
  [
    "or in a condition that chooses",
    "python",
    python(
      `exe = (None if False else ${PYTHON_WHICH} or "")`,
      'subprocess.run([exe, "a.yaml", "-it"])',
    ),
  ],
  [
    "a template",
    "javascript",
    javascript(
      `const bin = ${NODE_WHICH};`,
      "if (!bin) process.exit(1);",
      `execSync(\`${HOLE}bin} a.yaml -it\`);`,
    ),
  ],
  [
    "a value that || chooses",
    "javascript",
    javascript(
      `const bin = process.env.NO_TOOL || ${NODE_WHICH};`,
      'execFileSync(bin, ["a.yaml", "-it"]);',
    ),
  ],
  [
    "a function that && gives",
    "javascript",
    javascript(
      `const bin = ${NODE_WHICH};`,
      "const run = bin && ((words) => execFileSync(bin, words));",
      'run(["a.yaml", "-it"]);',
    ),
  ],
  [
    "a scope before the name",
    "powershell",
    powershell(
      `if (-not ${TOOL}) { exit 1 }`,
      `function Gen { & ${DOLLAR}script:tool a.yaml -it }`,
      "Gen",
    ),
  ],
  [
    "a condition that gives it to a function",
    "powershell",
    powershell(
      `function Gen(${DOLLAR}t) { & ${DOLLAR}t a.yaml -it; ${DOLLAR}true }`,
      `if (Gen ${TOOL}) { 'ok' }`,
    ),
  ],
  [
    "two variables",
    "powershell",
    powershell(
      `${DOLLAR}a = ${DOLLAR}b = Get-Command openapi-typescript`,
      `if (-not ${DOLLAR}b) { exit 1 }`,
      `& ${DOLLAR}a a.yaml -it`,
    ).replace(/^.*\n/, ""),
  ],
  [
    "a string",
    "powershell",
    powershell(
      `if (-not ${TOOL}) { exit 1 }`,
      `Invoke-Expression "${DOLLAR}(${TOOL}.Name) a.yaml -it"`,
    ),
  ],
  [
    "the variable by its name",
    "powershell",
    powershell(`if (${TOOL}) { & (Get-Variable tool -ValueOnly) a.yaml -it }`),
  ],
];
