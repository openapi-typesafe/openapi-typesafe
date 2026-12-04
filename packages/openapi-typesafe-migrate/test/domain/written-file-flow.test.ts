import { describe, expect, it } from "vitest";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { usedDocumentValues } from "../../src/domain/config-documents.js";
import { migrateDockerfile } from "../../src/domain/dockerfile-migration.js";
import { migrateJustfile } from "../../src/domain/justfile-migration.js";
import { aliasUseClass } from "../../src/domain/yaml-alias-classes.js";
import { GITLAB_CI_FILE } from "../../src/domain/yaml-environments.js";
import { migrateYamlCommands } from "../../src/domain/yaml-migration.js";

/**
 * A file that one shell writes and a later shell of the same file system may run gets a step
 * (shared-file-runs.ts): exec forms, relative paths, stages and the recipes of a justfile.
 */

const WRITE = "cat <<EOF > PATH\nnpx openapi-typescript api.yaml\nEOF\n";
const writes = (path: string): string => WRITE.replace("PATH", path);
const words = (migrated: { readonly manualSteps: readonly unknown[] }): string[] =>
  migrated.manualSteps.flatMap((step) =>
    typeof step === "object" && step !== null && "word" in step ? [String(step.word)] : [],
  );
const dockerWords = (text: string): string[] => words(migrateDockerfile(text, "Dockerfile"));
const STEP = ["openapi-typescript"];

describe("migrateDockerfile and the files that later instructions run", () => {
  it.each([
    ["CMD in exec form", `FROM node\nRUN ${writes("/gen.sh")}CMD ["sh", "/gen.sh"]\n`],
    ["ENTRYPOINT in exec form", `FROM node\nRUN ${writes("/gen.sh")}ENTRYPOINT ["/gen.sh"]\n`],
    ["RUN in exec form", `FROM node\nRUN ${writes("/gen.sh")}RUN ["sh", "/gen.sh"]\n`],
    [
      "CMD before the RUN that writes",
      `FROM node\nCMD ["sh", "/gen.sh"]\nRUN ${writes("/gen.sh")}`,
    ],
    [
      "a relative path in WORKDIR",
      `FROM node\nWORKDIR /app\nRUN ${writes("gen.sh")}RUN sh /app/gen.sh\n`,
    ],
    [
      "a relative WORKDIR",
      `FROM node\nWORKDIR /app\nWORKDIR sub\nRUN ${writes("/app/sub/gen.sh")}RUN sh ./gen.sh\n`,
    ],
    ["a path of no known WORKDIR", `FROM node\nRUN ${writes("gen.sh")}RUN sh /app/gen.sh\n`],
    ["a stage from a stage", `FROM node AS a\nRUN ${writes("/gen.sh")}FROM a\nRUN sh /gen.sh\n`],
    [
      "a copy from a stage",
      `FROM node AS a\nRUN ${writes("/gen.sh")}FROM node\n` +
        "COPY --from=a /gen.sh /gen.sh\nRUN sh /gen.sh\n",
    ],
    [
      "a copy from stage 0, the first FROM",
      `FROM node\nRUN ${writes("/gen.sh")}FROM node\n` +
        "COPY --from=0 /gen.sh /gen.sh\nRUN sh /gen.sh\n",
    ],
    [
      "a copy from stage 0 after an ARG before the first FROM",
      `ARG V=1\nFROM node\nRUN ${writes("/gen.sh")}FROM node\n` +
        "COPY --from=0 /gen.sh /gen.sh\nRUN sh /gen.sh\n",
    ],
    [
      "a copy from stage 1",
      `FROM node\nRUN echo a\nFROM node\nRUN ${writes("/gen.sh")}FROM node\n` +
        "COPY --from=1 /gen.sh /gen.sh\nRUN sh /gen.sh\n",
    ],
    [
      "a copy from a stage named in another case",
      `FROM node AS Build\nRUN ${writes("/gen.sh")}FROM node\n` +
        "COPY --from=build /gen.sh /gen.sh\nRUN sh /gen.sh\n",
    ],
    [
      "WORKDIR of the stage it starts from",
      `FROM node AS a\nWORKDIR /app\nFROM a\nRUN ${writes("gen.sh")}RUN sh /app/gen.sh\n`,
    ],
    [
      "a WORKDIR with a variable after a known one",
      `FROM node\nWORKDIR /app\nRUN ${writes("gen.sh")}WORKDIR $D\nRUN sh gen.sh\n`,
    ],
  ])("migrateDockerfile gives a step for a written file that runs: %s", (_, text) => {
    expect(dockerWords(text)).toEqual(STEP);
  });

  it.each([
    ["a file that nothing runs", `FROM node\nRUN ${writes("/notes.txt")}RUN echo done\n`],
    [
      "another stage without a copy",
      `FROM node AS a\nRUN ${writes("/gen.sh")}FROM node\nRUN sh /gen.sh\n`,
    ],
    ["another absolute path", `FROM node\nWORKDIR /app\nRUN ${writes("gen.sh")}RUN sh /gen.sh\n`],
    [
      "a WORKDIR with a variable and another name",
      `FROM node\nWORKDIR $D\nRUN ${writes("gen.sh")}RUN sh /app/other.sh\n`,
    ],
    [
      "another folder than the WORKDIR of the stage it starts from",
      `FROM node AS a\nWORKDIR /app\nRUN ${writes("/other/gen.sh")}FROM a\nRUN sh gen.sh\n`,
    ],
    [
      "a copy from stage 1 of a file that stage 0 writes",
      `FROM node\nRUN ${writes("/gen.sh")}FROM node\nRUN echo b\nFROM node\n` +
        "COPY --from=1 /gen.sh /gen.sh\nRUN sh /gen.sh\n",
    ],
    [
      "a copy from stage 0 of a file that stage 1 writes",
      `FROM node\nRUN echo a\nFROM node\nRUN ${writes("/gen.sh")}FROM node\n` +
        "COPY --from=0 /gen.sh /gen.sh\nRUN sh /gen.sh\n",
    ],
    ["an ONBUILD run", `FROM node\nRUN ${writes("/gen.sh")}ONBUILD RUN sh /gen.sh\n`],
  ])("migrateDockerfile gives no step for %s", (_, text) => {
    expect(dockerWords(text)).toEqual([]);
  });
});

describe("migrateDockerfile and the paths that a copy from a stage maps", () => {
  const stageA = `FROM node AS a\nRUN ${writes("/w/gen.sh")}FROM node\n`;

  it.each([
    ["a file to another path", "COPY --from=a /w/gen.sh /opt/run.sh\nRUN sh /opt/run.sh\n"],
    ["a copy of the whole stage", "COPY --from=a / /\nRUN sh /w/gen.sh\n"],
    ["a file to its own path in a folder", "COPY --from=a /w/gen.sh /w/\nRUN sh /w/gen.sh\n"],
    ["a folder to another folder", "COPY --from=a /w /opt\nRUN sh /opt/gen.sh\n"],
    ["a file into a folder", "COPY --from=a /w/gen.sh /opt/\nRUN sh /opt/gen.sh\n"],
    ["a file to a path that may be a folder", "COPY --from=a /w/gen.sh /opt\nRUN sh /opt/gen.sh\n"],
    ["the exec form", 'COPY --from=a ["/w/gen.sh", "/run.sh"]\nRUN sh /run.sh\n'],
    [
      "a destination in WORKDIR",
      "WORKDIR /opt\nCOPY --from=a /w/gen.sh run.sh\nRUN sh /opt/run.sh\n",
    ],
    ["a source written relative", "COPY --from=a w/gen.sh /run.sh\nRUN sh /run.sh\n"],
    ["a bind mount", "RUN --mount=type=bind,from=a,source=/w/gen.sh,target=/run.sh sh /run.sh\n"],
    ["a bind mount of the whole stage", "RUN --mount=from=a,target=/m sh /m/w/gen.sh\n"],
    ["a glob, which may be any file", "COPY --from=a /w/*.sh /opt/\nRUN sh /opt/x.sh\n"],
    ["a destination with a variable", "COPY --from=a /w/gen.sh $D/\nRUN sh /opt/gen.sh\n"],
    [
      "a copy that keeps its parents",
      "COPY --parents --from=a /w/gen.sh /opt/\nRUN sh /opt/w/gen.sh\n",
    ],
    [
      "a copy that keeps the parents after /./",
      "COPY --parents --from=a /w/./gen.sh /opt/\nRUN sh /opt/gen.sh\n",
    ],
    [
      "a folder copy that keeps its parents",
      "COPY --from=a --parents=true /w /opt\nRUN sh /opt/w/gen.sh\n",
    ],
    ["a mount with keys in upper case", "RUN --mount=TYPE=BIND,FROM=a,TARGET=/m sh /m/w/gen.sh\n"],
    ["a mount type in mixed case", "RUN --mount=type=Bind,from=a,target=/m sh /m/w/gen.sh\n"],
    [
      "a cache mount seeded from a stage",
      "RUN --mount=type=cache,from=a,source=/w,target=/m sh /m/gen.sh\n",
    ],
    ["a bind mount with short keys", "RUN --mount=from=a,src=/w/gen.sh,dst=/run.sh sh /run.sh\n"],
    ["a mount with its long target key", "RUN --mount=from=a,destination=/m sh /m/w/gen.sh\n"],
    ["a source with a variable", "COPY --from=a $S /opt/run.sh\nRUN sh /opt/run.sh\n"],
    ["a quoted source", "COPY --from=a '/w/gen.sh' /opt/run.sh\nRUN sh /opt/run.sh\n"],
    ["a file to a path that is its own folder", "COPY --from=a /w/gen.sh /w\nRUN sh /w\n"],
    [
      "a copy of a copy",
      "COPY --from=a /w/gen.sh /x.sh\nFROM node AS c\nCOPY --from=1 /x.sh /y.sh\nRUN sh /y.sh\n",
    ],
  ])("migrateDockerfile gives a step for a written file that runs through %s", (_, rest) => {
    expect(dockerWords(`${stageA}${rest}`)).toEqual(STEP);
  });

  it.each([
    [
      "the old path after a copy to another",
      "COPY --from=a /w/gen.sh /opt/run.sh\nRUN sh /w/gen.sh\n",
    ],
    ["another file of a copied folder", "COPY --from=a /w /opt\nRUN sh /opt/other.sh\n"],
    ["a copy of another file", "COPY --from=a /w/other.sh /x\nRUN sh /x\n"],
    ["a cache mount from no stage", "RUN --mount=type=cache,target=/m sh /m/w/gen.sh\n"],
    ["a tmpfs mount", "RUN --mount=type=tmpfs,from=a,target=/m sh /m/w/gen.sh\n"],
    ["a copy from an image", "COPY --from=node:20 /w/gen.sh /x\nRUN sh /x\n"],
    [
      "the folder that several files go into",
      "COPY --from=a /w/gen.sh /w/x.sh /opt\nRUN sh /opt\n",
    ],
    [
      "the path without parents of a copy that keeps them",
      "COPY --parents --from=a /w/gen.sh /opt/\nRUN sh /opt/gen.sh\n",
    ],
    ["the parents before /./", "COPY --parents --from=a /w/./gen.sh /opt/\nRUN sh /opt/w/gen.sh\n"],
    ["parents turned off", "COPY --parents=false --from=a /w/gen.sh /opt/\nRUN sh /opt/w/gen.sh\n"],
    ["the folder that a path with a slash names", "COPY --from=a /w/gen.sh /opt/\nRUN sh /opt\n"],
    ["a copy of one word", "COPY --from=a /w/gen.sh\nRUN sh /w/gen.sh\n"],
    ["a copy of no paths", "COPY --from=a\nCOPY\nRUN sh /w/gen.sh\n"],
    ["an exec form with a word that is no string", 'COPY --from=a ["/w/gen.sh", 1]\nRUN echo\n'],
    [
      "a file of a stage that a copy of several leaves",
      "COPY --from=a /q/a.sh /w/gen.sh /q/\nRUN sh /w/gen.sh\n",
    ],
  ])("migrateDockerfile gives no step for %s", (_, rest) => {
    expect(dockerWords(`${stageA}${rest}`)).toEqual([]);
  });

  // A copy into a folder under its source would map a path to a deeper one without end.
  it("migrateDockerfile follows each copy once", () => {
    const copy = "COPY --from=a /w /w/sub\nRUN echo\n";
    const text = `FROM node AS a\nRUN ${writes("/w/gen.sh")}FROM a\n${copy}`;

    expect(dockerWords(text)).toEqual([]);
  });

  it("migrateDockerfile gives a step for a file of no known path that a copy may run", () => {
    const copy = "COPY --from=a /w /opt\nRUN sh /opt/x.sh\n";
    const text = `FROM node AS a\nRUN ${writes('"$F"')}FROM node\n${copy}`;

    expect(dockerWords(text)).toEqual(STEP);
  });
});

describe("migrateJustfile and the files that other recipes run", () => {
  const writer =
    "write:\n    #!/bin/sh\n    cat <<EOF > gen.sh\n    npx openapi-typescript api.yaml\n    EOF\n";
  const writerOf = (header: string, path: string): string =>
    writer.replace("write:", header).replace("> gen.sh", `> ${path}`);

  // A user runs any recipes in any order (`just write run`): the order of the file, the
  // dependencies and `&&` do not limit which recipe runs after which.
  it.each([
    ["a recipe after it in the file", `${writer}run:\n    sh gen.sh\n`],
    ["a recipe before it in the file", `run:\n    sh gen.sh\n${writer}`],
    ["a recipe that it depends on", `run:\n    sh gen.sh\n${writerOf("write: run", "gen.sh")}`],
    [
      "a recipe whose argument fills the path",
      `run: (write "gen.sh")\n    sh gen.sh\n${writerOf("write f:", "{{f}}")}`,
    ],
    [
      "a recipe, by the parameter's default",
      `run:\n    sh gen.sh\n${writerOf('write f="gen.sh":', "{{f}}")}`,
    ],
    [
      "any recipe, for a parameter of no known value",
      `run:\n    sh x.sh\n${writerOf("write f:", "{{f}}")}`,
    ],
    ["any recipe, for a path with a variable", `run:\n    sh x.sh\n${writerOf("write:", '"$F"')}`],
    // The user passes any value (`just write x.sh`): a default only adds a value.
    [
      "any recipe, for a parameter whose default names another file",
      `run:\n    sh x.sh\n${writerOf('write f="notes.txt":', "{{f}}")}`,
    ],
    [
      "any recipe, for a parameter that a call fills with another file",
      `run: (write "a.sh")\n    sh gen.sh\n${writerOf('write f="b.sh":', "{{f}}")}`,
    ],
    [
      "any recipe, for a variable of the justfile",
      `d := "out"\nrun:\n    sh x.sh\n${writerOf("write:", "{{d}}/gen.sh")}`,
    ],
  ])("migrateJustfile gives a step for a file that %s runs", (_, text) => {
    expect(words(migrateJustfile(text, "justfile"))).toEqual(STEP);
  });

  it.each([
    ["no recipe runs", `run:\n    echo done\n${writer}`],
    ["a recipe runs another file", `run:\n    sh other.sh\n${writer}`],
  ])("migrateJustfile gives no step where %s", (_, text) => {
    expect(words(migrateJustfile(text, "justfile"))).toEqual([]);
  });
});

describe("migrateYamlCommands and the working directory of steps", () => {
  const yaml = createYamlTextReader();
  /** The step words of a job, whose steps follow `    steps:` unless they hold it. */
  const stepWords = (steps: string): string[] => {
    const job = steps.includes("    steps:\n") ? steps : `    steps:\n${steps}`;
    const text = `jobs:\n  a:\n${job}`;
    const read = yaml.read(text);
    const strings =
      read.kind === "read" ? usedDocumentValues(read.documents, aliasUseClass(GITLAB_CI_FILE)) : [];
    return words(migrateYamlCommands(text, "ci.yml", strings));
  };
  const write = [
    "      - run: |",
    "          cat <<EOF > gen.sh",
    "          npx openapi-typescript api.yaml",
    "          EOF\n",
  ].join("\n");

  it.each([
    ["the same directory", `${write}      - run: sh ./gen.sh\n`, STEP],
    [
      "a working-directory that holds it",
      `${write}      - run: sh gen.sh\n        working-directory: .\n`,
      STEP,
    ],
    [
      "an absolute working-directory",
      `${write.replace("> gen.sh", "> /tmp/gen.sh")}      - run: sh gen.sh\n` +
        "        working-directory: /tmp\n",
      STEP,
    ],
    [
      "another working-directory",
      `${write}      - run: sh gen.sh\n        working-directory: sub\n`,
      [],
    ],
    [
      "a default working-directory",
      `    defaults:\n      run:\n        working-directory: sub\n    steps:\n${write}` +
        "      - run: sh sub/gen.sh\n        working-directory: .\n",
      STEP,
    ],
    [
      "a working-directory with an expression",
      `${write}      - run: sh other/gen.sh\n        working-directory: \${{ inputs.d }}\n`,
      STEP,
    ],
  ])("migrateYamlCommands reads a file run in %s", (_, steps, expected) => {
    expect(stepWords(steps)).toEqual(expected);
  });
});

describe("migrateYamlCommands and shells of no shared file system", () => {
  // Each GitLab CI job runs on its own runner: a file one job writes is not one another runs.
  it("migrateYamlCommands keeps the files of two GitLab CI jobs apart", () => {
    const script = writes("g.sh").replaceAll("\n", "\n    ");
    const text = `a:\n  script: |\n    ${script}\nb:\n  script: sh g.sh\n`;
    const read = createYamlTextReader().read(text);
    const strings =
      read.kind === "read" ? usedDocumentValues(read.documents, aliasUseClass(GITLAB_CI_FILE)) : [];

    expect(words(migrateYamlCommands(text, "ci.yml", strings, GITLAB_CI_FILE))).toEqual([]);
  });
});
