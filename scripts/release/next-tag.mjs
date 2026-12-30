/**
 * Which versions take the npm tag `next` (ADR-007): `next` names the newest version, prerelease or
 * stable, so a user of `next` never stays on a release candidate that is older than `latest`.
 */

const CORE_PARTS = /^(\d+)\.(\d+)\.(\d+)(?:-|$)/;

/** The numbers of a version without its prerelease part. */
function coreOf(version) {
  const match = CORE_PARTS.exec(version);
  if (match === null) {
    throw new Error(`next-tag: "${version}" is no version`);
  }
  return match.slice(1).map(Number);
}

/**
 * Whether a published stable version replaces `next`: it does when `next` is a prerelease of the
 * same or a lower version. A patch of 1.x leaves `next` on `2.0.0-rc.0`.
 */
export function stableTakesNext(stableVersion, nextVersion) {
  if (nextVersion === "") {
    return true;
  }
  const stable = coreOf(stableVersion);
  const next = coreOf(nextVersion);
  const index = stable.findIndex((part, position) => part !== next[position]);
  if (index === -1) {
    return nextVersion.includes("-");
  }
  return stable[index] > next[index];
}
