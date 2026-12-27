import type { Finding, Locate } from "./argument-findings.js";
import { type ServiceString, serviceStringGroups } from "./compose-service-strings.js";
import type { DocumentValue } from "./config-documents.js";
import { FLAG_RENAMES, mayNameGenerator } from "./package-names.js";

/**
 * The build arguments a Compose service gives its Dockerfile (`build.args`, a map or a list of
 * `NAME=value`), read for old flags (ADR-048, twenty-first review). The Dockerfile's migration
 * renames the flags of its `ARG` defaults and the text that reads them, so a value that Compose
 * sets with an old flag (`FLAGS: -it`) would reach the renamed generator as it is. The value is
 * the user's data, which other programs of the build may read, so it is not renamed: an exact
 * step names the argument and its old flags where Compose writes them, also for a value that an
 * alias gives (`build: *b`, `args: { <<: *a }`; compose-service-strings.ts).
 */

const BUILD_KEY = "build";
const ARGS_KEY = "args";
const ARGS_KEY_LENGTH = 3;
const ASSIGN = "=";
const BLANKS_RE = /\s+/;

/** The name and value of a build argument, from its key or its `NAME=value` item. */
function argumentOf({
  value,
  key: path,
}: ServiceString): { name: string; text: string } | undefined {
  const [build, args, key] = path;
  if (path.length !== ARGS_KEY_LENGTH || build !== BUILD_KEY || args !== ARGS_KEY) {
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

/**
 * The steps of one build argument: its old flags, and the generator's old name in it (round 20:
 * `GEN: openapi-typescript` for `RUN npx $GEN`), which is kept as the user's data too.
 */
function argumentSteps(read: ServiceString, locate: Locate): Finding[] {
  const argument = argumentOf(read);
  if (argument === undefined) {
    return [];
  }
  const { start } = read.value;
  const location = locate(start);
  const words = argument.text.trim().split(BLANKS_RE);
  const flags = [...new Set(words.filter((word) => FLAG_RENAMES.has(word)))];
  const variable = argument.name;
  const flagSteps = flags.length === 0 ? [] : [{ kind: "flags-in-variable", variable, flags }];
  const named = words.filter(mayNameGenerator);
  const nameSteps = named.map((word) => ({ kind: "old-name-in-command", word }) as const);
  return [...nameSteps, ...flagSteps].map(
    (step) => ({ offset: start, manualStep: { ...step, location } }) as Finding,
  );
}

/** The steps of the Compose build arguments that hold old flags or the old name (above). */
export function composeBuildArgumentFindings(
  values: readonly DocumentValue[],
  locate: Locate,
): Finding[] {
  const steps = new Map<number, Finding[]>();
  for (const read of serviceStringGroups(values).flatMap(({ strings }) => strings)) {
    const found = argumentSteps(read, locate);
    if (found.length > 0) {
      steps.set(read.value.start, found);
    }
  }
  return [...steps.values()].flat();
}
