import { describe, expect, it } from "vitest";
import { textRunFiles } from "../../src/domain/text-run-files.js";

/** The files one shell text runs as shell scripts, as the text writes them. */
const runsOf = (text: string): string[] =>
  textRunFiles("ci.sh", [{ offset: 0, text, folder: "" }], () => []).map(({ written }) => written);

describe("textRunFiles", () => {
  it.each([
    // A program runs by its own shebang, whatever its path is written with.
    ["bash -c 'bun run dev' | sed 's/^/[WEB] /'\n"],
    ['bash -c "$(date)" && "$d"/gen\n'],
    ["bash -c 'bun run dev' && ./gen.js\n"],
  ])("textRunFiles of %j names no file", (text) => {
    expect(runsOf(text)).toEqual([]);
  });

  it.each([
    ['bash "$f"\n'],
    ['"$d"/gen && bash "$f"\n'],
    ['"$d"/gen && bash < "$f"\n'],
    ['"$d"/gen && ls | xargs bash\n'],
    ['"$d"/gen && while read -r l; do eval "$l"; done < "$f"\n'],
  ])("textRunFiles of %j may name any file", (text) => {
    expect(runsOf(text)).toContain("*");
  });
});
