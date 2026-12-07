import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import {
  FLAG_RENAMES,
  GENERATOR_COMMAND,
  MIGRATED_GENERATOR_COMMAND,
} from "../../src/domain/package-names.js";
import { migrateCommandLines } from "../../src/domain/script-migration.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";
import { BASH5, bash5For } from "../support/bash-oracle.js";
import { seededRandom } from "../support/seeded-random.js";

/**
 * Flags and generator names that bash decodes from the escapes of `$'…'` (step 5 review round 8:
 * `$'-i\x74'` became `$'--immutablex74'`). A rename is made only where the token is written as it
 * is; anything else is a step. Bash 5 runs each script before and after the migration: the argv
 * the generator gets is the renamed one, or a step was given and each argument is either its
 * old or its renamed value. No other argv may appear.
 */

const FIELD = "\u001f";
const SEED = 20_261_206;
const CASE_COUNT = 160;

/** Escapes that write one character in `$'…'`, each with the full count of digits. */
const ESCAPES: readonly ((char: string) => string)[] = [
  (char) => `\\x${hex(char, 2)}`,
  (char) => `\\${char.charCodeAt(0).toString(8).padStart(3, "0")}`,
  (char) => `\\u${hex(char, 4)}`,
  (char) => `\\U${hex(char, 8)}`,
];

const hex = (char: string, digits: number): string =>
  char.charCodeAt(0).toString(16).padStart(digits, "0");

/** The renamed value of one argument the generator gets. */
const renamed = (argument: string): string =>
  argument === GENERATOR_COMMAND
    ? MIGRATED_GENERATOR_COMMAND
    : (FLAG_RENAMES.get(argument) ?? argument);

/** A script that the generator runs with the argv it gets, as bash 5 runs it. */
interface ArgvRun {
  readonly run: (text: string) => readonly string[] | undefined;
  readonly close: () => void;
}

/** Runs scripts with a `npx` that prints its arguments, and `bash` for second shells. */
function argvRunner(bash: string): ArgvRun {
  const folder = mkdtempSync(join(tmpdir(), "ansi-c-argv-"));
  const stub = join(folder, "npx");
  writeFileSync(stub, `#!${bash}\nprintf '%s\\037' "$@"\n`);
  chmodSync(stub, 0o755);
  symlinkSync(bash, join(folder, "bash"));
  const run = (text: string): readonly string[] | undefined => {
    const result = spawnSync(bash, ["-s"], {
      input: text,
      encoding: "utf8",
      env: { PATH: folder },
    });
    return result.stdout === "" ? undefined : result.stdout.split(FIELD).slice(0, -1);
  };
  return { run, close: () => rmSync(folder, { recursive: true, force: true }) };
}

/** A token with the characters at `escaped` written as escapes of `$'…'`. */
function escapedBody(token: string, escaped: ReadonlySet<number>, random: () => number): string {
  return Array.from(token, (char, index) => {
    if (!escaped.has(index)) {
      return char;
    }
    const escapeOf = ESCAPES[Math.floor(random() * ESCAPES.length)] as (char: string) => string;
    return escapeOf(char);
  }).join("");
}

/** The places of escaped characters: one at the start, middle or end, and some others. */
function escapedPlaces(length: number, index: number, random: () => number): Set<number> {
  const forced = [0, Math.floor(length / 2), length - 1][index % 3] as number;
  const places = new Set([forced]);
  for (let at = 0; at < length; at++) {
    if (random() < 0.2) {
      places.add(at);
    }
  }
  return places;
}

/** The forms a token in `$'…'` takes: a word of the script, or a word of a second shell. */
const FORMS: readonly ((flag: string, name: string) => string)[] = [
  (flag) => `npx ${GENERATOR_COMMAND} a.yaml $'${flag}'\n`,
  (_, name) => `npx $'${name}' a.yaml -it\n`,
  (flag) => `bash -c $'npx ${GENERATOR_COMMAND} a.yaml ${flag}'\n`,
  (_, name) => `bash -c $'npx ${name} a.yaml -it'\n`,
  (flag) => `eval $'npx ${GENERATOR_COMMAND} a.yaml ${flag}'\n`,
  (flag) => `bash <<< $'npx ${GENERATOR_COMMAND} a.yaml ${flag}'\n`,
];

/** The random scripts of the property, from one seed. */
function randomScripts(): string[] {
  const random = seededRandom(SEED);
  const flags = [...FLAG_RENAMES.keys()];
  return Array.from({ length: CASE_COUNT }, (_, index) => {
    const flag = flags[Math.floor(random() * flags.length)] as string;
    const flagBody = escapedBody(flag, escapedPlaces(flag.length, index, random), random);
    const nameLength = GENERATOR_COMMAND.length;
    const nameBody = escapedBody(
      GENERATOR_COMMAND,
      escapedPlaces(nameLength, index, random),
      random,
    );
    const form = FORMS[index % FORMS.length] as (flag: string, name: string) => string;
    return form(flagBody, nameBody);
  });
}

/** The review repros of round 8 (r8 cases/ansi2.json), each a script of gen.sh. */
const REVIEW_SCRIPTS = [
  "bash -c $'npx openapi-typescript a.yaml -i\\164'\n",
  "bash -c $'npx openapi-typescript a.yaml -i\\u0074'\n",
  "bash -c $'npx openapi-typescript a.yaml -\\x69t'\n",
  "npx openapi-typescript a.yaml $'-i\\x74'\n",
  "npx openapi-typescript a.yaml $'-i\\164'\n",
  "npx $'openapi-typescrip\\x74' a.yaml -it\n",
  "bash -c $'npx openapi-typescrip\\x74 a.yaml -it'\n",
  "bash -c $'npx openapi-typescript a.yaml -it\\cJ'\n",
  "bash -c $'npx openapi-typescript a.yaml \\x27-it\\x27'\n",
  "npx openapi-typescript a.yaml $'-i\\x74'x\n",
];

/** What bash runs before and after the migration of `text`, and whether a step was given. */
function migratedRuns(runner: ArgvRun, text: string) {
  const migrated = migrateCommandLines(text, "gen.sh");
  return {
    before: runner.run(text),
    after: runner.run(migrated.text),
    hasStep: migrated.manualSteps.length > 0,
  };
}

describe("$'…' words against bash 5, before and after the migration", () => {
  const runner = BASH5 === undefined ? undefined : argvRunner(BASH5);
  afterAll(() => runner?.close());

  it.for([
    ...REVIEW_SCRIPTS.map((text) => ["a review repro", text] as const),
    ...randomScripts().map((text) => ["a random script", text] as const),
  ])("%s %j runs the renamed argv, or a step keeps the old", ([, text], context) => {
    bash5For(context);
    // bash5For skips the test without BASH5, so the runner of BASH5 is there.
    const { before, after, hasStep } = migratedRuns(runner as ArgvRun, text);
    const expected = before?.map(renamed);

    expect(before?.[0]).toBe(GENERATOR_COMMAND);
    if (!hasStep) {
      expect(after).toEqual(expected);
    }
    after?.forEach((argument, index) => {
      expect([before?.[index], expected?.[index]]).toContain(argument);
    });
    expect(after?.length).toBe(before?.length);
  });
});

/** The text of a project's file after `migrateProject` writes it, and its step kinds. */
async function migratedFile(path: string, text: string) {
  const files = new InMemoryProjectFiles({
    "package.json": JSON.stringify({ devDependencies: { [GENERATOR_COMMAND]: "^7" } }),
    [path]: text,
  });
  const dependencies = {
    files,
    rewriter: new StubCallbackRewriter(),
    scanner: new QuotedStringScanner(),
    readers: { json: createJsonTextReader(), yaml: createYamlTextReader() },
    logger: new RecordingLogger(),
  };
  const result = await migrateProject(dependencies, { version: "1.0.0", isWrite: true });
  const steps = result.files.find((file) => file.path === path)?.manualSteps ?? [];
  return { text: files.files.get(path), steps: steps.map((step) => step.kind) };
}

const FLAG_WORD = "$'-i\\x74'";
const COMMAND = `npx ${GENERATOR_COMMAND} a.yaml ${FLAG_WORD}`;
const MIGRATED = `npx ${MIGRATED_GENERATOR_COMMAND} a.yaml ${FLAG_WORD}`;
/** A shell line as a Makefile writes it: each `$` doubled. */
const makeText = (line: string): string => line.split("$").join("$$");

describe("a flag that ends with an escape, in each format (r8 cases/ansi-fmt.json)", () => {
  it.each([
    ["Makefile", `gen:\n\t${makeText(COMMAND)}\n`, makeText(MIGRATED)],
    [
      ".github/workflows/a.yml",
      `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ${COMMAND}\n`,
      MIGRATED,
    ],
    ["Dockerfile", `FROM node\nRUN ${COMMAND}\n`, MIGRATED],
    ["justfile", `gen:\n    ${COMMAND}\n`, MIGRATED],
  ])("migrateProject keeps the flag of %s and gives a step", async (path, text, line) => {
    const migrated = await migratedFile(path, text);

    expect(migrated.text).toContain(line);
    expect(migrated.steps).toEqual(["split-flag"]);
  });
});
