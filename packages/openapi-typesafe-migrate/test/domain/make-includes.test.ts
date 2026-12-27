import { describe, expect, it } from "vitest";
import { type IncludedFiles, withIncludedFiles } from "../../src/domain/make-includes.js";
import { folderEntriesOf } from "../../src/domain/make-wildcards.js";

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

const INCLUDED_TEXT = lines("A := 1", "B := 2");
const FILES: IncludedFiles = {
  includedText: (path) => (path === "mk/a.mk" ? INCLUDED_TEXT : undefined),
  folderEntries: folderEntriesOf(["mk/a.mk"]),
  isListed: (path) => path === "mk/a.mk",
  missingPaths: new Set(),
};
const TEXT = lines("X := 0", "include mk/a.mk", "Y := 3", "include mk/a.mk", "Z := 4");

describe("withIncludedFiles and the offsets of each read", () => {
  const source = withIncludedFiles(TEXT, "Makefile", FILES);
  const reads = source.readsOf("mk/a.mk");
  const starts = [source.text.indexOf("A := 1"), source.text.lastIndexOf("A := 1")];

  it("withIncludedFiles gives one read per include line of the file", () => {
    expect(reads).toHaveLength(2);
  });

  it.each([0, 1])("withIncludedFiles places the first character of read %i at 0", (read) => {
    expect(reads[read]?.offsetIn(starts[read] ?? -1)).toBe(0);
  });

  it.each([0, 1])("withIncludedFiles places the last character of read %i at its end", (read) => {
    const last = (starts[read] ?? 0) + INCLUDED_TEXT.length - 1;

    expect(reads[read]?.offsetIn(last)).toBe(INCLUDED_TEXT.length - 1);
  });

  it("withIncludedFiles places no offset of the Makefile itself in a read", () => {
    expect(reads.map((read) => read.offsetIn(source.text.indexOf("Y := 3")))).toEqual([
      undefined,
      undefined,
    ]);
  });

  it("withIncludedFiles places the Makefile's text after an include at its own offset", () => {
    const own = source.own.offsetIn(source.text.indexOf("Y := 3"));

    expect(own).toBe(TEXT.indexOf("Y := 3"));
  });

  it("withIncludedFiles numbers the Makefile's own read 0 and each include read after it", () => {
    expect([source.own.id, ...reads.map(({ id }) => id)]).toEqual([0, 1, 2]);
  });

  it.each([
    ["the Makefile's first line", "X := 0", 0],
    ["the Makefile's text between the includes", "Y := 3", 0],
    ["the Makefile's last line", "Z := 4", 0],
  ])("withIncludedFiles gives the read that holds %s", (_, line, read) => {
    expect(source.readAt(source.text.indexOf(line))).toBe(read);
  });

  it.each([0, 1])("withIncludedFiles gives read %i the first and last offsets of it", (read) => {
    const start = starts[read] ?? 0;
    const id = reads[read]?.id;

    expect([start, start + INCLUDED_TEXT.length - 1].map(source.readAt)).toEqual([id, id]);
  });

  it("withIncludedFiles gives no read for an offset after the joined text", () => {
    expect(source.readAt(source.text.length)).toBeUndefined();
  });
});

/** Deeper than the call stack allows for a recursive walk (it overflowed at 3200). */
const CHAIN_DEPTH = 20_000;

describe("withIncludedFiles and a chain of includes deeper than the call stack", () => {
  const pathOf = (index: number): string => `mk/${index}.mk`;
  const textOf = (index: number): string =>
    index < CHAIN_DEPTH
      ? lines(`V${index} := ${index}`, `include ${pathOf(index + 1)}`)
      : "END := 1\n";
  const files: IncludedFiles = {
    includedText: (path) => textOf(Number(/^mk\/(\d+)\.mk$/.exec(path)?.[1] ?? -1)),
    folderEntries: folderEntriesOf([]),
    isListed: (path) => path.startsWith("mk/"),
    missingPaths: new Set(),
  };

  // A stop for a hung run only: it takes 1 to 2 s on an idle machine and 5 to 10 s, past vitest's
  // default of 5 s, at a load of 30 to 45 on ten cores (2026-12-05).
  it("withIncludedFiles reads every file of the chain without a stack overflow", {
    timeout: 60_000,
  }, () => {
    const source = withIncludedFiles(lines(`include ${pathOf(1)}`), "Makefile", files);

    expect(source.readsOf(pathOf(CHAIN_DEPTH))).toHaveLength(1);
    expect(source.text).toContain("END := 1");
  });
});
