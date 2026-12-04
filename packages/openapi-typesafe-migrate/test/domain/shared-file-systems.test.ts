import { describe, expect, it } from "vitest";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { documentStrings } from "../../src/domain/config-documents.js";
import { migrateDockerfile } from "../../src/domain/dockerfile-migration.js";
import { GITLAB_CI_FILE } from "../../src/domain/yaml-environments.js";
import { migrateYamlCommands } from "../../src/domain/yaml-migration.js";

/**
 * The shells of one file system run in order (the RUNs of a Dockerfile stage, the steps of a CI
 * job): a file that one writes and a later one runs is code, so each old name in it gets a step,
 * as it does where one script writes and runs it.
 */

const yaml = createYamlTextReader();
const migrateYaml = (text: string) => {
  const read = yaml.read(text);
  const strings = read.kind === "read" ? documentStrings(read.documents) : [];
  return migrateYamlCommands(text, "ci.yml", strings, GITLAB_CI_FILE);
};
const stepWords = (migrated: { manualSteps: readonly object[] }) =>
  migrated.manualSteps.map((step) => ("word" in step ? step.word : step));
const WRITE = "RUN cat <<EOF > /gen.sh\nnpx openapi-typescript a.yaml\nEOF\n";

describe("a file written by one shell and run by a later one", () => {
  it.each([
    ["runs it", "RUN sh /gen.sh\n"],
    ["pipes it to a shell", "RUN cat /gen.sh | sh\n"],
    ["runs it after an unrelated RUN", "RUN echo x\nRUN sh /gen.sh\n"],
  ])("migrateDockerfile gives a step when a later RUN of the stage %s", (_, later) => {
    const migrated = migrateDockerfile(`FROM node\n${WRITE}${later}`, "Dockerfile");

    expect(stepWords(migrated)).toEqual(["openapi-typescript"]);
  });

  it.each([
    ["no later RUN runs it", `FROM node\n${WRITE}RUN cat /gen.sh\n`],
    ["the RUN that runs it is in another stage", `FROM node\n${WRITE}FROM node\nRUN sh /gen.sh\n`],
    ["the RUN that runs it comes first", `FROM node\nRUN sh /gen.sh\n${WRITE}`],
    ["an ONBUILD RUN runs it", `FROM node\n${WRITE}ONBUILD RUN sh /gen.sh\n`],
  ])("migrateDockerfile renames the data when %s", (_, text) => {
    const migrated = migrateDockerfile(text, "Dockerfile");

    expect(migrated.manualSteps).toEqual([]);
  });

  it("migrateYamlCommands gives a step when a later step of the job runs it", () => {
    const text = [
      "gen:",
      "  script:",
      "    - |",
      "      cat <<EOF > gen.sh",
      "      npx openapi-typescript a.yaml",
      "      EOF",
      "    - sh gen.sh",
      "",
    ].join("\n");

    expect(stepWords(migrateYaml(text))).toEqual(["openapi-typescript"]);
  });

  it("migrateYamlCommands keeps the steps of two jobs apart", () => {
    const text = [
      "a:",
      "  script:",
      "    - |",
      "      cat <<EOF > gen.sh",
      "      npx openapi-typescript a.yaml",
      "      EOF",
      "b:",
      "  script:",
      "    - sh gen.sh",
      "",
    ].join("\n");

    expect(migrateYaml(text).manualSteps).toEqual([]);
  });
});
