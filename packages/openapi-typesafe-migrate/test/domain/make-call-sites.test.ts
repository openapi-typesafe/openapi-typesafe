import { describe, expect, it } from "vitest";
import {
  allDefinitionSpans,
  definitionSpans,
  flaggedCalls,
} from "../../src/domain/make-call-sites.js";
import { passedFlags, splitFields } from "../../src/domain/shell-policy/caller-arguments.js";

/**
 * The one pass over a Makefile's sets (round 29) gives each variable the spans that the pass of
 * that variable alone gives, on texts with continuations, `define` blocks inside one another's
 * lines, prefixes, recipe lines and names that start alike.
 */
const TEXTS: readonly string[] = [
  "G := openapi-typescript\nGX := 1\nG.x = 2\n",
  "override export G ?= a \\\n  b \\\n  c\nH = 1\n",
  "define G\nH := 1\nendef\nH = 2\n",
  "define G\ndefine H\nx\nendef\nG := 1\n",
  "gen:\n\tG := not make\nG += x\n",
  "G = a \\\ndefine H\nendef\nH := 1\n",
  "G-=1\nG := 2\nexport H\nH != echo\n",
  "",
];

/** The names that a text could set, each word start it has. */
const namesOf = (text: string): string[] => [
  ...new Set(text.split(/[\s:?+!=\\]+/).filter((word) => /^[A-Za-z_]/.test(word))),
];

describe("allDefinitionSpans", () => {
  it.each(TEXTS)("allDefinitionSpans gives each name what definitionSpans gives: %j", (text) => {
    const all = allDefinitionSpans(text);

    const pairs = namesOf(text).map((name) => [name, all.get(name) ?? []]);

    expect(pairs).toEqual(namesOf(text).map((name) => [name, definitionSpans(text, name)]));
  });
});

/** The old flags of each call as the reading of one call's text alone gives them. */
function eachCallAlone(text: string) {
  const closers: Record<string, string> = { "(": ")", "{": "}" };
  return [...text.matchAll(/\$([({])call[ \t]+([^,)}\s]+)[ \t]*,/g)].flatMap((match) => {
    const opener = match[1] as string;
    const from = match.index + match[0].length;
    let depth = 1;
    let end = text.length;
    for (let at = from; at < text.length && end === text.length; at += 1) {
      depth += text[at] === opener ? 1 : text[at] === closers[opener] ? -1 : 0;
      end = depth === 0 ? at : end;
    }
    const words = splitFields(text.slice(from, end).split(","));
    const flags = passedFlags(words).items;
    return flags.length === 0 ? [] : [{ start: match.index, flags, spans: [] }];
  });
}

/** Calls nested in one another, with flags cut by a closer, after `=` and in braces. */
const CALL_TEXTS: readonly string[] = [
  "X := $(call f,-it $(call g,--immutable) -it)\n",
  "X := $(call f,a,$(call g,-it) -x)\n",
  "X := $(call f,--alphabetize=x)y $(call g,-it,$$HOME)\n",
  ["X := $", "{call f,-it $", "{call g,--immutable}} $(call h,-it\n"].join(""),
  "X := $(call f,(-it),-it)) $(call g,)\n",
  "X := $(call f,$(call g,$(call h,-it) a.yaml) --immutable)\n",
  "X := $(call f,\t-it\n\t--immutable )\n",
];

describe("flaggedCalls", () => {
  it.each(CALL_TEXTS)("flaggedCalls gives what each call read alone gives: %j", (text) => {
    const calls = flaggedCalls(text, () => []);

    expect(calls).toEqual(eachCallAlone(text));
  });
});
