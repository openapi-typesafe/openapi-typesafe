import { afterAll, describe, expect, it } from "vitest";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { envFileNames } from "../../src/domain/compose-env-files.js";
import { documentStrings } from "../../src/domain/config-documents.js";
import type { SourcedRead } from "../../src/domain/shell-policy/sourced-scripts.js";
import { COMPOSE_FILE } from "../../src/domain/yaml-environments.js";
import { migrateYamlCommands } from "../../src/domain/yaml-migration.js";
import { BASH5, bash5For } from "../support/bash-oracle.js";
import { argvRunner, renamedArgument } from "../support/shell-argv.js";

/**
 * The `env_file` of a Compose service, as the simplification's eighth round asked: its lines
 * reach the container's environment under the service's own `environment`, and the container's
 * shell reads `$$FLAGS` as `$FLAGS`. Bash 5 runs the service's `sh -c` text with that
 * environment, and the generator's argv is compared.
 */

const ENV_FILES: Readonly<Record<string, string>> = {
  "app.env": "# The generator's flags.\nFLAGS=--alphabetize\n",
  "quoted.env": "FLAGS='--alphabetize'\n",
  "old.env": "FLAGS=-it\n",
  "other.env": "OTHER=-it\n",
  "outside.env": `FLAGS=$\{EXTRA}\n`,
  "export.env": "export FLAGS=-it\n",
  "comment.env": "FLAGS=--alphabetize # the new flag\n",
  "stray.env": 'FLAGS="-it" # the old flag\n',
};
const USE = "npx openapi-typescript a.yaml $$FLAGS -it";

const service = (keys: string) =>
  `services:\n  gen:\n    image: node\n${keys}    command: sh -c '${USE}'\n`;
const envFile = (path: string) => `    env_file: ${path}\n`;
const environment = (flags: string) => `    environment:\n      FLAGS: ${flags}\n`;

const yaml = createYamlTextReader();
const envFiles = new Map(
  Object.entries(ENV_FILES).map(([path, text]): [string, SourcedRead] => [
    path,
    { kind: "read", text },
  ]),
);
const migrate = (text: string) => {
  const read = yaml.read(text);
  const strings = read.kind === "read" ? documentStrings(read.documents) : [];
  return migrateYamlCommands(text, "compose.yaml", strings, { ...COMPOSE_FILE, envFiles });
};

/** The container's environment and the shell text it runs, as Compose gives them. */
function container(text: string): { environment: Record<string, string>; shell: string } {
  const files = [...text.matchAll(/(?:env_file: \[?|- path: )([\w.]+)/g)].map((m) => m[1] ?? "");
  const environment: Record<string, string> = { EXTRA: "-it" };
  for (const file of files) {
    for (const [name, left] of envFileNames(ENV_FILES[file] ?? "") ?? []) {
      environment[name] = left.values?.[0] ?? "-it";
    }
  }
  const own = /FLAGS: (.*)$/m.exec(text)?.[1];
  const command = /sh -c '(.*)'$/m.exec(text)?.[1] ?? "";
  return {
    environment: own === undefined ? environment : { ...environment, FLAGS: own },
    shell: `${command.replaceAll("$$", "$")}\n`,
  };
}

interface ComposeCase {
  readonly name: string;
  readonly text: string;
}

const KNOWN: readonly ComposeCase[] = [
  { name: "an env file that sets a new flag", text: service(envFile("app.env")) },
  { name: "an env file in a list", text: service(envFile("[app.env]")) },
  { name: "an env file as a path item", text: service("    env_file:\n      - path: app.env\n") },
  { name: "a quoted value", text: service(envFile("quoted.env")) },
  { name: "a value with a comment", text: service(envFile("comment.env")) },
  {
    name: "an env file that sets another name",
    text: service(envFile("other.env") + environment("--alphabetize")),
  },
  {
    name: "an old flag that the service's environment replaces",
    text: service(envFile("old.env") + environment("--alphabetize")),
  },
];

const OPEN: readonly ComposeCase[] = [
  { name: "an env file that sets an old flag", text: service(envFile("old.env")) },
  { name: "an env file value from outside", text: service(envFile("outside.env")) },
  { name: "an env file line the tool does not read", text: service(envFile("export.env")) },
  { name: "a quoted value with a comment", text: service(envFile("stray.env")) },
  { name: "an env file the project does not hold", text: service(envFile("none.env")) },
];

const BLOCKED = [expect.objectContaining({ kind: "old-name-in-command", blockedBy: "$$FLAGS" })];

describe("the env_file of a Compose service, against bash 5", () => {
  const runner = BASH5 === undefined ? undefined : argvRunner(BASH5, {});
  afterAll(() => runner?.close());
  const argvOf = (text: string) => {
    const { environment: given, shell } = container(text);
    return runner?.run(shell, { environment: given }) ?? [];
  };

  it.for(KNOWN)("$name renames, and bash runs the renamed argv", (known, context) => {
    bash5For(context);
    const before = argvOf(known.text);

    const migrated = migrate(known.text);

    expect(migrated.manualSteps).toEqual([]);
    expect(argvOf(migrated.text)).toEqual(before.map(renamedArgument));
  });

  it.for(OPEN.slice(0, 2))("$name may give the generator an old flag", (open, context) => {
    bash5For(context);

    expect(argvOf(open.text).filter((word) => word === "-it")).toHaveLength(2);
  });

  it.each(OPEN)("$name blocks the rename with a step", (open) => {
    const migrated = migrate(open.text);

    expect(migrated.changes).toEqual([]);
    expect(migrated.manualSteps).toEqual(BLOCKED);
  });

  it("a service with no env file keeps its own reading", () => {
    const migrated = migrate(service(environment("-it")));

    expect(migrated.manualSteps).toEqual(BLOCKED);
  });
});
