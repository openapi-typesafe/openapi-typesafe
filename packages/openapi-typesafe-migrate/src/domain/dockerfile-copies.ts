/**
 * The copies of files from another stage that a Dockerfile instruction makes, as written:
 * `COPY --from=a <source>... <destination>` in shell or exec form, and the mounts of a
 * `RUN --mount=type=bind,from=a,source=…,target=…` (or a cache seeded from a stage), which put
 * a path of stage `a` at the target while the RUN runs. A `--from` that names no stage of the
 * file names an image, which writes none of the file's files: that is left to the caller.
 */

/** A copy as written: the stage or image it copies from, its sources and destination. */
export interface WrittenCopy {
  readonly from: string;
  readonly sources: readonly string[];
  readonly destination: string;
  /**
   * Whether the copy keeps the folders of each source under the destination (`COPY --parents`),
   * from the root, or from a `/./` in the source when it has one.
   */
  readonly keepsParents?: boolean;
}

const COPY = "COPY";
const RUN = "RUN";
const FLAG_START = "--";
const FROM_FLAG = "--from=";
const MOUNT_FLAG = "--mount=";
/** `--parents`, a boolean flag: BuildKit reads it bare or as `=true` (bflag.go). */
const PARENTS_FLAGS: ReadonlySet<string> = new Set(["--parents", "--parents=true"]);
const EXEC_START = "[";
const BLANKS_RE = /[ \t\r\n]+/;
const MOUNT_SEPARATOR = ",";
const VALUE_SEPARATOR = "=";
const BIND = "bind";
/**
 * The mount types that put files of another stage in place: a bind of a stage, and a cache
 * seeded from one (`type=cache,from=a,source=/w`). BuildKit reads the type in any case
 * (commands_runmount.go), as it reads the keys.
 */
const STAGE_MOUNT_TYPES: ReadonlySet<string> = new Set([BIND, "cache"]);
/** The root of the stage, which a mount binds when it names no `source`. */
const ROOT = "/";
const MOUNT_KEYS = {
  type: ["type"],
  from: ["from"],
  source: ["source", "src"],
  target: ["target", "dst", "destination"],
} as const;

/** The flags and the rest of an instruction's text after its keyword. */
function flagsAndRest(text: string): { flags: string[]; rest: string } {
  const flags: string[] = [];
  const trimmed = text.trimStart();
  const keywordEnd = trimmed.search(BLANKS_RE);
  let rest = keywordEnd === -1 ? "" : trimmed.slice(keywordEnd).trimStart();
  while (rest.startsWith(FLAG_START)) {
    const end = rest.search(BLANKS_RE);
    flags.push(end === -1 ? rest : rest.slice(0, end));
    rest = end === -1 ? "" : rest.slice(end).trimStart();
  }
  return { flags, rest };
}

/** The words of a `COPY` after its flags: a JSON array, else blank-separated words. */
function copyWords(rest: string): readonly string[] {
  if (rest.startsWith(EXEC_START)) {
    try {
      const parsed: unknown = JSON.parse(rest.trimEnd());
      if (Array.isArray(parsed) && parsed.every((word) => typeof word === "string")) {
        return parsed;
      }
    } catch (error) {
      // Docker reads a list that is no JSON as the words of the shell form.
      if (!(error instanceof SyntaxError)) {
        throw error;
      }
    }
  }
  return rest.split(BLANKS_RE).filter((word) => word !== "");
}

/** The copy of a `COPY --from=` instruction, else undefined. */
export function copyFromStage(keyword: string, text: string): WrittenCopy | undefined {
  if (keyword !== COPY) {
    return undefined;
  }
  const { flags, rest } = flagsAndRest(text);
  const from = flags.find((flag) => flag.startsWith(FROM_FLAG));
  const words = copyWords(rest);
  const destination = words.at(-1);
  if (from === undefined || destination === undefined || words.length < 2) {
    return undefined;
  }
  const keepsParents = flags.some((flag) => PARENTS_FLAGS.has(flag));
  return {
    from: from.slice(FROM_FLAG.length),
    sources: words.slice(0, -1),
    destination,
    keepsParents,
  };
}

/** The value of the first of `keys` that a mount's options set. */
const optionOf = (options: ReadonlyMap<string, string>, keys: readonly string[]) =>
  keys.map((key) => options.get(key)).find((value) => value !== undefined);

/** The bind mount of another stage that one `--mount=` value makes, else undefined. */
function mountCopy(value: string): WrittenCopy | undefined {
  const options = new Map(
    value.split(MOUNT_SEPARATOR).map((option) => {
      const at = option.indexOf(VALUE_SEPARATOR);
      return [option.slice(0, at).toLowerCase(), option.slice(at + 1)] as const;
    }),
  );
  const type = (optionOf(options, MOUNT_KEYS.type) ?? BIND).toLowerCase();
  const from = optionOf(options, MOUNT_KEYS.from);
  const target = optionOf(options, MOUNT_KEYS.target);
  if (!STAGE_MOUNT_TYPES.has(type) || from === undefined || target === undefined) {
    return undefined;
  }
  return { from, sources: [optionOf(options, MOUNT_KEYS.source) ?? ROOT], destination: target };
}

/** The bind mounts of other stages that a `RUN` makes. */
export function runMounts(keyword: string, text: string): WrittenCopy[] {
  if (keyword !== RUN) {
    return [];
  }
  return flagsAndRest(text)
    .flags.filter((flag) => flag.startsWith(MOUNT_FLAG))
    .flatMap((flag) => mountCopy(flag.slice(MOUNT_FLAG.length)) ?? []);
}
