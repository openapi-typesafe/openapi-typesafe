import type { picker } from "./shell-grammar.js";

/**
 * Random programs that start the generator: each block looks it up or runs it, with words that are
 * written or that the program fills. A block may fail without an end of the program, and its spec
 * (`s3.yaml`) says which runs are its own.
 */

type Random = ReturnType<typeof picker>;
export type HostLanguage = "javascript" | "python" | "powershell";

/** What a block is written from: its own number for names, and an old flag or none. */
interface Draft {
  readonly random: Random;
  readonly id: number;
  readonly flag: string;
}
type Form = (draft: Draft) => string;

/** A program, with the lines of each of its blocks from 1. */
export interface HostProgram {
  readonly path: string;
  readonly text: string;
  readonly blocks: readonly { readonly spec: string; readonly from: number; readonly to: number }[];
}

const GEN = "openapi-typescript";
const HOLE = "$" + "{";
const specOf = ({ id }: Draft): string => `s${id}.yaml`;
const withFlag = ({ flag }: Draft): string => (flag === "" ? "" : ` ${flag}`);
const listFlag = ({ flag }: Draft): string => (flag === "" ? "" : `, "${flag}"`);
/** All the words of a run, as one text. */
const wordsOf = (draft: Draft): string => `${specOf(draft)}${withFlag(draft)}`;

const JAVASCRIPT_LOOKUPS = [
  `execSync("which ${GEN}")`,
  `execSync("command -v ${GEN}")`,
  `execFileSync("which", ["${GEN}"])`,
];
const javascriptRun = (draft: Draft): string => `execSync("npx ${GEN} ${wordsOf(draft)}");`;
const JAVASCRIPT: readonly Form[] = [
  (draft) => `${draft.random.pick(JAVASCRIPT_LOOKUPS)};\n${javascriptRun(draft)}`,
  (draft) =>
    `const p${draft.id} = ${draft.random.pick(JAVASCRIPT_LOOKUPS)}.toString().trim();\n` +
    `if (p${draft.id}) ${javascriptRun(draft)}`,
  (draft) =>
    `const p${draft.id} = ${draft.random.pick(JAVASCRIPT_LOOKUPS)}.toString().trim();\n` +
    `execFileSync(p${draft.id}, ["${specOf(draft)}"${listFlag(draft)}]);`,
  (draft) =>
    `const p${draft.id} = ${draft.random.pick(JAVASCRIPT_LOOKUPS)}.toString().trim();\n` +
    `if (!p${draft.id}) throw new Error();\nexecSync(\`${HOLE}p${draft.id}} ${wordsOf(draft)}\`);`,
  (draft) =>
    `const p${draft.id} = process.env.NO_TOOL || ` +
    `${draft.random.pick(JAVASCRIPT_LOOKUPS)}.toString().trim();\n` +
    `execFileSync(p${draft.id}, ["${specOf(draft)}"${listFlag(draft)}]);`,
  (draft) =>
    `execSync(\`npx ${GEN} ${HOLE}path.join(".", "${specOf(draft)}")}${withFlag(draft)}\`);`,
  (draft) => `execSync(\`npx ${GEN} ${HOLE}join(".", "${specOf(draft)}")}${withFlag(draft)}\`);`,
  (draft) => `if (spawnSync("which", ["${GEN}"]).status === 0) {\n  ${javascriptRun(draft)}\n}`,
  (draft) =>
    `const a${draft.id} = ["${specOf(draft)}"${listFlag(draft)}];\n` +
    `execSync(\`npx ${GEN} ${HOLE}a${draft.id}.join(" ")}\`);`,
  (draft) => `const a${draft.id} = "${wordsOf(draft)}";\nexecSync("npx ${GEN} " + a${draft.id});`,
  (draft) =>
    `const a${draft.id} = "${wordsOf(draft)}";\nexecSync(\`npx ${GEN} ${HOLE}a${draft.id}} -o b.ts\`);`,
  (draft) =>
    `execSync("npx ${GEN} $ARGS -o b.ts", { env: { ...process.env, ARGS: "${wordsOf(draft)}" } });`,
  (draft) =>
    `const s${draft.id} = "${specOf(draft)}";\n` +
    `execSync(\`npx ${GEN} ${HOLE}s${draft.id}} -o b.ts${withFlag(draft)}\`);`,
  (draft) =>
    `const o${draft.id} = "b.ts";\nspawnSync("npx", ["${GEN}", "${specOf(draft)}", ` +
    `\`--output=${HOLE}o${draft.id}}\`${listFlag(draft)}]);`,
];

const PYTHON_LOOKUPS = [`shutil.which("${GEN}")`, `subprocess.getoutput("which ${GEN}")`];
const pythonRun = (draft: Draft): string =>
  `subprocess.run(["npx", "${GEN}", "${specOf(draft)}"${listFlag(draft)}])`;
const PYTHON: readonly Form[] = [
  (draft) => `if ${draft.random.pick(PYTHON_LOOKUPS)}:\n    ${pythonRun(draft)}`,
  (draft) =>
    `p${draft.id} = ${draft.random.pick(PYTHON_LOOKUPS)}\nif not p${draft.id}:\n` +
    `    raise OSError()\n${pythonRun(draft)}`,
  (draft) =>
    `p${draft.id} = subprocess.check_output(["which", "${GEN}"]).decode().strip()\n` +
    `subprocess.run([p${draft.id}, "${specOf(draft)}"${listFlag(draft)}])`,
  (draft) =>
    `p${draft.id} = shutil.which("${GEN}")\n` +
    `subprocess.run([p${draft.id}, "${specOf(draft)}"${listFlag(draft)}])`,
  (draft) =>
    `p${draft.id} = shutil.which("${GEN}")\nif not p${draft.id}:\n    raise OSError()\n` +
    `subprocess.run(f"{p${draft.id}} ${wordsOf(draft)}", shell=True)`,
  (draft) =>
    `p${draft.id} = (os.environ.get("NO_TOOL") or shutil.which("${GEN}"))\n` +
    `subprocess.run([p${draft.id}, "${specOf(draft)}"${listFlag(draft)}])`,
  (draft) =>
    `subprocess.run(f"npx ${GEN} {os.path.join('', '${specOf(draft)}')}${withFlag(draft)}", shell=True)`,
  (draft) =>
    `subprocess.run(f"npx ${GEN} {join('', '${specOf(draft)}')}${withFlag(draft)}", shell=True)`,
  (draft) =>
    `a${draft.id} = ["${specOf(draft)}"${listFlag(draft)}]\n` +
    `subprocess.run(f"npx ${GEN} {' '.join(a${draft.id})}", shell=True)`,
  (draft) =>
    `a${draft.id} = ["${specOf(draft)}"${listFlag(draft)}]\n` +
    `subprocess.run("npx ${GEN} " + " ".join(a${draft.id}), shell=True)`,
  (draft) => `subprocess.run(["which", "${GEN}"], check=True)\n${pythonRun(draft)}`,
  (draft) =>
    `a${draft.id} = "${wordsOf(draft)}"\nsubprocess.run(f"npx ${GEN} {a${draft.id}}", shell=True)`,
  (draft) =>
    `a${draft.id} = "${wordsOf(draft)}"\n` +
    `subprocess.run(f"npx ${GEN} {a${draft.id}} -o b.ts", shell=True)`,
  (draft) =>
    `a${draft.id} = "${wordsOf(draft)}"\nsubprocess.run("npx ${GEN} " + a${draft.id}, shell=True)`,
  (draft) =>
    `s${draft.id} = "${specOf(draft)}"\n` +
    `subprocess.run(f"npx ${GEN} {s${draft.id}} -o b.ts${withFlag(draft)}", shell=True)`,
];

const POWERSHELL_LOOKUPS = [
  `Get-Command ${GEN} -ErrorAction Stop`,
  `gcm ${GEN} -CommandType Application -ea Stop`,
];
const powershellRun = (draft: Draft): string => `npx ${GEN} ${wordsOf(draft)}`;
const POWERSHELL: readonly Form[] = [
  (draft) =>
    `$h${draft.id} = [bool](${draft.random.pick(POWERSHELL_LOOKUPS)})\n` +
    `if ($h${draft.id}) { ${powershellRun(draft)} }`,
  (draft) =>
    `$t${draft.id} = ${draft.random.pick(POWERSHELL_LOOKUPS)}\n` +
    `if (-not $t${draft.id}) { throw "none" }\n${powershellRun(draft)}`,
  (draft) => `$null = ${draft.random.pick(POWERSHELL_LOOKUPS)}\n${powershellRun(draft)}`,
  (draft) =>
    `if ($null -eq (${draft.random.pick(POWERSHELL_LOOKUPS)})) { throw "none" }\n${powershellRun(draft)}`,
  (draft) => `$p${draft.id} = which ${GEN}\n& $p${draft.id} ${wordsOf(draft)}`,
  (draft) =>
    `$p${draft.id} = ${draft.random.pick(POWERSHELL_LOOKUPS)}\n& $p${draft.id} ${wordsOf(draft)}`,
  (draft) =>
    `$t${draft.id} = ${draft.random.pick(POWERSHELL_LOOKUPS)}\nif (-not $t${draft.id}) { throw "none" }\n` +
    `Invoke-Expression "$($t${draft.id}.Name) ${wordsOf(draft)}"`,
  (draft) =>
    `$a${draft.id} = "${specOf(draft)}"${listFlag(draft)}\nnpx ${GEN} $a${draft.id} -o b.ts`,
  (draft) => `$a${draft.id} = @("${specOf(draft)}"${listFlag(draft)})\nnpx ${GEN} $a${draft.id}`,
  (draft) =>
    `$a${draft.id} = @("${specOf(draft)}")\n$a${draft.id} += "${draft.flag || "--alphabetize"}"\n` +
    `npx ${GEN} $a${draft.id} -o b.ts`,
  (draft) =>
    `$s${draft.id} = "${specOf(draft)}"\nnpx ${GEN} $s${draft.id} -o b.ts${withFlag(draft)}`,
];

const NODE_HEAD =
  'import { execFileSync, execSync, spawnSync } from "node:child_process"; import path, { join } from "node:path";';
const inBraces = (body: string): string => `try {\n${body}\n} catch {}`;
const LANGUAGES: Readonly<
  Record<
    HostLanguage,
    { path: string; head: string; forms: readonly Form[]; wrap: (body: string) => string }
  >
> = {
  javascript: { path: "gen.mjs", head: NODE_HEAD, forms: JAVASCRIPT, wrap: inBraces },
  python: {
    path: "gen.py",
    head: "import os, shutil, subprocess\nfrom os.path import exists, join",
    forms: PYTHON,
    wrap: (body: string) =>
      `try:\n    ${body.replaceAll("\n", "\n    ")}\nexcept Exception:\n    pass`,
  },
  powershell: { path: "gen.ps1", head: "$x = 1", forms: POWERSHELL, wrap: inBraces },
};

/** A random program of a language with `count` blocks. */
export function hostProgram(language: HostLanguage, random: Random, count: number): HostProgram {
  const { path, head, forms, wrap } = LANGUAGES[language];
  const lines = head.split("\n");
  const blocks = Array.from({ length: count }, (_, id) => {
    const draft = { random, id, flag: random.pick(["-it", "--immutable-types", ""]) };
    const from = lines.length + 1;
    lines.push(...wrap(random.pick(forms)(draft)).split("\n"));
    return { spec: specOf(draft), from, to: lines.length };
  });
  return { path, text: `${lines.join("\n")}\n`, blocks };
}
