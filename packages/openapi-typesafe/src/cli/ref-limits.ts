import { fileRootKindOf, isLocalFileUrl } from "../api/local-file-url.js";
import type { FileCheck } from "../application/ports/file-system.js";
import { withDriveHint } from "../domain/location-text.js";
import { redactLocationSecrets } from "../domain/url-secrets.js";
import type { GeneratorOptions } from "../types.js";
import { cliError } from "./cli-errors.js";
import { type CliRun, parseLocationUrl, unparsedLocationError } from "./cli-output.js";

/** The `$ref` limits of the CLI flags as generator options (threat model R1, R2, ADR-017). */

export type RefLimitOptions = Pick<GeneratorOptions, "localRefRoot" | "remoteRefHosts">;

/**
 * A local `$ref` root as a URL; undefined for a URL of another protocol, a `file:` URL with a
 * host, which name no local folder, a URL that does not parse (`http://[::1/x`), or a location
 * with an existing file at it or above it (`api.yaml`, `file:api.yaml/`, `fileRootKindOf`), so
 * each caller reports it as its own bad value, as it reports the others. A file as the root
 * refused every local `$ref`, also one next to it, as outside the root. A root that does not
 * exist yet is allowed: no `$ref` can load a file from it.
 */
export function localRootUrl(location: string, base: URL, files: FileCheck): URL | undefined {
  const url = parseLocationUrl(location, base);
  const isDirectoryPlace =
    url !== undefined && isLocalFileUrl(url) && fileRootKindOf(url, files) === undefined;
  return isDirectoryPlace ? url : undefined;
}

/**
 * `--local-ref-root` resolves against the working directory, like every other CLI path. A URL
 * that does not parse fails with `CLI_LOCATION_INVALID`, as every location flag does; a URL of
 * another protocol (`https://…`), one that names no local path (`file://host/specs/`) or a file
 * with `CLI_FLAG_INVALID`, both before anything loads.
 */
export function refLimitOptions(run: CliRun): RefLimitOptions {
  const { localRefRoot, remoteRefHosts } = run.args.refLimits;
  const localRoot =
    localRefRoot === undefined
      ? undefined
      : localRootUrl(localRefRoot, run.deps.cwd, run.deps.files);
  if (localRefRoot !== undefined && localRoot === undefined) {
    // Only a URL can fail to parse: a path always resolves.
    if (parseLocationUrl(localRefRoot, run.deps.cwd) === undefined) {
      throw unparsedLocationError("--local-ref-root", localRefRoot);
    }
    const message =
      `--local-ref-root ${redactLocationSecrets(localRefRoot)}: a directory path or a file: URL ` +
      "of a local directory.";
    throw cliError("CLI_FLAG_INVALID", withDriveHint(message, localRefRoot));
  }
  return {
    ...(localRoot === undefined ? {} : { localRefRoot: localRoot }),
    ...(remoteRefHosts === undefined ? {} : { remoteRefHosts }),
  };
}
