import { describe, expect, it } from "vitest";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { documentStrings } from "../../src/domain/config-documents.js";
import { migrateDockerfile } from "../../src/domain/dockerfile-migration.js";
import { migrateJustfile } from "../../src/domain/justfile-migration.js";
import { migrateCommand } from "../../src/domain/script-migration.js";
import {
  composeMaps,
  identityMap,
  sourceOffset,
  sourceSpan,
} from "../../src/domain/source/source-map.js";
import { migrateYamlCommands } from "../../src/domain/yaml-migration.js";

/**
 * An embedded text may be empty (a here-document with no lines): its map keeps its place, so
 * every front-end reads it, and the generator after it, without failing (ADR-048).
 */

const yaml = createYamlTextReader();
const migrateYaml = (text: string) => {
  const read = yaml.read(text);
  const strings = read.kind === "read" ? documentStrings(read.documents) : [];
  return migrateYamlCommands(text, "ci.yml", strings);
};
const GENERATOR = "npx openapi-typescript a.yaml";
const RENAMED = "npx openapi-typesafe a.yaml";

describe("composeMaps and an empty derived text", () => {
  it("composeMaps keeps the place of an empty inner text in the Source", () => {
    const outer = identityMap({ start: 10, end: 20 });
    const inner = { runs: [{ derived: 0, source: 4, length: 0 }], length: 0 };

    const composed = composeMaps(outer, inner);

    expect(sourceOffset(composed, 0)).toBe(14);
    expect(sourceSpan(composed, { start: 0, end: 0 })).toEqual({ start: 14, end: 14 });
  });
});

describe("the front-ends and an empty here-document", () => {
  it.each([
    ["<<", "RUN cat <<E\nE"],
    ["<<-", "RUN cat <<-E\n\tE"],
    ["a bare <<", "RUN <<E\nE"],
  ])("migrateDockerfile reads an empty %s body and the RUN after it", (_, instruction) => {
    const text = `FROM x\n${instruction}\nRUN ${GENERATOR}\n`;

    expect(migrateDockerfile(text, "Dockerfile").text).toBe(text.replace(GENERATOR, RENAMED));
  });

  it.each([
    ["a shebang recipe", "gen:\n    #!/bin/bash\n    cat <<E\n    E\n"],
    ["a recipe line", "gen:\n    cat <<E\n"],
  ])("migrateJustfile reads an empty body in %s and the recipe after it", (_, recipe) => {
    const text = `${recipe}other:\n    ${GENERATOR}\n`;

    expect(migrateJustfile(text, "justfile").text).toBe(text.replace(GENERATOR, RENAMED));
  });

  it("migrateYamlCommands reads an empty body in a run block and the command after it", () => {
    const block = `          cat <<E\n          E\n          ${GENERATOR}\n`;
    const text = `jobs:\n  a:\n    steps:\n      - run: |\n${block}`;

    expect(migrateYaml(text).text).toBe(text.replace(GENERATOR, RENAMED));
  });

  it("migrateCommand reads an empty body in a script and the command after it", () => {
    const text = `cat <<E\nE\n${GENERATOR}\n`;

    expect(migrateCommand(text, "gen.sh").text).toBe(text.replace(GENERATOR, RENAMED));
  });
});
