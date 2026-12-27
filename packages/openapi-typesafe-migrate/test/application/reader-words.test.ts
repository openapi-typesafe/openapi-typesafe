import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { fileMigrationFor } from "../../src/application/file-migrations.js";
import { NO_SOURCED_SCRIPTS } from "../../src/application/sourced-scripts.js";
import { NO_YAML_REACH } from "../../src/application/yaml-file-reach.js";
import { NO_CATALOG_PLAN } from "../../src/domain/catalog-plan.js";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { makefileMigrator } from "../../src/domain/makefile-migration.js";
import type { ManualStep } from "../../src/domain/migration-findings.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

/**
 * Every reader of shell text reads a word the same way (shell-word-parts.ts): a command
 * substitution, a backquoted one and a parameter are part of the word they are glued to, and a
 * step names the word as the file writes it. Each reader gets the same shell lines, written as
 * its file writes them: Makefiles and compose files write the shell's `$` as `$$`.
 */

const context = {
  version: "1.0.0",
  catalogs: NO_CATALOG_PLAN,
  manifests: [],
  aliases: [],
  apiDescriptionParts: new Set<string>(),
  yamlReach: NO_YAML_REACH,
  makefiles: makefileMigrator(NO_CALLED_MAKEFILES),
  linkedFiles: new Set<string>(),
  keptBodies: new Map(),
  heldValues: new Map(),
  sourcedScripts: NO_SOURCED_SCRIPTS,
  rewriter: new StubCallbackRewriter(),
  scanner: new QuotedStringScanner(),
  readers: { json: createJsonTextReader(), yaml: createYamlTextReader() },
};

// A function replacement: in a replacement string, `$$` stands for one `$`.
const doubledDollars = (line: string): string => line.replaceAll("$", () => "$$");

/** A reader: its file, the file's text around one shell line, and how it writes a `$`. */
interface Reader {
  readonly path: string;
  readonly file: (line: string) => string;
  readonly written: (line: string) => string;
}

const asWritten = (line: string): string => line;
const READERS: Readonly<Record<string, Reader>> = {
  "a shell script": { path: "gen.sh", file: (line) => `${line}\n`, written: asWritten },
  "package.json": {
    path: "package.json",
    file: (line) => JSON.stringify({ scripts: { gen: line } }),
    written: asWritten,
  },
  Makefile: { path: "Makefile", file: (line) => `gen:\n\t${line}\n`, written: doubledDollars },
  justfile: { path: "justfile", file: (line) => `gen:\n    ${line}\n`, written: asWritten },
  Dockerfile: {
    path: "Dockerfile",
    file: (line) => `FROM node\nRUN ${line}\n`,
    written: asWritten,
  },
  "a GitHub workflow": {
    path: ".github/workflows/ci.yml",
    file: (line) =>
      `on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: |\n          ${line}\n`,
    written: asWritten,
  },
  "GitLab CI": {
    path: ".gitlab-ci.yml",
    file: (line) => `a:\n  script:\n    - |\n      ${line}\n`,
    written: asWritten,
  },
  "a compose file": {
    path: "compose.yaml",
    file: (line) => `services:\n  a:\n    image: node\n    command: |\n      ${line}\n`,
    written: doubledDollars,
  },
};

const namedWord = (step: ManualStep): string | undefined =>
  step.kind === "old-name-in-command"
    ? step.word
    : step.kind === "old-package-file"
      ? step.path
      : undefined;

/** The text and the named words of one reader's file with `line`. */
function migratedLine(reader: Reader, line: string) {
  const text = reader.file(reader.written(line));
  const migration = fileMigrationFor(reader.path)?.(text, reader.path, context);
  const steps = migration?.manualSteps ?? [];
  return { isUnchanged: migration?.text === text, words: steps.map(namedWord) };
}

/** Shell lines, and the word each names (as the shell writes it), or none. */
const LINES: readonly (readonly [string, string | undefined])[] = [
  ["$(npm bin)/openapi-typescript a.yaml -it", "$(npm bin)/openapi-typescript"],
  ["`npm bin`/openapi-typescript a.yaml -it", "`npm bin`/openapi-typescript"],
  ["foo $(X)openapi-typescript a.yaml -it", "$(X)openapi-typescript"],
  [`foo \${X}openapi-typescript a.yaml -it`, `\${X}openapi-typescript`],
  ["foo `X`openapi-typescript a.yaml -it", "`X`openapi-typescript"],
  // A quote ends a parameter's name: the variable is X, and the name is glued after it.
  ['foo "$X"openapi-typescript a.yaml -it', '"$X"openapi-typescript'],
  ["foo $X''openapi-typescript a.yaml -it", "$X''openapi-typescript"],
  // In single quotes `$X` is text, so the program is named, and it is not the generator.
  ["foo '$X'openapi-typescript a.yaml -it", undefined],
  ["npx openapi-typescript$(V) a.yaml -it", "openapi-typescript$(V)"],
  [`npx openapi-typescript\${V} a.yaml -it`, `openapi-typescript\${V}`],
  ["npx openapi-typescript`v` a.yaml -it", "openapi-typescript`v`"],
];

/**
 * Paths through a folder whose name is an old package's with an expansion glued to it. The
 * policy of ADR-048 reports them (ADR-015), in every reader since step 4 moved make's to it.
 */
const GLUED_FOLDERS = ["foo openapi-fetch$(V)/x", "foo openapi-fetch`v`/x"];
const POLICY_READERS = new Set(Object.keys(READERS));

const CASES = Object.entries(READERS).flatMap(([name, reader]) =>
  LINES.map(([line, word]) => [name, line, reader, word] as const),
);

describe("the word a step names, in every reader", () => {
  it.each(CASES)("%s: %s", (_, line, reader, word) => {
    const migrated = migratedLine(reader, line);

    const expected = word === undefined ? [] : [reader.written(word)];
    expect(migrated).toEqual({ isUnchanged: true, words: expected });
  });
});

describe("a path through a glued package folder, in every reader", () => {
  it.each(Object.keys(READERS).flatMap((name) => GLUED_FOLDERS.map((line) => [name, line])))(
    "%s: %s",
    (name, line) => {
      const reader = READERS[name] as Reader;
      const migrated = migratedLine(reader, line);

      const words = POLICY_READERS.has(name) ? [reader.written(line.slice("foo ".length))] : [];
      expect(migrated).toEqual({ isUnchanged: true, words });
    },
  );
});

describe("a reference that the runner replaces, glued to a name", () => {
  const workflow = READERS["a GitHub workflow"] as Reader;

  // Blanks after the variable the reference is read as once parted it from the name.
  it.each([
    [`\${{ env.BIN }}/openapi-typescript a.yaml -it`, `\${{ env.BIN }}/openapi-typescript`],
    [`"\${{ env.BIN }}"openapi-typescript a.yaml -it`, `"\${{ env.BIN }}"openapi-typescript`],
    [`\${{ env.BIN }}openapi-typescript a.yaml -it`, `\${{ env.BIN }}openapi-typescript`],
  ])("a GitHub workflow names %s whole", (line, word) => {
    expect(migratedLine(workflow, line)).toEqual({ isUnchanged: true, words: [word] });
  });
});

describe("recipe lines", () => {
  // A recipe read as one shell text let the quote of `don't` hide the lines after it.
  it.each([
    ["Makefile", "gen:\n\techo don't\n\tnpx openapi-typescript a.yaml -it\n"],
    ["justfile", "gen:\n    echo don't\n    npx openapi-typescript a.yaml -it\n"],
  ])("a %s renames the generator after a line with an unclosed quote", (path, text) => {
    const migration = fileMigrationFor(path)?.(text, path, context);

    expect(migration?.text).toBe(
      text.replace("openapi-typescript a.yaml -it", "openapi-typesafe a.yaml --immutable"),
    );
  });
});
