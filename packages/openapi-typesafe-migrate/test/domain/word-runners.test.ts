import { describe, expect, it } from "vitest";
import { findInvocations } from "../../src/domain/shell-invocations/invocation-finder.js";
import { WordRunners } from "../../src/domain/word-runners.js";

const lastOf = (text: string) => {
  const { invocations } = findInvocations(text);
  const invocation = invocations.at(-1);
  if (invocation === undefined) {
    throw new Error("the text has no command");
  }
  return { invocation, runners: new WordRunners(invocations) };
};

/** The words of the command that starts among those of the last command of a text. */
function innerCommand(text: string): string | undefined {
  const { invocation, runners } = lastOf(text);
  const values = invocation.words.map(({ value }) => value);
  const at = runners.commandAt(invocation, values);
  return at === undefined ? undefined : values.slice(at).join(" ");
}

describe("WordRunners.commandAt", () => {
  it.each([
    ['run() { "$@"; }; run npm run gen', "npm run gen"],
    ['run() { eval "$*"; }; run pnpm gen -it', "pnpm gen -it"],
    ["retry-cli --times 3 -- npx turbo run gen", "turbo run gen"],
    ["x node --run gen", undefined],
    ["npm run a npm run gen", undefined],
    ["echo npm run gen", undefined],
    ['say() { printf "%s" "$@"; }; say npm run gen', undefined],
    ['a() { b "$@"; }; b() { a "$@"; }; a npm run gen', undefined],
    ['a() { b "$@"; }; b() { "$@"; }; a npm run gen', "npm run gen"],
    ["run npm install x", "npm install x"],
    ["run a b", undefined],
    ['warn "manager pnpm $a differs from pnpm $b"', undefined],
    ["bash -c 'retry npm run gen'", "npm run gen"],
    ["docker exec web sh -c 'retry npm run gen'", "npm run gen"],
    ['run() { eval "$*"; }; run "retry npm run gen"', "npm run gen"],
  ])("commandAt of %s is %s", (text, inner) => {
    expect(innerCommand(text)).toBe(inner);
  });
});

describe("WordRunners.callsRunner", () => {
  it("callsRunner is true only for a function that may run its words", () => {
    const calls = ['f() { "$@"; }; f g', 'f() { echo "$@"; }; f g', "f g", ". ./lib.sh; f g"].map(
      (text) => {
        const { invocation, runners } = lastOf(text);
        return runners.callsRunner(invocation);
      },
    );

    expect(calls).toEqual([true, false, false, true]);
  });
});
