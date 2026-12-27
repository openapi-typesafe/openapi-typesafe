import {
  BLOCK_WRAPPERS,
  FUZZ_EXPANSIONS,
  FUZZ_NAMES,
  FUZZ_PREFIXES,
  FUZZ_SUFFIXES,
  GLUE_SEPARATORS,
  JUST_INTERPOLATIONS,
  LAUNCHERS,
  LINE_WRAPPERS,
  MAKE_REFERENCES,
  NOISE_BLOCKS,
  NOISE_LINES,
  picker,
  QUOTES,
  SCRIPT_BLOCK_WRAPPERS,
  SCRIPT_LINE_WRAPPERS,
  SPLIT_NAMES,
  WINDOWS_PREFIXES,
  WINDOWS_SUFFIXES,
} from "./shell-grammar.js";

/**
 * A differential fuzz of the readers of shell text (shell-fuzz.test.ts, shell-fuzz-cli.ts).
 * Seeded cases put one generator command, in a structure (`case`, a function, a subshell, a
 * here-document piped to `sh`, an array, …) and among noise lines, into a shell script, a
 * Makefile recipe (line by line or under `.ONESHELL`), the text of a Makefile `$(eval …)`, an
 * eval call in eval text, a `define` inside eval text, or a justfile recipe (line by line or with
 * a shebang). Real bash 5 and GNU make decide which programs the file runs
 * (shell-fuzz-oracle.ts), and the tool must agree (`brokenProperties`).
 */

/** Where a generator line is written. */
export type FuzzKind =
  | "script"
  | "recipe"
  | "oneshell"
  | "eval"
  | "nested"
  | "define"
  | "just"
  | "just-shebang"
  | "dockerfile"
  | "ci"
  | "split";

export const FUZZ_KINDS: readonly FuzzKind[] = [
  "script",
  "recipe",
  "oneshell",
  "eval",
  "nested",
  "define",
  "just",
  "just-shebang",
  "dockerfile",
  "ci",
  "split",
];

/**
 * One case: its kind, the file that holds the lines, and for a case that no make runs, the
 * scripts that bash runs as the tool that reads the file would give them to it.
 */
export interface FuzzCase {
  readonly kind: FuzzKind;
  readonly path: string;
  readonly text: string;
  readonly scripts?: readonly string[];
  /** The generator command as the grammar wrote it, before the file's dialect escapes it. */
  readonly generator: string;
  /** The noise lines written around the generator command, as the grammar wrote them. */
  readonly noise: readonly string[];
}

type Random = ReturnType<typeof picker>;

const MAKE_KINDS: ReadonlySet<FuzzKind> = new Set([
  "recipe",
  "oneshell",
  "eval",
  "nested",
  "define",
]);
const JUST_KINDS: ReadonlySet<FuzzKind> = new Set(["just", "just-shebang"]);
/** Kinds whose lines one shell reads whole, so a structure may span lines. */
const WHOLE_KINDS: ReadonlySet<FuzzKind> = new Set(["script", "oneshell", "just-shebang", "ci"]);
/** Kinds of step 3 of ADR-048, whose generator words may be Windows paths. */
const WINDOWS_KINDS: ReadonlySet<FuzzKind> = new Set(["dockerfile", "ci"]);
const CRLF_RATE = 0.1;

/** A piece of a word: an expansion of the dialect, or nothing. */
function expansionPiece(random: Random, kind: FuzzKind): string {
  if (!random.chance(0.35)) {
    return "";
  }
  if (MAKE_KINDS.has(kind) && random.chance(0.4)) {
    return random.pick(MAKE_REFERENCES);
  }
  if (JUST_KINDS.has(kind) && random.chance(0.4)) {
    return random.pick(JUST_INTERPOLATIONS);
  }
  return random.pick(FUZZ_EXPANSIONS);
}

/**
 * The generator word of a case, as a shell writes it (make references stay marked). A `split`
 * case writes the name in pieces that the shell joins (ADR-048, step 3 review round 9).
 */
function generatorWord(random: Random, kind: FuzzKind): string {
  if (kind === "split") {
    return `${random.pick(FUZZ_PREFIXES)}${random.pick(SPLIT_NAMES)}${random.pick(FUZZ_SUFFIXES)}`;
  }
  const before = expansionPiece(random, kind);
  const isWindows = WINDOWS_KINDS.has(kind);
  const body = [
    random.pick(isWindows ? WINDOWS_PREFIXES : FUZZ_PREFIXES),
    before,
    before === "" ? "" : random.pick(GLUE_SEPARATORS),
    random.pick(FUZZ_NAMES),
    expansionPiece(random, kind),
  ].join("");
  const quote = random.pick(QUOTES);
  return `${quote}${body}${quote}${random.pick(isWindows ? WINDOWS_SUFFIXES : FUZZ_SUFFIXES)}`;
}

/** Whether a line has as many `)` as `(`: make ends an eval call at the first one too many. */
const isBalanced = (line: string): boolean => line.split("(").length === line.split(")").length;

/**
 * The pieces a kind picks from: the eval call of eval text (`nested`) is one line of make text, so
 * a piece whose parentheses do not pair would leave make nothing to read.
 */
const piecesOf = (kind: FuzzKind, pieces: readonly string[]): readonly string[] =>
  kind === "nested" ? pieces.filter(isBalanced) : pieces;

/** The structures a kind puts the generator command in, of one line or of several. */
function wrappersOf(kind: FuzzKind, isBlock: boolean): readonly string[] {
  const shared = isBlock ? BLOCK_WRAPPERS : LINE_WRAPPERS;
  if (kind !== "script") {
    return shared;
  }
  return [...shared, ...(isBlock ? SCRIPT_BLOCK_WRAPPERS : SCRIPT_LINE_WRAPPERS)];
}

/** The generator command in a structure: one of a line, or of several lines for a whole kind. */
function generatorCommand(random: Random, kind: FuzzKind): string {
  const command = `${random.pick(LAUNCHERS)}${generatorWord(random, kind)} a.yaml -it`;
  const isBlock = WHOLE_KINDS.has(kind) && random.chance(0.25);
  const wrapper = random.pick(piecesOf(kind, wrappersOf(kind, isBlock)));
  return wrapper.replace("CMD", () => command);
}

/** Noise for a case: none or one line, or a block of lines for a whole kind. */
function noise(random: Random, kind: FuzzKind): string[] {
  if (!random.chance(0.5)) {
    return [];
  }
  const isBlock = WHOLE_KINDS.has(kind) && random.chance(0.25);
  return [random.pick(piecesOf(kind, isBlock ? NOISE_BLOCKS : NOISE_LINES))];
}

/** A replacement function: a replacement string reads `$$` as one `$`. */
const DOUBLED_DOLLAR = (): string => "$$";
const MAKE_REFERENCE_RE = /(\$\(MV\)|\$\{MV\}|\$\(call F,x\)|\$\(strip \$\(MV\)\))/;

/** Shell text as a recipe writes it: each shell `$` doubled, make references kept. */
function asRecipeText(line: string): string {
  return line
    .split(MAKE_REFERENCE_RE)
    .map((part, index) => (index % 2 === 1 ? part : part.replaceAll("$", DOUBLED_DOLLAR)))
    .join("");
}

const MAKE_HEAD = "MV := %mv%\nF = %f$(1)%\n";
const JUST_HEAD = 'JV := "%jv%"\n';
const JUST_VALUE_RE = /\{\{JV\}\}/g;
const SHEBANG = "#!/usr/bin/env bash";

const recipeOf = (lines: readonly string[]): string =>
  lines
    .flatMap((line) => line.split("\n"))
    .map((line) => `\t${asRecipeText(line)}\n`)
    .join("");

/** The Makefile of a case of a make kind. */
function makefileText(kind: FuzzKind, lines: readonly string[]): string {
  const recipe = recipeOf(lines);
  const evaluated = recipe.replaceAll("$", DOUBLED_DOLLAR);
  if (kind === "recipe") {
    return `${MAKE_HEAD}gen:\n${recipe}`;
  }
  if (kind === "oneshell") {
    return `${MAKE_HEAD}.ONESHELL:\ngen:\n${recipe}`;
  }
  if (kind === "eval") {
    return `${MAKE_HEAD}define T\ngen:\n${evaluated}endef\n$(eval $(T))\n`;
  }
  if (kind === "define") {
    // Make expands T for the outer eval and U for the inner one: each level doubles every `$`.
    const twice = evaluated.replaceAll("$", DOUBLED_DOLLAR);
    return `${MAKE_HEAD}define T\ndefine U\ngen:\n${twice}endef\nendef\n$(eval $(T))\n$(eval $(U))\n`;
  }
  // An eval call that eval text makes: make expands the line twice before the shell gets it.
  const line = lines
    .map(asRecipeText)
    .join(" ; ")
    .replaceAll("$", () => "$$$$");
  return `${MAKE_HEAD}$(eval $$(eval gen: ; ${line}))\n`;
}

/** The justfile of a case of a just kind, and the scripts just gives to the shell. */
function justfileCase(kind: FuzzKind, lines: readonly string[]) {
  const body = lines.flatMap((line) => line.split("\n"));
  const shebang = kind === "just-shebang" ? [SHEBANG] : [];
  const text = `${JUST_HEAD}gen:\n${[...shebang, ...body].map((line) => `    ${line}\n`).join("")}`;
  const filled = body.map((line) => line.replace(JUST_VALUE_RE, "%jv%"));
  return { text, scripts: kind === "just" ? filled : [filled.join("\n")] };
}

const DOCKER_HEAD = "FROM node:22\n";
const WORKFLOW_HEAD = "jobs:\n  gen:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n";
const BLOCK_INDENT = "          ";

/** The Dockerfile of a case: a shell-form RUN per line, each run by a shell of its own. */
function dockerfileCase(lines: readonly string[]) {
  const body = lines.flatMap((line) => line.split("\n")).filter((line) => line.trim() !== "");
  const text = `${DOCKER_HEAD}${body.map((line) => `RUN ${line}\n`).join("")}`;
  return { text, scripts: body };
}

/** The GitHub workflow of a case: one `run` block scalar that one bash reads whole. */
function workflowCase(lines: readonly string[]) {
  const body = lines.flatMap((line) => line.split("\n"));
  const indented = body.map((line) => (line === "" ? "\n" : `${BLOCK_INDENT}${line}\n`));
  return { text: `${WORKFLOW_HEAD}${indented.join("")}`, scripts: [`${body.join("\n")}\n`] };
}

/** The generator command and the noise lines around it. */
interface CaseLines {
  readonly generator: string;
  readonly noise: readonly string[];
}

/** The file of a case of `kind` with the noise written before and after the generator. */
export function caseFile(kind: FuzzKind, lines: CaseLines, isCrlf = false): FuzzCase {
  const all = [...lines.noise, lines.generator, ...lines.noise];
  const ends = (text: string): string => (isCrlf ? text.replaceAll("\n", "\r\n") : text);
  if (kind === "script" || kind === "split") {
    const text = all.map((line) => `${line}\n`).join("");
    return { kind, path: "gen.sh", text: ends(text), scripts: [text], ...lines };
  }
  if (JUST_KINDS.has(kind)) {
    const { text, scripts } = justfileCase(kind, all);
    return { kind, path: "justfile", text: ends(text), scripts, ...lines };
  }
  if (kind === "dockerfile" || kind === "ci") {
    const { text, scripts } = kind === "ci" ? workflowCase(all) : dockerfileCase(all);
    const path = kind === "ci" ? ".github/workflows/gen.yml" : "Dockerfile";
    return { kind, path, text: ends(text), scripts, ...lines };
  }
  return { kind, path: "Makefile", text: ends(makefileText(kind, all)), ...lines };
}

/** `count` seeded cases of `kind`. */
export function fuzzCases(kind: FuzzKind, seed: number, count: number): FuzzCase[] {
  const random = picker(seed);
  return Array.from({ length: count }, () => {
    const before = noise(random, kind);
    const generator = generatorCommand(random, kind);
    const isCrlf = kind !== "nested" && random.chance(CRLF_RATE);
    return caseFile(kind, { generator, noise: before }, isCrlf);
  });
}
