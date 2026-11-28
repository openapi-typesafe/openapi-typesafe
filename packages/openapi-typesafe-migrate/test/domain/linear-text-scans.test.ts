import { describe, expect, it } from "vitest";
import { isAzurePipelinesFile } from "../../src/application/project-file-names.js";
import { withoutDollarEscapes } from "../../src/domain/compose-dollar-escapes.js";
import { gitlabIncludedPaths } from "../../src/domain/gitlab-include-patterns.js";
import { asGitlabExpressions } from "../../src/domain/gitlab-interpolations.js";
import { withContinuationsAsBlanks } from "../../src/domain/make-line-text.js";
import { paddedReference } from "../../src/domain/padded-references.js";
import { foldedLines } from "../../src/domain/yaml-shell-text.js";
import { seededRandom } from "../support/seeded-random.js";

/**
 * Each scan here replaced a regular expression whose time grew with the square of its input (or
 * worse, as recheck found). The old expressions are the oracles: each scan must give their result
 * on seeded texts from the characters that matter to it, and on long adversarial texts.
 */
const OLD_AZURE_RE = /^(?:[^/]+[.-])?azure-pipelines(?:[.-][^/]+)?\.ya?ml$/;
const OLD_CONTINUATION_RE = /[ \t]*\\\n[ \t]*/g;
const OLD_DOLLAR_ESCAPE_RE = /\$\$([A-Za-z_][A-Za-z0-9_]*|\{[^}]*\})/g;
const OLD_GITLAB_RE = /\$\[\[(.*?)\]\]/g;
const OLD_FOLDED_RE = /(?<=\S[^\S\n]*)\n(?=[^\S\n]*\S)/g;

const oldScans: Readonly<Record<string, (text: string) => string>> = {
  azure: (name) => String(OLD_AZURE_RE.test(name)),
  continuation: (text) => text.replace(OLD_CONTINUATION_RE, " "),
  // The pad follows the rule of padded-references.ts, which the old scan had no rule for.
  dollar: (text) =>
    text.replace(OLD_DOLLAR_ESCAPE_RE, (written: string, name: string, offset: number) =>
      paddedReference(text, offset, offset + written.length, `$${name}`),
    ),
  gitlab: (text) => text.replace(OLD_GITLAB_RE, "$${{$1}}"),
  folded: (text) => text.replace(OLD_FOLDED_RE, " "),
};

const newScans: Readonly<Record<string, (text: string) => string>> = {
  azure: (name) => String(isAzurePipelinesFile(name)),
  continuation: withContinuationsAsBlanks,
  dollar: withoutDollarEscapes,
  gitlab: asGitlabExpressions,
  folded: foldedLines,
};

const ALPHABETS: Readonly<Record<string, readonly string[]>> = {
  azure: ["azure-pipelines", ".", "-", "x", ".yml", ".yaml", "a", "ml"],
  continuation: [" ", "\t", "\\", "\n", "\\\n", "a"],
  dollar: ["$", "$$", "{", "}", "a", "_", "1", " ", "-"],
  gitlab: ["$[[", "$", "[", "]", "]]", "x", "\n", "\r", " ", " "],
  folded: ["\n", " ", "\t", "\r", "a", " ", " "],
};

/** GitLab include patterns: `*` and `**` are wildcards, the rest stands for itself. */
const INCLUDE_PATTERN_ALPHABET = ["*", "**", "/", "a", ".", "?", "\\", "\n", "$"];
const INCLUDE_PATH_ALPHABET = ["a", "/", ".", "?", "\\", "\n", "$", "b"];
const MIN_INCLUDE_MATCHES = 100;
const INCLUDE_SPECIAL_RE = /[.+?^${}()|[\]\\]/g;
const INCLUDE_WILDCARD_RE = /\*\*?/g;

/** The regular expression the tool built for an include pattern before. */
const oldIncludePattern = (pattern: string): RegExp =>
  new RegExp(
    `^${pattern
      .replace(INCLUDE_SPECIAL_RE, "\\$&")
      .replace(INCLUDE_WILDCARD_RE, (star) => (star === "**" ? ".*" : "[^/]*"))}$`,
  );

const CASES = 4000;
const MAX_PIECES = 12;
const LONG = 3000;

function seededText(random: () => number, alphabet: readonly string[]): string {
  const length = Math.floor(random() * MAX_PIECES);
  return Array.from({ length }, () => alphabet[Math.floor(random() * alphabet.length)]).join("");
}

const ADVERSARIAL: readonly (readonly [string, string])[] = [
  ["azure", `${"a.".repeat(LONG)}azure-pipelines`],
  ["azure", `${"azure-pipelines-".repeat(LONG)}x.yml`],
  ["continuation", `a${" ".repeat(LONG)}b${" \t".repeat(LONG)}\\\n${" ".repeat(LONG)}c`],
  ["dollar", `${"$${".repeat(LONG)}a`],
  ["dollar", `${"$${".repeat(LONG)}}$$${"_".repeat(LONG)}`],
  ["gitlab", `${"$[[".repeat(LONG)}\n]]`],
  ["gitlab", `${"$[[".repeat(LONG)}]]`],
  ["folded", `a${`${" ".repeat(LONG)}\n`.repeat(20)}b`],
  ["folded", `${"a\n".repeat(LONG)}${" \n".repeat(LONG)}`],
];

describe("linear scans against the regular expressions they replaced", () => {
  it.each(Object.keys(ALPHABETS))("the %s scan gives the old result on seeded texts", (kind) => {
    const random = seededRandom(kind.length);
    const differences: string[] = [];
    for (let count = 0; count < CASES; count++) {
      const text = seededText(random, ALPHABETS[kind] ?? []);
      if (newScans[kind]?.(text) !== oldScans[kind]?.(text)) {
        differences.push(JSON.stringify(text));
      }
    }

    expect(differences).toEqual([]);
  });

  it.each(ADVERSARIAL.map(([kind, text], index) => [kind, index, text] as const))(
    "the %s scan gives the old result on adversarial text %d",
    (kind, _, text) => {
      expect(newScans[kind]?.(text)).toBe(oldScans[kind]?.(text));
    },
  );

  it("gitlabIncludedPaths gives the old match on seeded patterns and paths", () => {
    const random = seededRandom(7);
    const differences: string[] = [];
    let matched = 0;
    for (let count = 0; count < CASES; count++) {
      const pattern = seededText(random, INCLUDE_PATTERN_ALPHABET);
      const path = seededText(random, INCLUDE_PATH_ALPHABET);
      const isMatch = oldIncludePattern(pattern).test(path);
      matched += isMatch ? 1 : 0;
      if (gitlabIncludedPaths(pattern, [path]).length !== (isMatch ? 1 : 0)) {
        differences.push(JSON.stringify([pattern, path]));
      }
    }

    expect(differences).toEqual([]);
    expect(matched).toBeGreaterThan(MIN_INCLUDE_MATCHES);
  });

  it("gitlabIncludedPaths gives the old match on a long path and many wildcards", () => {
    const pattern = "**a**a**a**a**a**b";
    const paths = [`${"a/".repeat(LONG)}`, `${"a/".repeat(LONG)}b`];

    expect(gitlabIncludedPaths(pattern, paths)).toEqual([paths[1]]);
  });
});
