import { describe, expect, it } from "vitest";
import { unknownSettingWarnings } from "../../../openapi-typesafe/src/cli/api-settings.js";
import {
  ALIASES,
  BOOLEAN_FLAGS,
  KNOWN_FLAGS,
  STRING_FLAGS,
} from "../../../openapi-typesafe/src/cli/cli-flag-names.js";
import { API_SETTINGS, TYPESAFE_OPTIONS } from "../../src/domain/generator-options.js";

/**
 * The options of openapi-typesafe that the tool lists for itself, against the list the
 * generator's command line is made of: a new option there must be known here.
 */

const LETTER_LENGTH = 1;
const written = (name: string): string[] =>
  name.length === LETTER_LENGTH ? [`-${name}`, `--${name}`] : [`--${name}`];
const letters = Object.entries(ALIASES);
const lettersOf = (flags: readonly string[]) =>
  letters.filter(([flag]) => flags.includes(flag)).flatMap(([, aliases]) => aliases);
const spellings = (flags: readonly string[]) =>
  new Set([...flags, ...lettersOf(flags)].flatMap(written));
const withArity = (arity: "value" | "boolean") =>
  new Set([...TYPESAFE_OPTIONS].filter(([, own]) => own === arity).map(([name]) => name));

describe("API_SETTINGS", () => {
  it("API_SETTINGS holds the settings that the generator reads, but for output", () => {
    const names = [...KNOWN_FLAGS, ...API_SETTINGS];
    const read = names.filter((name) => unknownSettingWarnings("a", { [name]: true }).length === 0);
    // The generator accepts `contentNever` and does nothing with it.
    const isSame = (name: string) => /^(?:output|content-?never)$/i.test(name);

    expect(API_SETTINGS).toEqual(new Set(read.filter((name) => !isSame(name))));
  });
});

describe("TYPESAFE_OPTIONS", () => {
  it("TYPESAFE_OPTIONS holds the options of the generator that take a value", () => {
    expect(withArity("value")).toEqual(spellings(STRING_FLAGS));
  });

  it("TYPESAFE_OPTIONS holds the boolean options of the generator", () => {
    // yargs-parser itself declares `version`, so the generator's boolean list leaves it out.
    expect(withArity("boolean")).toEqual(spellings([...BOOLEAN_FLAGS, "version"]));
  });

  it("TYPESAFE_OPTIONS holds every option the generator knows", () => {
    const known = [...KNOWN_FLAGS].flatMap(written);

    expect(known.filter((name) => !TYPESAFE_OPTIONS.has(name))).toEqual([]);
  });
});
