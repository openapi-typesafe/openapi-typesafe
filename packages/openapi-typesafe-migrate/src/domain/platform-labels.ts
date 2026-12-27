/**
 * The places of a CI file whose string the CI platform itself reads as a display name or a lock
 * key, and passes to no program (round 27: `concurrency.group: openapi-${{ github.ref }}`, a
 * Buildkite `label: openapi-typescript types`). Such a string is no data that some program may
 * run, so its words get no step. Each place is a whole path of a file of that platform, so
 * `name` under an action's `with` (which the action reads as it likes), or in a YAML file of some
 * other tool, stays data.
 */

/** Any one key or list index. */
const ANY = "*";

/** A CI platform: the files it reads, and the paths of its labels (`*`: any key or index). */
interface LabelPlatform {
  readonly files: RegExp;
  readonly paths: readonly (readonly string[])[];
}

const PLATFORMS: readonly LabelPlatform[] = [
  {
    // GitHub Actions, and Gitea and Forgejo, which read the same workflow format.
    files: /(?:^|\/)\.(?:github|gitea|forgejo)\/workflows\/[^/]+\.ya?ml$/,
    paths: [
      ["name"],
      ["run-name"],
      ["concurrency"],
      ["concurrency", "group"],
      ["jobs", ANY, "name"],
      ["jobs", ANY, "concurrency"],
      ["jobs", ANY, "concurrency", "group"],
      ["jobs", ANY, "steps", ANY, "name"],
    ],
  },
  {
    files: /(?:^|\/)\.buildkite\/[^/]+\.ya?ml$/,
    paths: [
      ["steps", ANY, "label"],
      ["steps", ANY, "key"],
      ["steps", ANY, "group"],
      ["steps", ANY, "steps", ANY, "label"],
      ["steps", ANY, "steps", ANY, "key"],
    ],
  },
];

/** Whether a document path matches a label path. */
const matches = (pattern: readonly string[], path: readonly unknown[]): boolean =>
  pattern.length === path.length &&
  pattern.every((key, index) => key === ANY || key === String(path[index]));

/** Whether a value of a file is at a label path of the file's CI platform. */
export function isPlatformLabel(file: string, path: readonly unknown[]): boolean {
  return PLATFORMS.some(
    (platform) =>
      platform.files.test(file) && platform.paths.some((pattern) => matches(pattern, path)),
  );
}
