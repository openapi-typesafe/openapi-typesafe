import { describe, expect, it } from "vitest";
import { dockerInstructions } from "../../src/domain/dockerfile-instructions.js";
import { migrateDockerfile } from "../../src/domain/dockerfile-migration.js";

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

const renamed = (text: string): string =>
  text.replaceAll("openapi-typescript", "openapi-typesafe").replaceAll("-it", "--immutable");

const migrated = (text: string) => migrateDockerfile(text, "Dockerfile");

const MIGRATED_ARGUMENTS = '"a.yaml", "--immutable"';
const ENTRYPOINT_FORMS = {
  exec: 'ENTRYPOINT ["npx", "openapi-typescript"]',
  shell: "ENTRYPOINT npx openapi-typescript",
};
const COMMAND_FORMS = { exec: 'CMD ["a.yaml", "-it"]', shell: "CMD a.yaml -it" };

/**
 * Each mix of a plain or triggered `ENTRYPOINT` and `CMD`, in both forms and both orders, and
 * whether the command is the generator's arguments where it runs: in this stage when neither is
 * triggered, else in an image built from it. BuildKit runs the triggers as instructions of the
 * child stage (convert.go, `initOnBuildTriggers`), and its `dispatchEntrypoint` clears the
 * command only when no `CMD` was set in that stage (`!d.cmd.IsSet`). So a triggered entrypoint
 * drops a command only when the command is not triggered too: the order does not matter. Only
 * exec forms pair.
 */
const CONTAINER_CASES = (["exec", "shell"] as const).flatMap((entrypointForm) =>
  (["exec", "shell"] as const).flatMap((commandForm) =>
    [false, true].flatMap((isEntrypointTriggered) =>
      [false, true].flatMap((isCommandTriggered) =>
        [false, true].map((isCommandFirst): [string, string[], boolean] => {
          const prefix = (isTriggered: boolean) => (isTriggered ? "ONBUILD " : "");
          const entrypoint = prefix(isEntrypointTriggered) + ENTRYPOINT_FORMS[entrypointForm];
          const command = prefix(isCommandTriggered) + COMMAND_FORMS[commandForm];
          const ordered = isCommandFirst ? [command, entrypoint] : [entrypoint, command];
          const isDropped = isEntrypointTriggered && !isCommandTriggered;
          const isExec = entrypointForm === "exec" && commandForm === "exec";
          return [ordered.join(" then "), ordered, isExec && !isDropped];
        }),
      ),
    ),
  ),
);

/** The instruction keywords of the cases, which BuildKit matches without regard to case. */
const KEYWORD_RE = /\b(?:ONBUILD|ENTRYPOINT|CMD|FROM|RUN|ENV)\b/g;

/** A Dockerfile with every keyword in mixed case: `oNbUiLd eNtRyPoInT`. */
const inMixedCase = (text: string): string =>
  text.replace(KEYWORD_RE, (word) =>
    Array.from(word, (letter, index) => (index % 2 === 0 ? letter.toLowerCase() : letter)).join(""),
  );

describe("dockerInstructions and ONBUILD", () => {
  it("dockerInstructions reads ONBUILD RUN as the RUN it holds, its text placed where written", () => {
    const text = lines("FROM node", "  ONBUILD   RUN npx a");

    const [, held] = dockerInstructions(text);

    expect(held?.keyword).toBe("RUN");
    expect(held?.isTriggered).toBe(true);
    expect(held?.text.text).toBe("RUN npx a");
    expect(held?.text.offsets[0]).toBe(text.indexOf("RUN"));
  });

  it("dockerInstructions reads an instruction of this image as not triggered", () => {
    expect(dockerInstructions(lines("RUN npx a")).map(({ isTriggered }) => isTriggered)).toEqual([
      false,
    ]);
  });
});

describe("migrateDockerfile and ONBUILD", () => {
  it.each([
    ["exec form", 'ONBUILD RUN ["npx", "openapi-typescript", "a.yaml", "-it"]'],
    ["shell form", "ONBUILD RUN npx openapi-typescript a.yaml -it"],
    [
      "exec form after flags",
      'ONBUILD RUN --mount=type=cache,target=/root/.npm ["npx", "openapi-typescript", "a.yaml", "-it"]',
    ],
    [
      "shell form after flags",
      "ONBUILD RUN --mount=type=cache,target=/root/.npm npx openapi-typescript a.yaml -it",
    ],
    ["a continued line", "ONBUILD \\\n  RUN npx openapi-typescript a.yaml -it"],
    ["a shell's script", 'ONBUILD RUN ["sh", "-c", "npx openapi-typescript a.yaml -it"]'],
    ["a command", 'ONBUILD CMD ["npx", "openapi-typescript", "a.yaml", "-it"]'],
  ])("migrateDockerfile renames the generator in ONBUILD RUN in %s", (_, instruction) => {
    const text = lines("FROM node", instruction);

    expect(migrated(text)).toMatchObject({ text: renamed(text), manualSteps: [] });
  });

  it("migrateDockerfile reports an ONBUILD item that holds a whole command line", () => {
    const text = lines("FROM node", 'ONBUILD RUN ["npx openapi-typescript b.yaml -it"]');

    expect(migrated(text)).toMatchObject({
      text,
      manualSteps: [{ kind: "command-line-in-item", location: "Dockerfile:2" }],
    });
  });

  it.each(CONTAINER_CASES)(
    "migrateDockerfile pairs %s as the image built from the stage runs them",
    (_, instructions, isPaired) => {
      const text = lines("FROM node", ...instructions);

      const result = migrated(text);

      expect({
        isRenamed: result.text.includes(MIGRATED_ARGUMENTS),
        steps: result.manualSteps,
      }).toEqual({ isRenamed: isPaired, steps: [] });
    },
  );

  it.each(CONTAINER_CASES)("migrateDockerfile pairs %s in mixed case as in capitals", (_, mix) => {
    const text = lines("FROM node", ...mix);

    const result = migrated(inMixedCase(text));

    expect(result).toMatchObject({ text: inMixedCase(migrated(text).text), manualSteps: [] });
  });

  it("migrateDockerfile drops a triggered command that a later stage's own command replaces", () => {
    const text = lines(
      "FROM node AS base",
      'ONBUILD CMD ["a.yaml", "-it"]',
      "FROM base",
      'ENTRYPOINT ["npx", "openapi-typescript"]',
      'CMD ["b.yaml", "-it"]',
    );

    const expected = text
      .replace("openapi-typescript", "openapi-typesafe")
      .replace('"b.yaml", "-it"', '"b.yaml", "--immutable"');
    expect(migrated(text)).toMatchObject({ text: expected, manualSteps: [] });
  });

  it("migrateDockerfile pairs a triggered command with a later triggered entrypoint", () => {
    const text = lines(
      "FROM node",
      'ENTRYPOINT ["node", "server.js"]',
      'ONBUILD CMD ["a.yaml", "-it"]',
      'ONBUILD ENTRYPOINT ["npx", "openapi-typescript"]',
    );

    expect(migrated(text)).toMatchObject({ text: renamed(text), manualSteps: [] });
  });

  it("migrateDockerfile pairs a triggered command with a later stage's own entrypoint", () => {
    const text = lines(
      "FROM node AS base",
      'ONBUILD CMD ["a.yaml", "-it"]',
      "FROM base",
      'ENTRYPOINT ["npx", "openapi-typescript"]',
    );

    expect(migrated(text)).toMatchObject({ text: renamed(text), manualSteps: [] });
  });

  it("migrateDockerfile keeps a triggered command apart from an entrypoint it does not reach", () => {
    const text = lines(
      "FROM node",
      'ENTRYPOINT ["npx", "openapi-typescript"]',
      'ONBUILD CMD ["a.yaml", "-it"]',
      'ONBUILD ENTRYPOINT ["node", "server.js"]',
    );

    const expected = text.replace("openapi-typescript", "openapi-typesafe");
    expect(migrated(text)).toMatchObject({ text: expected, manualSteps: [] });
  });

  it("migrateDockerfile pairs the last triggered command, which replaces one before it", () => {
    const text = lines(
      "FROM node",
      'ENTRYPOINT ["npx", "openapi-typescript"]',
      'ONBUILD CMD ["b.yaml", "--alphabetize"]',
      'ONBUILD CMD ["a.yaml", "-it"]',
    );

    expect(migrated(text)).toMatchObject({ text: renamed(text), manualSteps: [] });
  });

  it("migrateDockerfile pairs a triggered command with the last triggered entrypoint", () => {
    const text = lines(
      "FROM node",
      'ONBUILD ENTRYPOINT ["node", "server.js"]',
      'ONBUILD ENTRYPOINT ["npx", "openapi-typescript"]',
      'ONBUILD CMD ["a.yaml", "-it"]',
    );

    expect(migrated(text)).toMatchObject({ text: renamed(text), manualSteps: [] });
  });

  it("migrateDockerfile pairs a triggered command with the entrypoint the stage inherits", () => {
    const text = lines(
      "FROM node AS base",
      'ENTRYPOINT ["npx", "openapi-typescript"]',
      "FROM base",
      'ONBUILD CMD ["a.yaml", "-it"]',
    );

    expect(migrated(text)).toMatchObject({ text: renamed(text), manualSteps: [] });
  });

  it("migrateDockerfile gives a later stage the entrypoint that a trigger set", () => {
    const text = lines(
      "FROM node AS base",
      'ONBUILD ENTRYPOINT ["npx", "openapi-typescript"]',
      "FROM base",
      'CMD ["a.yaml", "-it"]',
    );

    expect(migrated(text)).toMatchObject({ text: renamed(text), manualSteps: [] });
  });

  it("migrateDockerfile keeps the command a later stage inherits when no trigger replaces it", () => {
    const text = lines(
      "FROM node AS base",
      'CMD ["a.yaml", "-it"]',
      'ONBUILD ENTRYPOINT ["npx", "openapi-typescript"]',
      "FROM base",
    );

    // The trigger's entrypoint drops the inherited command, so the later stage runs none.
    expect(migrated(text).text).toBe(text.replace("openapi-typescript", "openapi-typesafe"));
  });

  it.each([
    ["lower case", ["entrypoint", "cmd", "onbuild run"]],
    ["mixed case", ["EntryPoint", "Cmd", "OnBuild Run"]],
  ])("migrateDockerfile reads keywords in %s as BuildKit does", (_, [entrypoint, cmd, trigger]) => {
    const text = lines(
      "from node AS base",
      `${entrypoint} ["npx", "openapi-typescript"]`,
      `${cmd} ["a.yaml", "-it"]`,
      `${trigger} ["npx", "openapi-typescript", "b.yaml", "-it"]`,
      "From base",
      `${trigger} npx openapi-typescript c.yaml -it`,
    );

    expect(migrated(text)).toMatchObject({ text: renamed(text), manualSteps: [] });
  });

  it.each([
    [
      "exec form after flags",
      'run --mount=type=cache,target=/x ["npx", "openapi-typescript", "-it"]',
    ],
    ["shell form", "run npx openapi-typescript a.yaml -it"],
    ["a tab after the trigger", "onbuild\trun npx openapi-typescript a.yaml -it"],
    ["a legacy variable", "env GEN npx openapi-typescript\nRUN $GEN a.yaml -it"],
  ])("migrateDockerfile reads a lower-case %s as in capitals", (_, instruction) => {
    const text = lines("FROM node", instruction);

    expect(migrated(text)).toMatchObject({ text: renamed(text), manualSteps: [] });
  });

  it("migrateDockerfile pairs a lower-case triggered command with a later stage's entrypoint", () => {
    const text = lines(
      "FROM node AS base",
      'onbuild cmd ["a.yaml", "-it"]',
      "from base",
      'entrypoint ["npx", "openapi-typescript"]',
    );

    expect(migrated(text)).toMatchObject({ text: renamed(text), manualSteps: [] });
  });

  it("migrateDockerfile starts no stage at an ONBUILD FROM, which Docker refuses", () => {
    const text = lines(
      "FROM node",
      'ENTRYPOINT ["npx", "openapi-typescript"]',
      "ONBUILD FROM other",
      'CMD ["a.yaml", "-it"]',
    );

    expect(migrated(text).text).toBe(renamed(text));
  });

  it("migrateDockerfile renames the flags after a variable that ONBUILD ENV sets", () => {
    const text = lines(
      "FROM node",
      'ONBUILD ENV GEN="npx openapi-typescript"',
      "ONBUILD RUN $GEN a.yaml -it",
    );

    expect(migrated(text)).toMatchObject({ text: renamed(text), manualSteps: [] });
  });
});
