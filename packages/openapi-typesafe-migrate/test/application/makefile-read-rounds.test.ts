import { describe, expect, it } from "vitest";
import type { ProjectMakefiles } from "../../src/application/called-makefiles.js";
import { planCalledMakefiles } from "../../src/application/called-makefiles.js";
import {
  MakefileReadStalledError,
  type ReadContext,
  readRound,
} from "../../src/application/makefile-read-context.js";
import { NO_WORK_METER } from "../../src/domain/work-meter.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

/** The most reads one round may wait on together (called-makefiles.ts). */
const READS_AT_ONCE = 16;
const INCLUDE_COUNT = 40;

/** Let pending promises run `count` times, so a read ends after the reads given fewer turns. */
async function turns(count: number): Promise<void> {
  for (let turn = 0; turn < count; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * Project files whose reads end in the reverse order they start in, within each kind of read,
 * and that count how many reads of any kind wait at once.
 */
class ReverseEndingFiles extends InMemoryProjectFiles {
  #started = 0;
  #running = 0;
  mostAtOnce = 0;
  readonly unlistedReads: string[] = [];

  async #held<Result>(read: () => Promise<Result>): Promise<Result> {
    this.#running++;
    this.mostAtOnce = Math.max(this.mostAtOnce, this.#running);
    const delay = INCLUDE_COUNT * 2 - this.#started++;
    await turns(Math.max(delay, 0));
    this.#running--;
    return read();
  }

  override read(path: string) {
    return this.#held(() => super.read(path));
  }

  override readUnlisted(path: string) {
    this.unlistedReads.push(path);
    return this.#held(() => super.readUnlisted(path));
  }

  override listFolder(path: string) {
    return this.#held(() => super.listFolder(path));
  }
}

/** The names of `count` included files: `inc/f0.mk` on. */
const includeNames = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => `inc/f${index}.mk`);

/** A project whose Makefile includes many listed, ignored and missing files, and a wildcard. */
function wideProject() {
  const listed = includeNames(INCLUDE_COUNT);
  const project: Record<string, string> = {
    Makefile: lines(...listed.map((one) => `include ${one}`), "-include .env .env.local gone.mk"),
    ...Object.fromEntries(listed.map((one, index) => [one, lines(`V${index} := ${index}`)])),
    "inc/next.mk": lines("NEXT := 1"),
  };
  project[listed.at(-1) as string] = lines("-include $(wildcard mk/*.mk) inc/next.mk");
  const unlisted = {
    ".env": lines("GEN := npx openapi-typescript"),
    ".env.local": lines("PORT := 3000"),
    "mk/a.mk": lines("A := 1"),
  };
  return { project, unlisted };
}

/** What a plan says about every file of a project, to compare two plans. */
function planView(plan: ProjectMakefiles, paths: readonly string[]) {
  return {
    included: [...plan.includedFiles].sort(),
    unread: [...plan.unreadIncludes].sort(),
    missing: [...plan.missingPaths].sort(),
    texts: paths.map((one) => plan.includedText(one)),
    readers: paths.map((one) => plan.readersOf(one)),
    ignored: plan.ignoredSources("Makefile"),
    folder: plan.folderEntries("mk"),
  };
}

describe("planCalledMakefiles and the reads of one round", () => {
  it("planCalledMakefiles waits on many reads of a round at once, at most 16", async () => {
    const { project, unlisted } = wideProject();
    const files = new ReverseEndingFiles(project, [], {}, unlisted);

    await planCalledMakefiles(Object.keys(project), files);

    expect(files.mostAtOnce).toBe(READS_AT_ONCE);
  });

  it("planCalledMakefiles plans the same when the reads of a round end in reverse order", async () => {
    const { project, unlisted } = wideProject();
    const paths = [...Object.keys(project), ...Object.keys(unlisted), "gone.mk"];

    const inOrder = await planCalledMakefiles(
      Object.keys(project),
      new InMemoryProjectFiles(project, [], {}, unlisted),
    );
    const reversed = await planCalledMakefiles(
      Object.keys(project),
      new ReverseEndingFiles(project, [], {}, unlisted),
    );

    expect(planView(reversed, paths)).toEqual(planView(inOrder, paths));
    expect(reversed.ignoredSources("Makefile")).toEqual([
      { path: ".env", line: 1, word: "openapi-typescript" },
    ]);
    expect(reversed.includedText(".env.local")).toBe(unlisted[".env.local"]);
    expect(reversed.missingPaths.has("gone.mk")).toBe(true);
  });

  // `inc/f39.mk` is planned as a Makefile too, run in its own folder, so it names `inc/…` paths.
  it("planCalledMakefiles looks for each file outside the listing once", async () => {
    const { project, unlisted } = wideProject();
    const files = new ReverseEndingFiles(project, [], {}, unlisted);

    await planCalledMakefiles(Object.keys(project), files);

    expect(files.unlistedReads.sort()).toEqual([
      ".env",
      ".env.local",
      "gone.mk",
      "inc/inc/next.mk",
      "inc/mk/*.mk",
      "mk/a.mk",
    ]);
  });
});

describe("readRound", () => {
  /** A context that has read `Makefile` already. */
  function contextWithMakefile(): ReadContext {
    const files = new InMemoryProjectFiles({ Makefile: "X := 1\n" });
    return {
      ...{ project: new Set(["Makefile"]), files, texts: new Map(), tried: new Set(["Makefile"]) },
      ...{ lookedFor: new Set(), missing: new Set(), ignored: new Map() },
      ...{ folders: new Map(), joined: new Map(), meter: NO_WORK_METER },
    };
  }

  it("readRound fails with MakefileReadStalledError when the round reads nothing new", async () => {
    const context = contextWithMakefile();
    const wanted = { pending: ["Makefile"], unknown: [], folders: [] };

    await expect(readRound(wanted, context)).rejects.toThrow(MakefileReadStalledError);
  });

  it("readRound keeps a path outside the listing it looks for", async () => {
    const context = contextWithMakefile();

    await readRound({ pending: [], unknown: [".env"], folders: [] }, context);

    expect([...context.lookedFor]).toEqual([".env"]);
    expect([...context.missing]).toEqual([".env"]);
  });
});
