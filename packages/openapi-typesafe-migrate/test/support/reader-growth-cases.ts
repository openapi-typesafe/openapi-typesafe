import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";
import { adversarialPieces } from "./shell-grammar.js";

/**
 * One growth case for each reader of shell text, on adversarial text from the grammar of
 * shell-grammar.ts: N pieces as short lines and N more as one long line, so work that grows with
 * the square of the lines or of a line shows. work-growth.test.ts counts blocks, bytes and the
 * work inside built-ins of each.
 */

const SEED = 7;
const PIECES_PER_LINE = 8;
const MANIFEST = { devDependencies: { "openapi-typescript": "^7.0.0" } };

/** The lines of a case of `size` pieces: short lines, then one long line. */
function caseLines(size: number): string[] {
  const pieces = adversarialPieces(SEED, 2 * size);
  const lines: string[] = [];
  for (let at = 0; at < size; at += PIECES_PER_LINE) {
    lines.push(pieces.slice(at, at + PIECES_PER_LINE).join(" "));
  }
  lines.push(pieces.slice(size).join(" "));
  return lines;
}

/** The manual steps of a dry run over a project, with `unlisted` files that git ignores. */
export async function stepsOf(
  project: Readonly<Record<string, string>>,
  unlisted: Readonly<Record<string, string>> = {},
): Promise<number> {
  const files = { "package.json": JSON.stringify(MANIFEST), ...project };
  const migration = await migrateProject(
    {
      files: new InMemoryProjectFiles(files, [], {}, unlisted),
      rewriter: new StubCallbackRewriter(),
      scanner: new QuotedStringScanner(),
      readers: { json: createJsonTextReader(), yaml: createYamlTextReader() },
      logger: new RecordingLogger(),
    },
    { version: "1.0.0", isWrite: false },
  );
  return migration.files.reduce((count, report) => count + report.manualSteps.length, 0);
}

const indented = (lines: readonly string[], indent: string): string =>
  lines.map((line) => `${indent}${line}\n`).join("");

/** A reader's file of a case: its path and text, from the lines of the case. */
export type ReaderFile = (lines: readonly string[]) => Readonly<Record<string, string>>;

export const READER_FILES: Readonly<Record<string, ReaderFile>> = {
  "a shell script": (lines) => ({ "gen.sh": indented(lines, "") }),
  "package.json scripts": (lines) => ({
    "package.json": JSON.stringify({
      ...MANIFEST,
      scripts: Object.fromEntries(lines.map((line, index) => [`s${index}`, line])),
    }),
  }),
  "Makefile recipes": (lines) => ({ Makefile: `gen:\n${indented(lines, "\t")}` }),
  "Makefile eval text": (lines) => ({
    Makefile: `define T\ngen:\n${indented(lines, "\t")}endef\n$(eval $(T))\n`,
  }),
  "justfile recipes": (lines) => ({ justfile: `gen:\n${indented(lines, "    ")}` }),
  "Dockerfile RUN lines": (lines) => ({ Dockerfile: `FROM node\n${indented(lines, "RUN ")}` }),
  "GitHub workflow steps": (lines) => ({
    ".github/workflows/ci.yml": `on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: |\n${indented(lines, "          ")}`,
  }),
  "GitLab CI scripts": (lines) => ({
    ".gitlab-ci.yml": `a:\n  script:\n    - |\n${indented(lines, "      ")}`,
  }),
  "compose commands": (lines) => ({
    "compose.yaml": `services:\n  a:\n    image: node\n    command: |\n${indented(lines, "      ")}`,
  }),
};

/** A case of a reader of listed files. */
const listedCase = (file: ReaderFile) => (size: number) => stepsOf(file(caseLines(size)));

/** The case of an ignored file that a Makefile includes, read for the old names it holds. */
const ignoredCase = (size: number) =>
  stepsOf(
    { Makefile: "-include .env\ngen:\n\t$(GEN) a.yaml -it\n" },
    {
      ".env": caseLines(size)
        .map((line, index) => `A${index} := ${line}\n`)
        .join(""),
    },
  );

/**
 * Substitutions nested in one another (`$("$(…)")`) around the generator: each level is read as
 * a command line of its own, which reads its text again, so the depth is bounded.
 */
const nestedCase = (size: number) =>
  stepsOf({ "gen.sh": `${'"$('.repeat(size)}npx openapi-typescript a.yaml${')"'.repeat(size)}\n` });

/**
 * Substitutions in the words of parameter expansions nested in one another (`${x:-$(…)}`): the
 * syntax check reads each substitution once, however many levels look into it.
 */
const nestedWordCase = (size: number) =>
  stepsOf({
    "gen.sh": `${"${x:-$(".repeat(size)}npx openapi-typescript a.yaml${")}".repeat(size)}\n`,
  });

/** The growth case of each reader, by its name. */
export const READER_GROWTH_CASES: Readonly<Record<string, (size: number) => Promise<number>>> = {
  ...Object.fromEntries(
    Object.entries(READER_FILES).map(([name, file]) => [name, listedCase(file)]),
  ),
  "an ignored file": ignoredCase,
  "nested substitutions of a shell script": nestedCase,
  "substitutions in nested parameter words of a shell script": nestedWordCase,
};
