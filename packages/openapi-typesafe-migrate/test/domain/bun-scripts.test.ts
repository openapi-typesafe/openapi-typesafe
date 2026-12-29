import { describe, expect, it } from "vitest";
import { bunScriptText, mayRunBun } from "../../src/domain/bun-scripts.js";
import { fileCommands } from "../../src/domain/project-commands.js";

const commandsOf = (text: string) =>
  fileCommands({ path: "ci.sh", text, texts: [{ offset: 0, text, folder: "" }] }, () => true);

describe("bunScriptText", () => {
  it.each([
    ["npm run gen", "bun run gen"],
    ["X=1 npm run gen && npm run b", "X=1 bun run gen && bun run b"],
    ["bash -c 'npm run gen'", "bash -c 'bun run gen'"],
    ["pnpm run gen", undefined],
    ["npm  run gen", undefined],
    ["npm run-script gen", undefined],
    ["npm test", undefined],
  ])("bunScriptText of %s is %s", (text, run) => {
    expect(bunScriptText(text)).toBe(run);
  });
});

describe("mayRunBun", () => {
  it("mayRunBun is true for a lock file or a command of bun", () => {
    const found = [
      mayRunBun(["web/bun.lock"], []),
      mayRunBun(["a.sh"], commandsOf("bun run gen")),
      mayRunBun(["a.sh", "package-lock.json"], commandsOf("npm run gen")),
    ];

    expect(found).toEqual([true, true, false]);
  });
});
