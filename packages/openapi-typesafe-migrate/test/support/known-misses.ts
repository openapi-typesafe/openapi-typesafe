import { caseFile, type FuzzCase, type FuzzKind } from "./shell-fuzz.js";

/**
 * The broken fuzz properties of the current readers (ADR-048), each with the step that removes
 * it. An entry exempts one property only, and only in a case whose generator command or noise
 * line is the one it names, so the other cases keep every check. A listed miss that its witness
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
 * `$NAME`, a backquoted command or a just interpolation.
 */
export const EXPANSION_PATTERN =
  "(?:\\$+\\((?:[^()]|\\([^()]*\\))*\\)|\\$+\\{[^}]*\\}|\\$+\\w+|`[^`]*`|\\{\\{[^}]*\\}\\})";
const SILENT_MISS = /^silent miss/;
const FALSE_RENAME = /^false rename/;
const ANY_MISS = /^(?:false rename|silent miss)/;
/** Noise lines that bash cannot parse, so a shell that reads them with the generator runs nothing. */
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
const CASE_IN_SUBSTITUTION = 'echo "$(case x in x) npx "openapi-typescript" a.yaml -it;; esac)"';

export const KNOWN_OLD_READER_MISSES: readonly KnownMiss[] = [
  ...perStep(
    {
      rule: "ADR-048: glue is read on parts, so a name glued after an expansion gets a step",
      property: SILENT_MISS,
      generator: new RegExp(`/["']*(?:${EXPANSION_PATTERN}["']*)+openapi-typescript`),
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
      generator: new RegExp(`/openapi-[\\w-]*["']*${EXPANSION_PATTERN}`),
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
      property: ANY_MISS,
      generator: /\\\$\(/,
    },
    {
      2: witness("script", ESCAPED),
      3: witness("just", ESCAPED),
      4: witness(
        "oneshell",
        'cat <<EOF | sh\nnpx ./node_modules/.bin/"\\$(V)"openapi-typescript"$V" a.yaml -it\nEOF',
      ),
    },
  ),
  ...perStep(
    {
      rule: "ADR-048: the structure scan reads case patterns, so their ) closes no $(",
      property: SILENT_MISS,
      generator: /\$\(case /,
    },
    { 2: witness("script", CASE_IN_SUBSTITUTION), 4: witness("recipe", CASE_IN_SUBSTITUTION) },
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
  {
    rule: "ADR-048: a recipe under .ONESHELL is one EmbeddedScript in whole mode",
    step: 4,
    property: ANY_MISS,
    generator: /^: <<'EOF'/,
    noise: BROKEN_NOISE,
    kinds: ["oneshell"],
    witness: witness("oneshell", `: <<'EOF'\n${PLAIN}\nEOF`),
  },
  {
    rule: "ADR-048: eval is expand and parse, so a substitution in eval text is read",
    step: 4,
    property: SILENT_MISS,
    generator: /X=\$\(/,
    kinds: ["eval", "nested", "define"],
    witness: witness("nested", "X=$(chronic npx openapi-typescript a.yaml -it)"),
  },
  {
    rule: "ADR-048: eval is expand and parse, so a make reference and glue in eval text are parts",
    step: 4,
    property: SILENT_MISS,
    generator: new RegExp(
      `${EXPANSION_PATTERN}["']*openapi-|openapi-[\\w-]*["']*${EXPANSION_PATTERN}`,
    ),
    kinds: ["eval", "nested", "define"],
    witness: witness("eval", '(chronic npx "$V"openapi-typescript@1 a.yaml -it)'),
  },
];

/** Whether `miss` names the generator command or a noise line of `fuzz`. */
const namesCase = (miss: KnownMiss, fuzz: FuzzCase): boolean =>
  (miss.generator?.test(fuzz.generator) ?? false) ||
  fuzz.noise.some((line) => miss.noise?.includes(line) ?? false);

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
