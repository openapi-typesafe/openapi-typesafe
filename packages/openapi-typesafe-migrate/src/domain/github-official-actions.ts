/**
 * What official remote actions write for the later steps of a job, read from their sources: the
 * names they pass on through `core.exportVariable` (`$GITHUB_ENV`). Each also adds folders of the
 * tool it installs to PATH (`core.addPath`): folders outside the project that hold the tool, not
 * the generator, so a search for the generator reads past them as it reads the runner's own PATH.
 * An input that makes an action run more code (`run_install` installs packages and runs their
 * scripts) may write any name, as any other remote action may: the tool cannot read its code.
 * Read from the sources of their default branches in December 2026 (every `exportVariable`).
 * Some names are written only on some runs (setup-node's two only with `registry-url`, and
 * NODE_AUTH_TOKEN only when the step sets it; setup-go's GOROOT only for Go before 1.9;
 * setup-python's LD_LIBRARY_PATH only on Linux, when its folder is not in it yet): a listed
 * name gets a value the run gives, which also holds the value it had, so each is listed.
 * Only a tag or a branch of an official repository runs its code: a commit SHA may be one of
 * any fork (an imposter commit), so such a step may write any name (ADR-048, seventeenth review).
 */

/** What an official action writes: names, names that start with a prefix, and its source. */
export interface OfficialActionWrites {
  readonly names: readonly string[];
  /** Names it builds from its inputs (`JAVA_HOME_<major>_<arch>`), by their fixed start. */
  readonly prefixes: readonly string[];
  /** Inputs that make it run code the tool cannot read, unless set to an off value. */
  readonly codeInputs: readonly string[];
  /** Where the source shows what it writes. */
  readonly source: string;
}

const WRITES_NOTHING = {
  names: [],
  prefixes: [],
  codeInputs: [],
} as const satisfies Omit<OfficialActionWrites, "source">;

/** The official actions by name (`owner/repo` or `owner/repo/path`, in lower case). */
export const OFFICIAL_ACTIONS: ReadonlyMap<string, OfficialActionWrites> = new Map([
  [
    "actions/checkout",
    { ...WRITES_NOTHING, source: "https://github.com/actions/checkout/tree/main/src" },
  ],
  [
    "actions/cache",
    { ...WRITES_NOTHING, source: "https://github.com/actions/cache/tree/main/src" },
  ],
  [
    "actions/cache/restore",
    { ...WRITES_NOTHING, source: "https://github.com/actions/cache/tree/main/src" },
  ],
  [
    "actions/cache/save",
    { ...WRITES_NOTHING, source: "https://github.com/actions/cache/tree/main/src" },
  ],
  [
    "actions/upload-artifact",
    { ...WRITES_NOTHING, source: "https://github.com/actions/upload-artifact/tree/main/src" },
  ],
  [
    "actions/download-artifact",
    { ...WRITES_NOTHING, source: "https://github.com/actions/download-artifact/tree/main/src" },
  ],
  [
    "actions/setup-node",
    {
      ...WRITES_NOTHING,
      names: ["NPM_CONFIG_USERCONFIG", "NODE_AUTH_TOKEN"],
      source: "https://github.com/actions/setup-node/blob/main/src/authutil.ts",
    },
  ],
  [
    "actions/setup-python",
    {
      ...WRITES_NOTHING,
      names: [
        ...["pythonLocation", "Python_ROOT_DIR", "Python2_ROOT_DIR", "Python3_ROOT_DIR"],
        ...["PKG_CONFIG_PATH", "LD_LIBRARY_PATH"],
      ],
      codeInputs: ["pip-install"],
      // The same names in find-pypy.ts and find-graalpy.ts, without LD_LIBRARY_PATH.
      source: "https://github.com/actions/setup-python/blob/main/src/find-python.ts",
    },
  ],
  [
    "actions/setup-go",
    {
      ...WRITES_NOTHING,
      names: ["GOROOT", "GOTOOLCHAIN"],
      source: "https://github.com/actions/setup-go/blob/main/src/main.ts",
    },
  ],
  [
    "actions/setup-java",
    {
      ...WRITES_NOTHING,
      names: ["JAVA_HOME", "GRAALVM_HOME", "GNUPGHOME", "MAVEN_ARGS"],
      prefixes: ["JAVA_HOME_"],
      source: "https://github.com/actions/setup-java/blob/main/src/distributions/base-installer.ts",
    },
  ],
  [
    "actions/setup-dotnet",
    {
      ...WRITES_NOTHING,
      names: ["DOTNET_ROOT"],
      source: "https://github.com/actions/setup-dotnet/blob/main/src/installer.ts",
    },
  ],
  [
    "pnpm/action-setup",
    {
      ...WRITES_NOTHING,
      names: ["PNPM_HOME"],
      codeInputs: ["run_install"],
      source: "https://github.com/pnpm/action-setup/blob/master/src/install-pnpm/run.ts",
    },
  ],
]);

const VERSION_SEPARATOR = "@";
/** A full commit SHA as a ref (`actions/setup-node@1d0ff46…`). */
const COMMIT_SHA_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;
/** Stands for any input, where one expression gives them all (`with: ${{ fromJSON(x) }}`). */
export const ANY_INPUT = " ";
/** The values that turn an input off (`run_install: false`). */
const OFF_VALUES: ReadonlySet<string> = new Set(["", "false", "null"]);

/** The names a step's action may write: a rule over names, or undefined for any name. */
export type WrittenNames = ((name: string) => boolean) | undefined;

/**
 * The names a remote action writes with the inputs of its step (each input's scalar value, or
 * undefined for a list or a map), or undefined where it may write any name.
 */
export function officialActionWrites(
  uses: string,
  inputs: ReadonlyMap<string, string | undefined>,
): WrittenNames {
  const at = uses.indexOf(VERSION_SEPARATOR);
  const ref = at < 0 ? "" : uses.slice(at + 1);
  const name = at < 0 ? uses : uses.slice(0, at);
  // A commit SHA may name a commit of any fork of the repository (an imposter commit), whose
  // code the tool has not read; only a tag or a branch of the official owner is its code.
  const isOwnRef = ref !== "" && !COMMIT_SHA_RE.test(ref);
  const writes = isOwnRef ? OFFICIAL_ACTIONS.get(name.toLowerCase()) : undefined;
  const isCodeRun = (input: string): boolean => {
    const value = inputs.get(input);
    const isSet = inputs.has(input) && (value === undefined || !OFF_VALUES.has(value.trim()));
    return isSet || inputs.has(ANY_INPUT);
  };
  if (writes === undefined || writes.codeInputs.some(isCodeRun)) {
    return undefined;
  }
  const names = new Set(writes.names);
  return (written) =>
    names.has(written) || writes.prefixes.some((prefix) => written.startsWith(prefix));
}
