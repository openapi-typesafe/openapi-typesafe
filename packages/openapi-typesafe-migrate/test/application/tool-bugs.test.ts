import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import type { CallbackRewriter, DocumentReaders } from "../../src/application/ports.js";
import { renderReport } from "../../src/application/report.js";
import {
  bugText,
  FileReadingBugError,
  readingFile,
  readingFileAsync,
} from "../../src/application/tool-bugs.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

/**
 * Any error of the tool's own code is a bug (tool-bugs.ts): a file whose migration throws is
 * skipped and named, the other files are still reported, and a write run writes nothing, so a
 * rename with one end in the skipped file is not written half. A reader of the whole project
 * that throws stops the run and names the file it was reading.
 */

const MANIFEST = `${JSON.stringify({ dependencies: { "openapi-fetch": "^0.13.0" } })}\n`;
const PROJECT = {
  "package.json": MANIFEST,
  "src/api.ts": 'import createClient from "openapi-fetch";\n',
  "scripts/gen.sh": "openapi-typescript a.yaml -o b.ts\n",
};

/** A rewriter whose code has a bug for the file at `path`. */
class FailingRewriter implements CallbackRewriter {
  readonly #path: string;

  constructor(path: string) {
    this.#path = path;
  }

  rewrite(text: string, path: string) {
    if (path === this.#path) {
      throw new TypeError("cannot read properties of undefined");
    }
    return new StubCallbackRewriter().rewrite(text, path);
  }
}

const readers = (): DocumentReaders => ({
  json: createJsonTextReader(),
  yaml: createYamlTextReader(),
});

/** Readers whose JSON reader has a bug for a text that holds `marker`. */
function failingJson(marker: string): DocumentReaders {
  const json = createJsonTextReader();
  return {
    ...readers(),
    json: {
      read: (text) => {
        if (text.includes(marker)) {
          throw new RangeError("maximum call stack size exceeded");
        }
        return json.read(text);
      },
    },
  };
}

function setUp(files: Readonly<Record<string, string>> = PROJECT) {
  return {
    files: new InMemoryProjectFiles(files),
    rewriter: new FailingRewriter("src/api.ts"),
    scanner: new QuotedStringScanner(),
    readers: readers(),
    logger: new RecordingLogger(),
  };
}

const SKIPPED_API = {
  path: "src/api.ts",
  reason: { kind: "migration-bug", message: "TypeError: cannot read properties of undefined" },
};

describe("tool bugs", () => {
  it("migrateProject with any error in one file skips it and still reports the others", async () => {
    const dependencies = setUp();

    const migration = await migrateProject(dependencies, { version: "1.0.0", isWrite: false });

    expect(migration.skipped).toEqual([SKIPPED_API]);
    expect(migration.files.map((file) => file.path)).toEqual(["package.json", "scripts/gen.sh"]);
    expect(migration.write).toEqual({ kind: "dry-run" });
  });

  it("migrateProject with a bug in one end of a rename keeps the other ends as they were", async () => {
    const dependencies = setUp();

    const migration = await migrateProject(dependencies, { version: "1.0.0", isWrite: true });

    expect(migration.write).toEqual({
      kind: "held",
      notWritten: ["package.json", "scripts/gen.sh"],
    });
    expect(dependencies.files.written).toEqual([]);
    expect(dependencies.files.files.get("package.json")).toBe(MANIFEST);
    expect(dependencies.logger.events).toContainEqual({
      level: "warn",
      event: "writes_held",
      fields: { notWritten: ["package.json", "scripts/gen.sh"] },
    });
  });

  it("renderReport for held writes names the bug and asks for a report", async () => {
    const migration = await migrateProject(setUp(), { version: "1.0.0", isWrite: true });

    const report = renderReport(migration);

    expect(report).toContain("src/api.ts: the tool could not migrate it (TypeError:");
    expect(report).toContain("Nothing was written: a bug of the tool stopped the migration");
    expect(report).toContain("Please report the bug.");
  });

  it("migrateProject with a bug in the accounting of a file skips that file", async () => {
    // Only the accounting at the single exit reads a JSON file that no kind migrates.
    const data = '{ "tool": "openapi-typescript", "note": "marked" }\n';
    const dependencies = {
      ...setUp({ "data/tools.json": data, "scripts/gen.sh": PROJECT["scripts/gen.sh"] }),
      readers: failingJson("marked"),
    };

    const migration = await migrateProject(dependencies, { version: "1.0.0", isWrite: true });

    expect(migration.skipped).toEqual([
      {
        path: "data/tools.json",
        reason: { kind: "migration-bug", message: "RangeError: maximum call stack size exceeded" },
      },
    ]);
    expect(migration.files.map((file) => file.path)).toEqual(["scripts/gen.sh"]);
    expect(dependencies.files.written).toEqual([]);
  });

  it("migrateProject with a bug in a project-wide reader names the file it was reading", async () => {
    const dependencies = {
      ...setUp({ "deno.json": '{ "importMap": "./deps.json" }\n', ...PROJECT }),
      readers: failingJson("importMap"),
    };

    const run = migrateProject(dependencies, { version: "1.0.0", isWrite: true });

    await expect(run).rejects.toThrow(FileReadingBugError);
    await expect(run).rejects.toMatchObject({
      path: "deno.json",
      bug: "RangeError: maximum call stack size exceeded",
    });
    expect(dependencies.files.written).toEqual([]);
  });
});

describe("readingFile", () => {
  it("readingFile with an error names the file", () => {
    const work = () =>
      readingFile("a.sh", () => {
        throw new Error("boom");
      });

    expect(work).toThrow(new FileReadingBugError("a.sh", new Error("boom")));
    expect(work).toThrow("a.sh: Error: boom");
  });

  it("readingFile inside another keeps the file of the inner one", () => {
    const work = () =>
      readingFile("Makefile", () =>
        readingFile("common.mk", () => {
          throw new Error("boom");
        }),
      );

    expect(work).toThrow(expect.objectContaining({ path: "common.mk" }));
  });

  it("readingFile without an error gives the work's value", () => {
    expect(readingFile("a.sh", () => 1)).toBe(1);
  });

  it("readingFileAsync with a rejected work names the file", async () => {
    const work = readingFileAsync("ci.yml", () => Promise.reject(new TypeError("x")));

    await expect(work).rejects.toMatchObject({ path: "ci.yml", bug: "TypeError: x" });
  });

  it("bugText of a thrown value that is no Error is its text", () => {
    expect(bugText("plain")).toBe("plain");
  });
});
