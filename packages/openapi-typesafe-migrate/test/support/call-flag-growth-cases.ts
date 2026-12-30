import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * The growth shapes of the check at the exit of a plan (call-flag-accounting.ts): many calls that
 * no reader reads, many bodies of one name, and commands that name one body many times.
 */

const GENERATOR = "openapi-typescript a.yaml";
const manifest = (scripts: Readonly<Record<string, string>>): string =>
  JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts });
const PROJECT = { "package.json": manifest({ gen: GENERATOR }) };

const numbered = (size: number, one: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => one(index)).join("");
/** The steps of the project with a list of commands that no reader reads. */
const withProcfile = (text: string) => stepsOf({ ...PROJECT, Procfile: text });

export const CALL_FLAG_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "a file of N unread calls with an old flag": {
    base: 500,
    run: (size) => withProcfile(numbered(size, (index) => `a${index}: pnpm gen -it\n`)),
  },
  "a document of N calls with an old flag": {
    base: 500,
    run: (size) =>
      stepsOf({ ...PROJECT, "README.md": numbered(size, () => "- `pnpm gen -it` is it\n") }),
  },
  "a command that names one script N times": {
    base: 500,
    run: (size) => withProcfile(`a: pnpm ${"gen ".repeat(size)}-it\n`),
  },
  "a read command that names one script N times": {
    base: 500,
    run: (size) =>
      stepsOf({ ...PROJECT, "a.mjs": `execSync("echo ${"gen ".repeat(size)}-it");\n` }),
  },
  "a line of N read calls and a call that no reader reads": {
    base: 100,
    run: (size) =>
      stepsOf({
        ...PROJECT,
        "a.mjs": `${'execSync("echo gen -it");'.repeat(size)}f(["pnpm gen -it"]);\n`,
      }),
  },
  "a command of N continued lines": {
    base: 500,
    run: (size) => withProcfile(`a: pnpm gen ${"\\\n  -it ".repeat(size)}\n`),
  },
  "a file of N arrays that nothing closes": {
    base: 500,
    run: (size) => withProcfile("a=(pnpm gen -it\n".repeat(size)),
  },
  "N manifests with one script name and N unread calls": {
    base: 30,
    run: (size) =>
      stepsOf({
        ...PROJECT,
        ...Object.fromEntries(
          Array.from({ length: size }, (_, index) => [
            `p${index}/package.json`,
            manifest({ gen: GENERATOR }),
          ]),
        ),
        Procfile: "a: pnpm gen -it\n".repeat(size),
      }),
  },
  "a chain of N scripts and a call of each": {
    base: 50,
    run: (size) =>
      stepsOf({
        "package.json": manifest(
          Object.fromEntries([
            ["a0", GENERATOR],
            ...Array.from({ length: size }, (_, index) => [`a${index + 1}`, `pnpm a${index}`]),
          ]),
        ),
        Procfile: numbered(size, (index) => `b${index}: pnpm a${index} -it\n`),
      }),
  },
  "N calls of a function defined again": {
    base: 100,
    run: (size) =>
      stepsOf({
        ...PROJECT,
        "a.sh": `f() { npx ${GENERATOR} "$@"; }\nf() { echo; }\n${"f -it\n".repeat(size)}`,
      }),
  },
};
