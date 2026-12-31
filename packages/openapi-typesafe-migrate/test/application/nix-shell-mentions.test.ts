import { describe, expect, it } from "vitest";
import { migrated } from "../support/makefile-projects.js";

/** The old name as a word of the shell texts of a Nix file, as in a script (finding F7). */

const LOOP = [
  "for cli in openapi-typescript swagger2openapi; do",
  '  ln -s "$from/$cli" "$out/$cli"',
  "done",
];

/** What starts an interpolation of Nix. */
const HOLE = "$" + "{";

const flake = (head: string, lines: readonly string[]): string =>
  ["{ pkgs }: {", `  ${head} ''`, ...lines.map((line) => `    ${line}`), "  '';", "}", ""].join(
    "\n",
  );

/** The lines of a file that its `old-name-left` steps name. */
async function leftLines(path: string, text: string): Promise<string[]> {
  const { steps } = await migrated({ [path]: text });
  return steps(path).flatMap((step) => (step.kind === "old-name-left" ? [step.location] : []));
}

describe("migrateProject and the shell texts of a Nix file", () => {
  it.each([
    ["a phase", "installPhase ="],
    ["a script of a devenv", "exec ="],
    ["a script that nixpkgs writes", 'link = pkgs.writeShellScriptBin "link"'],
  ])("migrateProject reports a loop over names in %s as in a script", async (_, head) => {
    expect(await leftLines("flake.nix", flake(head, LOOP))).toEqual(["flake.nix:3"]);
    expect(await leftLines("link.sh", LOOP.join("\n"))).toEqual(["link.sh:1"]);
  });

  it("migrateProject reports the line of the name after an escape and an interpolation", async () => {
    const before = [`dir=${HOLE}pkgs.nodejs}/bin`, `x=''${HOLE}y}`, ""];

    const lines = await leftLines("flake.nix", flake("installPhase =", [...before, ...LOOP]));

    expect(lines).toEqual(["flake.nix:6"]);
  });

  it.each([
    ["text that a phase prints", "installPhase =", "echo openapi-typescript is linked"],
    ["a comment of a phase", "installPhase =", "# the openapi-typescript command"],
    ["a string that nix does not run", "description =", "Types by openapi-typescript for us"],
  ])("migrateProject reports nothing for %s", async (_, head, line) => {
    expect(await leftLines("flake.nix", flake(head, [line]))).toEqual([]);
  });
});
