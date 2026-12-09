import type { Finding, Locate } from "./argument-findings.js";
import type { DocumentString } from "./config-documents.js";
import { FLAG_RENAMES } from "./package-names.js";

/**
 * The build arguments a Compose service gives its Dockerfile (`build.args`, a map or a list of
 * `NAME=value`), read for old flags (ADR-048, twenty-first review). The Dockerfile's migration
 * renames the flags of its `ARG` defaults and the text that reads them, so a value that Compose
 * sets with an old flag (`FLAGS: -it`) would reach the renamed generator as it is. The value is
 * the user's data, which other programs of the build may read, so it is not renamed: an exact
 * step names the argument and its old flags where Compose writes them.
 */

const SERVICES_KEY = "services";
const BUILD_KEY = "build";
const ARGS_KEY = "args";
const ARGS_PATH_LENGTH = 5;
const ASSIGN = "=";
const BLANKS_RE = /\s+/;

/** The name and value of a build argument, from its key or its `NAME=value` item. */
function argumentOf(value: DocumentString): { name: string; text: string } | undefined {
  const [top, , build, args, key] = value.path;
  const isArgument =
    value.path.length === ARGS_PATH_LENGTH &&
    top === SERVICES_KEY &&
    build === BUILD_KEY &&
    args === ARGS_KEY;
  if (!isArgument) {
    return undefined;
  }
  if (typeof key === "string") {
    return { name: key, text: value.value };
  }
  const equals = value.value.indexOf(ASSIGN);
  return equals < 0
    ? undefined
    : { name: value.value.slice(0, equals), text: value.value.slice(equals + 1) };
}

/** The steps of the Compose build arguments that hold old flags of the generator (above). */
export function composeBuildArgumentFindings(
  strings: readonly DocumentString[],
  locate: Locate,
): Finding[] {
  return strings.flatMap((value) => {
    const argument = argumentOf(value);
    const words = argument?.text.trim().split(BLANKS_RE) ?? [];
    const flags = [...new Set(words.filter((word) => FLAG_RENAMES.has(word)))];
    if (argument === undefined || flags.length === 0) {
      return [];
    }
    const location = locate(value.start);
    const kind = "flags-in-variable" as const;
    const manualStep = { kind, location, variable: argument.name, flags };
    return [{ offset: value.start, manualStep }];
  });
}
