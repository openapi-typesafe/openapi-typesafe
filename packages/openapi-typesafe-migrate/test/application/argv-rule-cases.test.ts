import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The acceptance cases of stage (c) of ADR-048 (the argv rule, an allow-list): the silent inputs
 * of the design review, where rc.16 renamed a command with a word after it that may hold old
 * flags, now keep the name with a step; and the guards that the rule loses no rename the
 * earlier readers proved (`--output=$OUT`, an open spec alone, a glob, a redirect).
 */

const OLD_NAME = "openapi-typescript";
const NEW_NAME = "openapi-typesafe";
const DOLLAR = "$";
const NPX = `npx ${OLD_NAME}`;

/** A package.json with the old generator and one script. */
const manifest = (gen: string): string =>
  JSON.stringify({ devDependencies: { [OLD_NAME]: "^7" }, scripts: { gen } });

/** A GitHub workflow that runs a text in one step, with a shell if one is named. */
const workflow = (run: string, shell?: string): string =>
  ["on: push", "jobs:", "  a:", "    runs-on: ubuntu-latest", "    steps:", "      - run: |"]
    .concat(run.split("\n").map((line) => `          ${line}`))
    .concat(shell === undefined ? [] : [`        shell: ${shell}`])
    .join("\n")
    .concat("\n");

/** Whether the migration renamed the generator in any file, and whether it gave any step. */
async function outcomeOf(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile(files, {});
  const isRenamed = Object.entries(result.files).some(
    ([path, text]) => path !== "package.json" && text.includes(NEW_NAME),
  );
  const isScriptRenamed = JSON.parse(result.files["package.json"] ?? "{}").scripts?.gen;
  const renamed = isRenamed || String(isScriptRenamed).includes(NEW_NAME);
  return { renamed, steps: result.allSteps.map(({ kind }) => kind) };
}

const STEP_CASES: readonly [string, Readonly<Record<string, string>>][] = [
  ["s-flags-before-spec", { "gen.sh": `${NPX} ${DOLLAR}FLAGS a.yaml -o x.ts\n` }],
  ["s-flags-before-spec-gha", { ".github/workflows/a.yml": workflow(`${NPX} $FLAGS a.yaml`) }],
  ["s-flags-before-spec-make", { Makefile: `gen:\n\t${NPX} $(FLAGS) a.yaml -o x.ts\n` }],
  // An unknown option's placeholder value is no safe text.
  ["b-unknown-placeholder", { "gen.sh": `${NPX} a.yaml --path-params-as-type @F@\n` }],
  // make joins the sets of `ifdef` into one value (` -i  -x`); each word may meet the `t`.
  [
    "g-make-two",
    { Makefile: `ifdef X\nF := -i\nelse\nF := -x\nendif\ngen:\n\t${NPX} a.yaml $(F)t\n` },
  ],
  [
    "s-flags-before-spec-two-files",
    {
      "ci/env.sh": "export FLAGS=-it\n",
      "gen.sh": `${NPX} ${DOLLAR}FLAGS a.yaml -o x.ts\n`,
    },
  ],
  ["t-flags-first-braced", { "gen.sh": `${NPX} ${DOLLAR}{FLAGS:-} a.yaml -o x.ts\n` }],
  ["t-value-opt-then-flags", { "gen.sh": `${NPX} -o x.ts ${DOLLAR}FLAGS a.yaml\n` }],
  [
    "t-flags-first-cmdline",
    {
      "package.json": manifest("FLAGS=-it bash gen.sh"),
      "gen.sh": `${NPX} $FLAGS a.yaml\n`,
    },
  ],
  [
    "s-cmd-percent",
    {
      ".github/workflows/a.yml": workflow(`set F=-it\n${NPX} a.yaml -o x.ts %F%`, "cmd"),
    },
  ],
  ["s-npm-percent", { "package.json": manifest(`${OLD_NAME} a.yaml -o x.ts %GEN_FLAGS%`) }],
  ["t-percent-both", { "package.json": manifest(`set F=-it&& ${OLD_NAME} a.yaml -o x.ts %F%`) }],
  ["s-at-placeholder", { "gen.sh": `${NPX} a.yaml -o x.ts @FLAGS@\n` }],
  ["s-under-placeholder", { "gen.sh": `${NPX} a.yaml -o x.ts __FLAGS__\n` }],
  [
    "s-azure-runtime",
    {
      "azure-pipelines.yml": `steps:\n  - script: ${NPX} a.yaml -o x.ts $[variables.flags]\n`,
    },
  ],
  [
    "s-buildkite",
    {
      ".buildkite/pipeline.yml": `steps:\n  - env:\n      F: -it\n    command: ${NPX} a.yaml $$F\n`,
    },
  ],
  [
    "s-buildkite-string",
    { ".buildkite/pipeline.yml": `steps:\n  - command: ${NPX} a.yaml "$$F"\n` },
  ],
  [
    "s-jinja",
    {
      "templates/gen.yml": `run: ${NPX} a.yaml {% if immutable %}-it{% endif %}\n`,
    },
  ],
  [
    "s-helm-list",
    {
      "charts/t/job.yaml":
        'spec:\n  containers:\n    - command: [npx, openapi-typescript, a.yaml, "{{ .Values.flag }}"]\n',
    },
  ],
  ["f-second-spec-var", { "gen.sh": `${NPX} a.yaml "${DOLLAR}SECOND.yaml" -o out/\n` }],
];

const RENAMED_CASES: readonly [string, Readonly<Record<string, string>>][] = [
  ["f-output-eq-var", { "gen.sh": `OUT=x.ts\n${NPX} a.yaml --output=${DOLLAR}OUT\n` }],
  ["f-auth-eq", { "gen.sh": `${NPX} https://x.dev/openapi.json --auth=$TOKEN -o x.ts\n` }],
  // A boolean takes a next `true` or `false` as its value (real corpus, stage c).
  ["b-boolean-false", { "package.json": manifest(`${OLD_NAME} a.yaml --enum true -o x.ts`) }],
  ["b-boolean-short", { "gen.sh": `${NPX} a.yaml -t false --default-non-nullable false\n` }],
  // Safe text is no old flag wherever it stands (africledev/numberama, njydsz/ydsz-plane).
  ["b-boolean-other-word", { "package.json": manifest(`${OLD_NAME} a.yaml --export-type type`) }],
  ["b-unknown-false", { "gen.sh": `${NPX} a.yaml --path-params-as-hash-map false\n` }],
  // `npm exec` takes the `--` as its own (RedHatInsights/uhc-portal).
  ["b-npm-exec-dashes", { Makefile: `gen:\n\tnpm exec ${OLD_NAME} -- a.yaml -o x.ts --enum\n` }],
  // The CLI reads the rest of a short option's word as its value.
  ["gl-open-dash-o-glued", { "gen.sh": `${NPX} a.yaml -o${DOLLAR}1\n` }],
  // An escaped comma makes no brace list: the generator gets the one word `-{x,it}`.
  ["br-escaped", { "gen.sh": `${NPX} a.yaml -{x\\,it}\n` }],
  [
    "f-spec-env",
    {
      "gen.sh": `${NPX} "${DOLLAR}API_URL/openapi.json" -o "${DOLLAR}OUT_DIR/x.ts"\n`,
    },
  ],
  [
    "f-spec-loop",
    {
      "gen.sh": `for f in specs/*.yaml; do\n  ${NPX} "$f" --output="src/$(basename "$f" .yaml).ts"\ndone\n`,
    },
  ],
  ["f-glob", { "package.json": manifest(`${OLD_NAME} "specs/**/*.yaml" --output src/`) }],
  ["f-redirect", { "gen.sh": `${NPX} a.yaml > "${DOLLAR}OUT"\n` }],
  ["t-h-is-value-option", { "gen.sh": `${NPX} a.yaml -h ${DOLLAR}FLAGS -o x.ts\n` }],
  ["s-no-caller-numbered", { "gen.sh": `${NPX} "${DOLLAR}1" -o "${DOLLAR}2"\n` }],
  // The open spec alone, the risk the ADR names: the one free word is the spec.
  ["s-flags-only", { "gen.sh": `${NPX} ${DOLLAR}ARGS\n` }],
  ["unknown plain options", { "gen.sh": `${NPX} a.yaml --silent --prettier-config .prettierrc\n` }],
];

describe("migrateProject and the argv rule (stage c)", () => {
  it.each(STEP_CASES)("migrateProject keeps the name of %s with a step", async (_, files) => {
    const { renamed, steps } = await outcomeOf(files);

    expect(renamed).toBe(false);
    expect(steps.length).toBeGreaterThan(0);
  });

  it.each(RENAMED_CASES)("migrateProject renames %s", async (_, files) => {
    const { renamed } = await outcomeOf(files);

    expect(renamed).toBe(true);
  });

  // A word the rule refuses is no finding of its own: an old name there keeps its step, and the
  // value make may take from outside keeps its step too (wk222/xtv-taihang).
  it("migrateProject keeps the step of an old name after a program make may set outside", async () => {
    const files = {
      Makefile: `PNPM := pnpm\ngen:\n\t@$(PNPM) exec ${OLD_NAME} a.yaml -o x.ts\n`,
      "b/build.sh": `(cd x && make -j4 LDFLAGS="${DOLLAR}LDFLAGS")\n`,
    };

    const { steps } = await outcomeOf(files);

    expect(steps).toEqual(["old-name-in-command", "outside-make-value"]);
  });
});
