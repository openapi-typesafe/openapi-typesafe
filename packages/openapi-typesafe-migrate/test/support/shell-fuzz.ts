import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { EXPANSION_MASK } from "../../src/domain/expansion-masks.js";
import { picker } from "./shell-grammar.js";

/**
 * A differential fuzz of the readers of shell text (shell-fuzz.test.ts, shell-fuzz-cli.ts).
 * Seeded cases put one generator line, among noise lines, into a shell script, a Makefile
 * recipe, the text of a Makefile `$(eval …)`, or an eval call in eval text. Real bash, and for a Makefile real GNU make,
 * decide which programs the file runs: make runs each recipe line with a shell that defines the
 * launchers and the commands of substitutions as functions, with no PATH, so no command of the
 * case runs; a launcher or a missing program tells what would have run. The tool must then:
 *
 * - report or rename a file that runs the generator (`openapi-typescript`, by name or by path),
 *   so it misses none silently;
 * - rename only a file that runs the generator by a name or path written plainly: a name with
 *   an expansion glued to it (`$(X)openapi-typescript`) is a different program;
 * - name in each step a word that is a slice of the file, with no mask of its own.
 */

/** Where a generator line is written. */
export type FuzzKind = "script" | "recipe" | "eval" | "nested";

/** One case: its kind, the files of its project, and the file that holds the lines. */
export interface FuzzCase {
  readonly kind: FuzzKind;
  readonly path: string;
  readonly text: string;
}

/** What the tool did with the file of a case. */
export interface ToolResult {
  readonly isRenamed: boolean;
  readonly words: readonly string[];
  readonly stepCount: number;
  /** Whether the tool stopped with an error instead of migrating the project. */
  readonly isFailed?: boolean;
}

const GENERATOR = "openapi-typescript";
const NEAR_NAMES = ["openapi-typescriptx", "xopenapi-typescript", "openapi_typescript", "foo"];
const NAMES = [GENERATOR, GENERATOR, GENERATOR, "openapi-fetch", ...NEAR_NAMES];
/** Shell expansions as a shell script writes them; a recipe doubles their `$`. */
const SHELL_EXPANSIONS = [
  "$(V)",
  `\${V}`,
  "`v`",
  "$(npm bin)",
  "$((1+2))",
  "$V",
  "$(echo b)",
  // A quote ends a parameter's name: the name glued after it is still part of the program.
  '"$V"',
  "$V''",
];
/** Make references, written as such in a recipe. */
const MAKE_REFERENCES = ["$(MV)", `\${MV}`, "$(call F,x)", "$(strip $(MV))"];
const SUFFIXES = ["", "", "", "/x", "@1"];
const PREFIXES = ["", "", "", "./node_modules/.bin/", "/opt/bin/"];
const LAUNCHERS = ["npx ", "npx ", "", "pnpm exec ", "chronic npx "];
const QUOTES = ["", "", "", "'", '"'];
/** Lines with no old name that may hide the lines after them from a careless reader. */
const NOISE = [
  "echo don't",
  'echo a$(echo "(")',
  'echo ")"',
  "echo $(echo b)",
  "foo `echo x` 'a;b'",
  'sh -c "foo $(echo (x))"',
  `echo \${V:-(}`,
  "x=1; foo \\",
  "  bar",
];

/** A piece of a word: an expansion of the dialect, or nothing. */
function expansionPiece(random: ReturnType<typeof picker>, kind: FuzzKind): string {
  if (!random.chance(0.35)) {
    return "";
  }
  const isMake = kind !== "script" && random.chance(0.4);
  return isMake ? random.pick(MAKE_REFERENCES) : random.pick(SHELL_EXPANSIONS);
}

/** The generator word of a case, as a shell writes it (make references stay marked). */
function generatorWord(random: ReturnType<typeof picker>, kind: FuzzKind): string {
  const body = [
    random.pick(PREFIXES),
    expansionPiece(random, kind),
    random.pick(NAMES),
    expansionPiece(random, kind),
  ].join("");
  const quote = random.pick(QUOTES);
  return `${quote}${body}${quote}${random.pick(SUFFIXES)}`;
}

/** A replacement function: a replacement string reads `$$` as one `$`. */
const DOUBLED_DOLLAR = (): string => "$$";

/** Shell text as a recipe writes it: each shell `$` doubled, make references kept. */
function asRecipeText(line: string): string {
  const parts = line.split(/(\$\(MV\)|\$\{MV\}|\$\(call F,x\)|\$\(strip \$\(MV\)\))/);
  return parts
    .map((part, index) => (index % 2 === 1 ? part : part.replaceAll("$", DOUBLED_DOLLAR)))
    .join("");
}

const MAKE_HEAD = "MV := %mv%\nF = %f$(1)%\n";

/** The file of a case of `kind` with `lines` of shell text. */
function caseFile(kind: FuzzKind, lines: readonly string[]): FuzzCase {
  if (kind === "script") {
    return { kind, path: "gen.sh", text: lines.map((line) => `${line}\n`).join("") };
  }
  const recipe = lines.map((line) => `\t${asRecipeText(line)}\n`).join("");
  if (kind === "recipe") {
    return { kind, path: "Makefile", text: `${MAKE_HEAD}gen:\n${recipe}` };
  }
  const evaluated = recipe.replaceAll("$", DOUBLED_DOLLAR);
  if (kind === "eval") {
    return {
      kind,
      path: "Makefile",
      text: `${MAKE_HEAD}define T\ngen:\n${evaluated}endef\n$(eval $(T))\n`,
    };
  }
  // An eval call that eval text makes: make expands the line twice before the shell gets it.
  const line = lines
    .map(asRecipeText)
    .join(" ; ")
    .replaceAll("$", () => "$$$$");
  return { kind, path: "Makefile", text: `${MAKE_HEAD}$(eval $$(eval gen: ; ${line}))\n` };
}

/** `count` seeded cases of `kind`. */
export function fuzzCases(kind: FuzzKind, seed: number, count: number): FuzzCase[] {
  const random = picker(seed);
  return Array.from({ length: count }, () => {
    const noise = Array.from({ length: random.chance(0.5) ? 1 : 0 }, () => random.pick(NOISE));
    const line = `${random.pick(LAUNCHERS)}${generatorWord(random, kind)} a.yaml -it`;
    return caseFile(kind, [...noise, line, ...noise]);
  });
}

/**
 * The functions of the oracle's shell: the launchers report the program they would run on fd 3,
 * a `-c` shell runs its text, and the commands that substitutions run, and the variables they
 * read, give a marker between `%`, so an expansion is seen in the program it is part of.
 */
const PREAMBLE = [
  'ran() { printf "\\nRAN %s\\n" "$1" >&3; }',
  'npx() { ran "$1"; }',
  'pnpm() { [ "$1" = exec ] && shift; ran "$1"; }',
  'chronic() { "$@"; }',
  'sh() { [ "$1" = -c ] && eval "$2"; }',
  'foo() { :; }; bar() { :; }; echo() { printf "%%e%%\\n"; }',
  "v() { printf %%v%%; }; V() { printf %%V%%; }; npm() { printf %%npm%%; }",
  "V=%pV%",
].join("\n");
const MISSING_RE = /: line \d+: (.*): (?:command not found|No such file or directory)$/;
const RAN_RE = /^RAN (.*)$/;
const ORACLE_TIMEOUT_MS = 5000;

/**
 * A launcher's package with its version left out: `npx openapi-typescript@7` runs the generator.
 * A path has no version (`npx ./bin/openapi-typescript@7` names a file).
 */
const VERSION_RE = /^([^/]+)@[^/@]*$/;

/** The programs that a run reports: launched ones on fd 3, missing ones on stderr. */
function ranPrograms(output: string, errors: string): string[] {
  const launched = output
    .split("\n")
    .flatMap((line) => RAN_RE.exec(line)?.[1] ?? [])
    .map((program) => program.replace(VERSION_RE, "$1"));
  const missing = errors.split("\n").flatMap((line) => MISSING_RE.exec(line)?.[1] ?? []);
  return [...launched, ...missing];
}

/** A folder with the case's file and the oracle's shell; the caller removes it. */
function oracleFolder(fuzz: FuzzCase): { folder: string; shell: string } {
  const folder = mkdtempSync(join(tmpdir(), "shell-fuzz-"));
  mkdirSync(dirname(join(folder, fuzz.path)), { recursive: true });
  writeFileSync(join(folder, fuzz.path), fuzz.text);
  const shell = join(folder, "oracle-shell");
  const run = `exec 3>&1; ${PREAMBLE.replaceAll("'", "'\\''")}`;
  writeFileSync(
    shell,
    `#!/bin/bash\nexec /bin/bash --norc --noprofile -c '${run}'$'\\n'"\${@: -1}"\n`,
  );
  chmodSync(shell, 0o755);
  return { folder, shell };
}

/**
 * Make's message for a file it cannot read (`*** missing separator.  Stop.`): such a file has
 * no programs to compare with, as make runs none of it.
 */
const MAKE_STOP_RE = /\*\*\* .*Stop\.$/m;

/**
 * The programs the case's file runs, by real bash and GNU make (`make`), or undefined when
 * there is no make or make cannot read the file.
 */
export function oraclePrograms(fuzz: FuzzCase, make: string | undefined): string[] | undefined {
  const { folder, shell } = oracleFolder(fuzz);
  const env = { PATH: "/nonexistent", HOME: folder, LC_ALL: "C" };
  const options = { cwd: folder, encoding: "utf8" as const, env, timeout: ORACLE_TIMEOUT_MS };
  try {
    const run =
      fuzz.kind === "script"
        ? spawnSync(shell, ["-c", fuzz.text], options)
        : make === undefined
          ? undefined
          : spawnSync(make, ["-i", "-s", `SHELL=${shell}`, "gen"], options);
    return run === undefined || MAKE_STOP_RE.test(run.stderr)
      ? undefined
      : ranPrograms(run.stdout, run.stderr);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const basename = (program: string): string => program.split("/").at(-1) ?? "";
/** A program whose name is written plainly: no expansion's marker and no quote. */
const isPlain = (program: string): boolean => !/[%"']/.test(program);

/** The broken properties of one case, given what the oracle says and what the tool did. */
export function brokenProperties(
  fuzz: FuzzCase,
  programs: readonly string[],
  tool: ToolResult,
): string[] {
  const generators = programs.filter((program) => basename(program) === GENERATOR);
  const broken: string[] = tool.isFailed === true ? ["the tool failed"] : [];
  if (generators.length > 0 && !tool.isRenamed && tool.stepCount === 0) {
    broken.push(`silent miss: runs ${generators.join(", ")}`);
  }
  if (tool.isRenamed && !generators.some(isPlain)) {
    broken.push(`false rename: runs ${programs.join(", ") || "nothing"}`);
  }
  for (const word of tool.words) {
    if (!isWholeWordIn(fuzz.text, word) || word.includes(EXPANSION_MASK)) {
      broken.push(`step word is no whole word of the file: ${JSON.stringify(word)}`);
    }
  }
  return broken;
}

/**
 * What may stand before or after a whole word: the text's ends, a blank, an operator, or the
 * quote of a quoted command line whose own words a step names (`npx 'openapi-typescript$(V)'`).
 */
const WORD_EDGE_RE = /^[\s;&|()'"`]?$/;

/**
 * Whether `word` is written in `text` as a whole word. A part of a word is a substring too
 * (`$$(B)openapi-typescript` of `$$$$(B)openapi-typescript`), which a substring check passed.
 */
function isWholeWordIn(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    const before = text[at - 1] ?? "";
    const after = text[at + word.length] ?? "";
    if (WORD_EDGE_RE.test(before) && WORD_EDGE_RE.test(after)) {
      return true;
    }
  }
  return false;
}
