import { describe, expect, it } from "vitest";
import { manualStepMessage } from "../../src/application/manual-step-messages.js";
import { migrated } from "../support/makefile-projects.js";

/** The steps at pinned old packages name the version that the manifest gets (note 2 of the audit). */

const VERSION = "1.0.0";

const messagesOf = async (path: string, text: string) =>
  (await migrated({ [path]: text })).steps(path).map(manualStepMessage);

describe("migrateProject and pinned old packages", () => {
  it.each([
    ["npx openapi-typescript@7.13.0 a.yaml", `openapi-typesafe@${VERSION}`],
    ["npm i -D openapi-typescript@7.13.0", `openapi-typesafe@${VERSION}`],
    ["npm i openapi-fetch@0.17.0", `openapi-typesafe-fetch@${VERSION}`],
    ["npx -p openapi-typescript@7.13.0 openapi-typescript a.yaml", `openapi-typesafe@${VERSION}`],
  ])("migrateProject names the new version for %s", async (command, successor) => {
    const messages = await messagesOf("gen.sh", `${command}\n`);

    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(successor);
  });

  it("migrateProject names the version that it writes into the manifest", async () => {
    const manifest = JSON.stringify({
      scripts: { gen: "npx openapi-typescript@7.13.0 a.yaml" },
      devDependencies: { "openapi-typescript": "7.13.0" },
    });

    const { files, steps } = await migrated({ "package.json": manifest });

    const written = JSON.parse(files.get("package.json") ?? "{}").devDependencies;
    expect(steps("package.json")).toEqual([
      expect.objectContaining({
        kind: "versioned-command",
        newVersion: written["openapi-typesafe"],
      }),
    ]);
  });
});
