import { afterAll, describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { programFolders } from "../../src/application/direnv-start-paths.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { GENERATOR_COMMAND, MIGRATED_GENERATOR_COMMAND } from "../../src/domain/package-names.js";
import { scriptFindings } from "../../src/domain/shell-policy/script-findings.js";
import { type SourcedRead, SourcedScripts } from "../../src/domain/shell-policy/sourced-scripts.js";
import { applyTextEdits } from "../../src/domain/text-edits.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";
import { BASH5, bash5For } from "../support/bash-oracle.js";
import { argvRunner, renamedArgument, type ShellRun } from "../support/shell-argv.js";

/**
 * A variable that holds the bare generator name runs it where it is used as the program, so the
 * PATH rule reads each use (held-path-uses.ts), as the simplification's ninth round asked. A use
 * after a PATH change that may make the name run a wrapper keeps the variable whole: its value
 * and every use keep their names and flags, and one step at the value names the use. Bash 5
 * runs each script in a folder whose `bin` holds a wrapper that prints `wrapper` first.
 */

const WRAPPER = "wrapper";
/** A program of the generator's name that prints its name before its arguments. */
const named = (name: string) => `#!/bin/sh\nprintf '%s\\037' "${name}" "$@"\n`;
const FILES: Readonly<Record<string, string>> = {
  [GENERATOR_COMMAND]: named(GENERATOR_COMMAND),
  [MIGRATED_GENERATOR_COMMAND]: named(MIGRATED_GENERATOR_COMMAND),
  "bin/openapi-typescript": `#!/bin/sh\nprintf '${WRAPPER}\\037%s\\037' "$@"\n`,
  "tools/readme.txt": "tools\n",
  "path.env": "PATH=./bin:$PATH\n",
};
const SET = "GEN=openapi-typescript\n";
const USE = "$GEN a.yaml -it";

const siteOf = () => {
  const readOf = (path: string): SourcedRead => {
    const text = FILES[path];
    return text === undefined ? { kind: "missing" } : { kind: "read", text };
  };
  const programs = programFolders(new Set(Object.keys(FILES)));
  return { scripts: new SourcedScripts(readOf), folders: [""], programs };
};

const migrated = (text: string) => scriptFindings(text, () => "s.sh", { sourced: siteOf() });

interface HeldCase {
  readonly name: string;
  readonly text: string;
  readonly run?: ShellRun;
}

const KNOWN: readonly HeldCase[] = [
  { name: "a value with no PATH change", text: `${SET}${USE}\n` },
  {
    name: "a value after a folder with no wrapper",
    text: `${SET}export PATH="$PWD/tools:$PATH"\n${USE}\n`,
  },
  {
    name: "a runner in the value after a wrapper folder",
    text: `GEN="npx openapi-typescript"\nPATH=./bin:$PATH\n${USE}\n`,
  },
];

const WRAPPED: readonly HeldCase[] = [
  { name: "a use after an exported PATH", text: `${SET}export PATH="$PWD/bin:$PATH"\n${USE}\n` },
  { name: "a use with a PATH prefix", text: `${SET}PATH=./bin:$PATH ${USE}\n` },
  { name: "a use after a sourced file adds the folder", text: `${SET}. ./path.env\n${USE}\n` },
  {
    name: "a second use after the change",
    text: `${SET}$GEN b.yaml -it\n. ./path.env\n${USE}\n`,
  },
];

describe("a variable that holds the bare generator name, against bash 5", () => {
  const runner = BASH5 === undefined ? undefined : argvRunner(BASH5, FILES);
  afterAll(() => runner?.close());
  const runOf = (text: string, run: ShellRun = {}) => runner?.run(text, run) ?? [];

  it.for(KNOWN)("$name renames, and bash runs the renamed argv", (known, context) => {
    bash5For(context);
    const before = runOf(known.text, known.run);

    const found = migrated(known.text);

    expect(found.manualSteps).toEqual([]);
    expect(before).not.toContain(WRAPPER);
    expect(runOf(applyTextEdits(known.text, found.edits), known.run)).toEqual(
      before.map(renamedArgument),
    );
  });

  it.for(WRAPPED)("$name may run the wrapper", (wrapped, context) => {
    bash5For(context);

    expect(runOf(wrapped.text, wrapped.run)).toContain(WRAPPER);
  });

  it.each(WRAPPED)("$name keeps the value and every use, with one step", (wrapped) => {
    const found = migrated(wrapped.text);

    expect(found.edits).toEqual([]);
    expect(found.manualSteps).toEqual([
      expect.objectContaining({
        kind: "old-name-in-command",
        location: "s.sh",
        word: GENERATOR_COMMAND,
        searchPath: "wrapper",
        pathUse: "$GEN at s.sh",
      }),
    ]);
  });
});

const readers = { json: createJsonTextReader(), yaml: createYamlTextReader() };
const MANIFEST = JSON.stringify({ devDependencies: { [GENERATOR_COMMAND]: "7.0.0" } });

/** The steps and the written files of a project with a wrapper in `bin`. */
async function migrateFiles(files: Readonly<Record<string, string>>) {
  const fake = new InMemoryProjectFiles({
    "package.json": MANIFEST,
    "bin/openapi-typescript": "#!/bin/sh\n",
    ...files,
  });
  const result = await migrateProject(
    {
      files: fake,
      rewriter: new StubCallbackRewriter(),
      scanner: new QuotedStringScanner(),
      readers,
      logger: new RecordingLogger(),
    },
    { version: "1.0.0", isWrite: true },
  );
  const [path = ""] = Object.keys(files);
  const report = result.files.find((file) => file.path === path);
  return { report, text: fake.files.get(path), before: files[path] };
}

describe("a variable of another format that holds the bare generator name", () => {
  it.each([
    [
      "a Makefile",
      "Makefile",
      "GEN := openapi-typescript\ngen:\n\tPATH=./bin:$$PATH; $(GEN) a.yaml -it\n",
      "$(GEN)",
    ],
    [
      "a workflow env",
      ".github/workflows/a.yml",
      "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    env:\n      GEN: openapi-typescript\n" +
        "    steps:\n      - run: |\n          PATH=./bin:$PATH\n          $GEN a.yaml -it\n",
      "$GEN",
    ],
    [
      "GitLab variables",
      ".gitlab-ci.yml",
      "variables:\n  GEN: openapi-typescript\njob:\n  script:\n    - PATH=./bin:$PATH\n    - $GEN a.yaml -it\n",
      "$GEN",
    ],
    [
      "a Dockerfile ENV",
      "Dockerfile",
      "FROM node\nENV GEN=openapi-typescript\nRUN PATH=./bin:$PATH; $GEN a.yaml -it\n",
      "$GEN",
    ],
    [
      "a justfile variable",
      "justfile",
      'gen := "openapi-typescript"\nbuild:\n    PATH=./bin:$PATH; {{gen}} a.yaml -it\n',
      "{{gen}}",
    ],
  ])("%s keeps the value and its use, with one step at the value", async (_, path, text, use) => {
    const { report, text: written, before } = await migrateFiles({ [path]: text });

    expect(written).toBe(before);
    expect(report?.changes).toEqual([]);
    expect(report?.manualSteps).toEqual([
      expect.objectContaining({
        kind: "old-name-in-command",
        word: GENERATOR_COMMAND,
        pathUse: expect.stringContaining(`${use} at ${path}:`),
      }),
    ]);
  });

  it("renames a value whose uses run with no PATH change", async () => {
    const text = "GEN := openapi-typescript\ngen:\n\t$(GEN) a.yaml -it\n";

    const { text: written } = await migrateFiles({ Makefile: text });

    expect(written).toBe("GEN := openapi-typesafe\ngen:\n\t$(GEN) a.yaml --immutable\n");
  });
});
