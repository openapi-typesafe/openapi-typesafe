import { describe, expect, it } from "vitest";
import { withoutPrintedText } from "../../src/domain/make-unread-calls.js";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The text cases of the twenty-first review (ADR-048, twenty-third review): what `echo` or
 * `printf` writes, the arguments of a program that runs none of them (`grep`), the prose of a
 * here-document and what make's `$(info …)` prints are no command places, so they get no step
 * and no rename; the same text where a shell runs it still does.
 */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } });

/** The project's files and the kinds of its steps after the migration. */
async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": MANIFEST, ...files }, {});
  return { files: result.files, kinds: result.allSteps.map(({ kind }) => kind) };
}

describe("migrateProject and text that is no command place in round 21", () => {
  it.each([
    ["gen.sh", 'echo "openapi-typescript was replaced"\n'],
    ["gen.sh", "printf '%s\\n' 'npx openapi-typescript a.yaml -it'\n"],
    ["gen.sh", "grep -rn openapi-typescript src || true\n"],
    ["gen.sh", "cat > NOTES.md <<'EOF'\nWe moved from openapi-typescript.\nEOF\n"],
    ["gen.sh", 'echo "npx openapi-typescript a.yaml -it" > notes.txt\n'],
    ["Makefile", "gen:\n\t$(info openapi-typescript is gone)\n\t@true\n"],
    ["Makefile", "$(warning use openapi-typescript)\ngen:\n\t@true\n"],
    ["Makefile", "gen:\n\t$(info $(info $(info openapi-typescript)))\n"],
  ])("migrateProject keeps %s and gives no step for %j", async (file, text) => {
    const { files, kinds } = await migrated({ [file]: text });

    expect(files[file]).toBe(text);
    expect(kinds).toEqual([]);
  });

  it.each([
    ["gen.sh", 'echo "npx openapi-typescript a.yaml" | sh\n'],
    ["gen.sh", "cat > g.sh <<'EOF'\nnpx openapi-typescript a.yaml\nEOF\nsh g.sh\n"],
    ["gen.sh", "cat node_modules/openapi-typescript/package.json\n"],
    ["Makefile", "gen:\n\t$(info $(shell npx openapi-typescript a.yaml -it))\n"],
  ])("migrateProject still reads the command in %s: %j", async (file, text) => {
    const { files, kinds } = await migrated({ [file]: text });

    expect(files[file] !== text || kinds.length > 0).toBe(true);
  });

  it("migrateProject renames the command next to an echo that names the old package", async () => {
    const text = 'echo "openapi-typescript was replaced"\nnpx openapi-typescript a.yaml\n';

    const { files } = await migrated({ "gen.sh": text });

    expect(files["gen.sh"]).toBe(
      'echo "openapi-typescript was replaced"\nnpx openapi-typesafe a.yaml\n',
    );
  });
});

describe("withoutPrintedText", () => {
  it("withoutPrintedText blanks what make prints and keeps the calls inside it", () => {
    const text = "\t$(info a $(shell b) c)\n";

    expect(withoutPrintedText(text)).toBe("\t$(info   $(shell b)  )\n");
  });

  it("withoutPrintedText keeps the offsets of a deep nest of prints", () => {
    const depth = 2000;
    const text = `${"$(info ".repeat(depth)}x${")".repeat(depth)}`;

    const blanked = withoutPrintedText(text);

    expect(blanked.length).toBe(text.length);
    expect(blanked).not.toContain("x");
  });
});
