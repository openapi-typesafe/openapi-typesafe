import { caseFile, type FuzzCase, type FuzzKind } from "./shell-fuzz.js";
import type { ProjectFiles } from "./shell-fuzz-tool.js";

/**
 * The broken fuzz properties of the current readers (ADR-048), each with the step that removes
 * it. An entry exempts one property only, and only in a case whose generator command and noise
 * line are the ones it names, so the other cases keep every check. A listed miss that its witness
 * no longer shows fails the fuzz test, so the list shrinks with each step.
 */

/** A broken property of the current readers that a later step of ADR-048 removes. */
export interface KnownMiss {
  readonly rule: `ADR-048: ${string}`;
  /** The step of ADR-048 that switches the path that has the miss. */
  readonly step: 2 | 3 | 4 | 5;
  /** The broken property, as brokenProperties words it. */
  readonly property: RegExp;
  /** The generator commands that show the miss, as the grammar writes them. */
  readonly generator?: RegExp;
  /** The noise lines that show the miss, exactly as the grammar writes them. */
  readonly noise?: readonly string[];
  readonly kinds?: readonly FuzzKind[];
  /** A case that shows the miss: the fuzz test wants it broken until the step removes it. */
  readonly witness: FuzzCase;
}

/**
 * One expansion as the grammar writes it: `$(…)` with one level of parentheses inside, `${…}`,
 * `$NAME` (the whole name: `$Vopenapi` is one variable), a backquoted command or a just
 * interpolation.
 */
export const EXPANSION_PATTERN =
  "(?:\\$+\\((?:[^()]|\\([^()]*\\))*\\)|\\$+\\{[^}]*\\}|\\$+\\w+\\b|`[^`]*`|\\{\\{[^}]*\\}\\})";
/** Quotes that join the pieces of one word. */
const QUOTES = "[\"']*";
/**
 * The generator's own name as a whole program word: no letter or dot before it, and after it only
 * quotes, expansions and a version up to the end of the word. A silent miss needs bash to run
 * the generator, so a name like `xopenapi-typescript`, `openapi-typescriptx`, `openapi-fetch` or
 * a path through `openapi-typescript/` is no silent miss, and no entry exempts it.
 */
const NAME_HEAD = "(?<![\\w.-])openapi-typescript";
const NAME_TAIL = `(?:["']|${EXPANSION_PATTERN})*(?:@\\d+)?(?=[\\s;)]|$)`;
const NAME = `${NAME_HEAD}${NAME_TAIL}`;
/**
 * An expansion that the shell makes, not make: the eval text keeps it for the shell, where the
 * current reader masks it. A make reference (`$(MV)`, `${MV}`, `$(call …)`, `$(strip …)`) is
 * filled before the shell reads the text, so its glue is the plain glue of the other entries.
 */
const SHELL_EXPANSION = `(?!\\$[({](?:MV\\b|call |strip ))${EXPANSION_PATTERN}`;
/**
 * A command whose program word ends in the generator's own name: launcher words, then one word
 * that may start with a path, quotes or expansions (`"/opt/bin/openapi-typescript"@1`).
 */
const PROGRAM = `(?:\\w+ )*?(?:${EXPANSION_PATTERN}|\\S)*?${NAME}`;
const SILENT_MISS = /^silent miss/;
const FALSE_RENAME = /^false rename/;
const ANY_MISS = /^(?:false rename|silent miss)/;
/** Noise lines bash cannot parse: a shell that reads one with the generator runs nothing. */
const BROKEN_NOISE = [
  `echo \${V`,
  "echo $((1",
  "A=(x",
  "echo `x",
  "echo $(x",
  "echo don't",
  'sh -c "foo $(echo (x))"',
];

/** The steps of ADR-048 that switch the readers of each kind (shell, just, make). */
const STEP_KINDS = {
  2: ["script"],
  3: ["just", "just-shebang"],
  4: ["recipe", "oneshell", "eval", "nested", "define"],
} as const satisfies Record<KnownMiss["step"] & (2 | 3 | 4), readonly FuzzKind[]>;

type MissRule = Omit<KnownMiss, "step" | "kinds" | "witness">;

/** One entry of `rule` per step whose kinds show it, each with its witness. */
const perStep = (
  rule: MissRule,
  witnesses: Partial<Record<2 | 3 | 4, FuzzCase>>,
  kinds?: readonly FuzzKind[],
): KnownMiss[] =>
  ([2, 3, 4] as const).flatMap((step) => {
    const witness = witnesses[step];
    const stepKinds = STEP_KINDS[step].filter((kind) => kinds?.includes(kind) ?? true);
    return witness === undefined ? [] : [{ ...rule, step, kinds: stepKinds, witness }];
  });

const witness = (kind: FuzzKind, generator: string, noise: readonly string[] = []): FuzzCase =>
  caseFile(kind, { generator, noise });
const GLUED_BEFORE = "npx ./node_modules/.bin/$(v)openapi-typescript a.yaml -it";
const ESCAPED = 'f() { "/opt/bin/"\\$(V)"openapi-typescript" a.yaml -it; }; f';
const PLAIN = "npx openapi-typescript a.yaml -it";
const CONTINUED_NOISE = "x=1; foo \\";
const CASE_IN_SUBSTITUTION = 'echo "$(case x in x) npx "openapi-typescript" a.yaml -it;; esac)"';

export const KNOWN_OLD_READER_MISSES: readonly KnownMiss[] = [
  ...perStep(
    {
      rule: "ADR-048: glue is read on parts, so a name glued after an expansion gets a step",
      property: SILENT_MISS,
      generator: new RegExp(`/${QUOTES}(?:${EXPANSION_PATTERN}${QUOTES})+${NAME}`),
    },
    {
      2: witness("script", GLUED_BEFORE),
      3: witness("just", GLUED_BEFORE),
      4: witness("recipe", GLUED_BEFORE),
    },
  ),
  ...perStep(
    {
      rule: "ADR-048: glue is read on parts, so a name in a path glued to an expansion gets a step",
      property: SILENT_MISS,
      generator: new RegExp(`/${NAME_HEAD}${QUOTES}${EXPANSION_PATTERN}${NAME_TAIL}`),
    },
    {
      2: witness("script", 'npx "/opt/bin/$((1+2))/openapi-typescript$(echo b)" a.yaml -it'),
      3: witness("just-shebang", "npx /opt/bin/{{JV}}/openapi-typescript{{JV}} a.yaml -it"),
      4: witness("oneshell", "npx /opt/bin/$(V)/openapi-typescript$(strip $(MV)) a.yaml -it"),
    },
  ),
  ...perStep(
    {
      rule: "ADR-048: an escaped \\$( is a literal part, so its word is no plain name",
      property: FALSE_RENAME,
      generator: /\\\$\(/,
    },
    { 2: witness("script", ESCAPED), 3: witness("just", ESCAPED) },
  ),
  {
    rule: "ADR-048: an escaped \\$( is a literal part, so its word is no plain name",
    step: 4,
    // Only a here-document piped to sh unescapes it, so bash runs a glued name the tool misses.
    property: ANY_MISS,
    generator: /^cat <<EOF \| sh\n[^\n]*\\\$\(/,
    kinds: ["oneshell"],
    witness: witness(
      "oneshell",
      'cat <<EOF | sh\nnpx ./node_modules/.bin/"\\$(V)"openapi-typescript"$V" a.yaml -it\nEOF',
    ),
  },
  ...perStep(
    {
      rule: "ADR-048: the structure scan reads case patterns, so their ) closes no $(",
      property: SILENT_MISS,
      generator: new RegExp(`\\$\\(case [^)]*\\) ${PROGRAM}`),
    },
    {
      2: witness("script", CASE_IN_SUBSTITUTION),
      3: witness("just", CASE_IN_SUBSTITUTION),
      4: witness("recipe", CASE_IN_SUBSTITUTION),
    },
  ),
  ...perStep(
    {
      rule: "ADR-048: an opener that nothing closes runs to the end of its text",
      property: FALSE_RENAME,
      // Only a shell that reads a noise line and the generator together runs nothing.
      noise: BROKEN_NOISE,
    },
    {
      2: witness("script", PLAIN, ["echo $((1"]),
      3: witness("just-shebang", PLAIN, ["A=(x"]),
      4: witness("nested", `(${PLAIN})`, [`echo \${V`]),
    },
    ["script", "just-shebang", "oneshell", "nested"],
  ),
  ...perStep(
    {
      rule: "ADR-048: a line continuation joins lines (POSIX 2.2.1): no command starts after one",
      // Joined to `foo \`, a `case` or a `(` is an argument and a syntax error: bash runs nothing.
      property: FALSE_RENAME,
      generator: /^(?:case |\()/,
      noise: [CONTINUED_NOISE],
    },
    {
      2: witness("script", `case x in x) ${PLAIN};; esac`, [CONTINUED_NOISE]),
      4: witness("oneshell", `(${PLAIN})`, [CONTINUED_NOISE]),
    },
    ["script", "oneshell"],
  ),
  {
    rule: "ADR-048: a just recipe with a shell shebang is one EmbeddedScript in step 3",
    step: 3,
    // Read line by line, the body of a here-document that runs nothing looks like a command.
    property: FALSE_RENAME,
    generator: new RegExp(`^: <<'EOF'\n${PROGRAM}`),
    kinds: ["just-shebang"],
    witness: witness("just-shebang", `: <<'EOF'\n${PLAIN}\nEOF`),
  },
  {
    rule: "ADR-048: a recipe under .ONESHELL is one EmbeddedScript in whole mode",
    step: 4,
    property: ANY_MISS,
    generator: new RegExp(`^: <<'EOF'\n${PROGRAM}`),
    kinds: ["oneshell"],
    witness: witness("oneshell", `: <<'EOF'\n${PLAIN}\nEOF`),
  },
  {
    rule: "ADR-048: eval is expand and parse, so a substitution in eval text is read",
    step: 4,
    property: SILENT_MISS,
    generator: new RegExp(`^X=\\$\\(${PROGRAM}`),
    kinds: ["eval", "nested", "define"],
    witness: witness("nested", "X=$(chronic npx openapi-typescript a.yaml -it)"),
  },
  {
    rule: "ADR-048: eval is expand and parse, so a make reference and glue in eval text are parts",
    step: 4,
    property: SILENT_MISS,
    generator: new RegExp(
      `${SHELL_EXPANSION}${QUOTES}/?${NAME}|${NAME_HEAD}${QUOTES}${SHELL_EXPANSION}${NAME_TAIL}`,
    ),
    kinds: ["eval", "nested", "define"],
    witness: witness("eval", '(chronic npx "$V"openapi-typescript@1 a.yaml -it)'),
  },
];

/** Whether `miss` names the generator command and a noise line of `fuzz`, each it keys to. */
const namesCase = (miss: KnownMiss, fuzz: FuzzCase): boolean =>
  (miss.generator !== undefined || miss.noise !== undefined) &&
  (miss.generator?.test(fuzz.generator) ?? true) &&
  (miss.noise === undefined || fuzz.noise.some((line) => miss.noise?.includes(line)));

/** The known miss that explains a broken property of a fuzz case, or undefined. */
export function knownOldReaderMiss(fuzz: FuzzCase, problem: string): string | undefined {
  const miss = KNOWN_OLD_READER_MISSES.find(
    (entry) =>
      entry.property.test(problem) &&
      namesCase(entry, fuzz) &&
      (entry.kinds === undefined || entry.kinds.includes(fuzz.kind)),
  );
  return miss === undefined ? undefined : `step ${miss.step}: ${miss.rule}`;
}

/**
 * A gap of the readers against ADR-015 that predates the refactor and that no fuzz property
 * shows, since the oracle sets no make variable from the environment: rc.16 and the base decide
 * the witness the same wrong way. The test wants the witness decided `now` until the step.
 */
export interface KnownGap {
  readonly rule: `ADR-015: ${string}`;
  readonly step: 4;
  /** A project of its own, or a recorded fixture project by its index. */
  readonly witness:
    | { readonly project: ProjectFiles; readonly path: string }
    | { readonly fixture: number; readonly path: string };
  readonly now: "nothing";
  readonly wanted: "reported";
}

const GAP_MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
const makefileGap = (makefile: string) => ({
  project: { files: { "package.json": GAP_MANIFEST, Makefile: makefile }, unlisted: {} },
  path: "Makefile",
});
const OUTSIDE_VALUE_RULE =
  "ADR-015: a make variable that only the environment or ?= sets may hold the generator, so " +
  "the flags after it are reported";

export const KNOWN_GAPS: readonly KnownGap[] = [
  {
    rule: `${OUTSIDE_VALUE_RULE} (a variable no line sets)`,
    step: 4,
    witness: makefileGap("gen:\n\t$(GEN) a.yaml -it\n"),
    now: "nothing",
    wanted: "reported",
  },
  {
    rule: `${OUTSIDE_VALUE_RULE} (a ?= value)`,
    step: 4,
    witness: makefileGap("GEN ?= npx foo\ngen:\n\t$(GEN) a.yaml -it\n"),
    now: "nothing",
    wanted: "reported",
  },
  {
    // 187 KB of assignments, then `sh:` and `$(DC) exec -it app sh` with DC set by no line.
    rule: `${OUTSIDE_VALUE_RULE} (fixture 132, after an -include and 18000 assignments)`,
    step: 4,
    witness: { fixture: 132, path: "Makefile" },
    now: "nothing",
    wanted: "reported",
  },
];
