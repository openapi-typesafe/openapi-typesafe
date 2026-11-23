import { describe, expect, it } from "vitest";
import { dockerInstructions } from "../../src/domain/dockerfile-instructions.js";
import { migrateDockerfile } from "../../src/domain/dockerfile-migration.js";

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

const renamed = (text: string): string =>
  text.replaceAll("openapi-typescript", "openapi-typesafe").replaceAll("-it", "--immutable");

const migrated = (text: string) => migrateDockerfile(text, "Dockerfile");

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

  it.each([["CMD"], ["ONBUILD CMD"]])(
    "migrateDockerfile reads %s with this image's entrypoint or alone",
    (keyword) => {
      const text = lines(
        "FROM node",
        'ENTRYPOINT ["npx", "openapi-typescript"]',
        `${keyword} ["a.yaml", "-it"]`,
      );

      const result = migrated(text).text;

      // A CMD of this image gives its items to the entrypoint; an ONBUILD CMD sets the command of
      // another image, so its items are read alone, as no generator's flags.
      const isPaired = keyword === "CMD";
      expect(result.includes("--immutable")).toBe(isPaired);
    },
  );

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
