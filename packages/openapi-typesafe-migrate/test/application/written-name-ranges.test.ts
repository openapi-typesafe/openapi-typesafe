import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { GENERATOR_COMMAND, MIGRATED_GENERATOR_COMMAND } from "../../src/domain/package-names.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

/**
 * Round 9 of step 3 (ADR-048): a step named a decoded name only up to the first character of its
 * last escape (`openapi-typescrip\x`), as a decoded character mapped to its start only. The
 * property: for every front-end and every way it writes a character of the name, a step names
 * the whole written name, as the Source writes it, and a rename replaces exactly that range.
 */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
const NAME = "NAME";

const hex = (char: string, width: number): string =>
  (char.codePointAt(0) as number).toString(16).padStart(width, "0");

/** A front-end: its file, where the name goes, and how it may write one character of it. */
interface FrontEnd {
  readonly label: string;
  readonly path: string;
  readonly template: string;
  readonly forms: readonly ((char: string) => string)[];
  /** A line join the front-end takes off before a character: inside the name past its first. */
  readonly join?: (char: string) => string;
}

const YAML_FORMS = [
  (char: string) => `\\x${hex(char, 2)}`,
  (char: string) => `\\u${hex(char, 4)}`,
  (char: string) => `\\U${hex(char, 8)}`,
];

const FRONT_ENDS: readonly FrontEnd[] = [
  {
    label: "a workflow step",
    path: ".github/workflows/a.yml",
    template: `jobs:\n  a:\n    steps:\n      - run: "npx ${NAME} a.yaml"\n`,
    forms: YAML_FORMS,
    join: (char) => `\\\n          ${char}`,
  },
  {
    label: "a GitLab script",
    path: ".gitlab-ci.yml",
    template: `j:\n  script:\n    - "npx ${NAME} a.yaml"\n`,
    forms: YAML_FORMS,
    join: (char) => `\\\n      ${char}`,
  },
  {
    label: "a Dockerfile exec form",
    path: "Dockerfile",
    template: `FROM node\nRUN ["npx", "${NAME}", "a.yaml"]\n`,
    forms: [(char) => `\\u${hex(char, 4)}`],
  },
  {
    label: "a Dockerfile shell form",
    path: "Dockerfile",
    template: `FROM node\nRUN npx ${NAME} a.yaml\n`,
    forms: [(char) => `\\${char}`],
  },
  {
    label: "a Dockerfile variable",
    path: "Dockerfile",
    template: `FROM node\nENV GEN=${NAME}\nRUN npx $GEN a.yaml\n`,
    forms: [(char) => `\\${char}`],
  },
  {
    label: "a shell script",
    path: "gen.sh",
    template: `npx ${NAME} a.yaml\n`,
    forms: [(char) => `$'\\x${hex(char, 2)}'`, (char) => `\\${char}`],
  },
];

/** The first, a middle and the last character of the name. */
const POSITIONS = [0, GENERATOR_COMMAND.indexOf("t"), GENERATOR_COMMAND.length - 1];

/** `template` with `name` in place of its placeholder (a `$'` in a name is no pattern). */
const withName = (template: string, name: string): string => template.replace(NAME, () => name);

/** The name with the character at `at` written in `form`. */
const writtenName = (form: (char: string) => string, at: number): string =>
  `${GENERATOR_COMMAND.slice(0, at)}${form(GENERATOR_COMMAND[at] as string)}${GENERATOR_COMMAND.slice(at + 1)}`;

/** The text of the file after the migration, and the words its steps name. */
async function migrated(path: string, text: string) {
  const files = new InMemoryProjectFiles({ "package.json": MANIFEST, [path]: text }, [], {}, {});
  const migration = await migrateProject(
    {
      files,
      rewriter: new StubCallbackRewriter(),
      scanner: new QuotedStringScanner(),
      readers: { json: createJsonTextReader(), yaml: createYamlTextReader() },
      logger: new RecordingLogger(),
    },
    { version: "1.0.0", isWrite: true },
  );
  const steps = migration.files.find((file) => file.path === path)?.manualSteps ?? [];
  const words = steps.flatMap((step) => (step.kind === "old-name-in-command" ? step.word : []));
  return { text: files.files.get(path) as string, words };
}

const CASES = FRONT_ENDS.flatMap((frontEnd) => {
  const escapes = frontEnd.forms.flatMap((form, formIndex) =>
    POSITIONS.map((at) => ({
      name: `${frontEnd.label}, form ${formIndex + 1}, character ${at}`,
      frontEnd,
      written: writtenName(form, at),
    })),
  );
  const { join } = frontEnd;
  const joins =
    join === undefined
      ? []
      : POSITIONS.slice(1).map((at) => ({
          name: `${frontEnd.label}, a line join before character ${at}`,
          frontEnd,
          written: writtenName(join, at),
        }));
  return [...escapes, ...joins];
});

describe("migrateProject and the place of a written name", () => {
  it.for(FRONT_ENDS)(
    "migrateProject renames the plain name of %s where it is written",
    async (frontEnd) => {
      const text = withName(frontEnd.template, GENERATOR_COMMAND);

      const result = await migrated(frontEnd.path, text);

      const renamed = withName(frontEnd.template, MIGRATED_GENERATOR_COMMAND);
      expect(result.text === renamed || result.words.includes(GENERATOR_COMMAND)).toBe(true);
    },
  );

  it.for(CASES)("migrateProject names or renames the whole name in $name", async (testCase) => {
    const { frontEnd, written } = testCase;
    const text = withName(frontEnd.template, written);

    const result = await migrated(frontEnd.path, text);

    if (result.text === text) {
      expect(result.words).toContain(written);
    } else {
      // A leading shell escape (`\openapi-typescript`) may stay: cmd.exe reads it as a folder
      // separator, bash as the character (windows-program-suffix.test.ts).
      const isLeadingEscape = written.startsWith(`\\${GENERATOR_COMMAND}`);
      const names = [
        MIGRATED_GENERATOR_COMMAND,
        ...(isLeadingEscape ? [`\\${MIGRATED_GENERATOR_COMMAND}`] : []),
      ];
      expect(names.map((name) => withName(frontEnd.template, name))).toContain(result.text);
    }
  });
});
