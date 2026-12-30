/** Checks of the texts a release publishes and nobody can correct afterwards (ADR-007). */

/**
 * The longest body GitHub accepts for a release, in characters. A longer one fails with HTTP 422,
 * after the packages are on npm: no tag, no release and no docs deployment.
 */
export const MAX_RELEASE_NOTES_LENGTH = 125_000;

const RELEASE_CANDIDATE = /release candidate|\b\d+\.\d+\.\d+-rc\b/i;

/** Whether a version is a prerelease (`1.0.0-rc.3`), which may call itself a release candidate. */
export function isPrerelease(version) {
  return version.includes("-");
}

/** Problems of the texts of one package version, as sentences; an empty list when it may go out. */
export function findReleaseTextProblems({ name, version, readme, notes }) {
  const problems = [];
  if (!isPrerelease(version)) {
    const lines = readme.split("\n");
    const index = lines.findIndex((line) => RELEASE_CANDIDATE.test(line));
    if (index !== -1) {
      const place = `README.md:${index + 1}`;
      problems.push(`${name}@${version}: ${place} speaks of a release candidate: ${lines[index]}`);
    }
  }
  if (notes.trim() === "") {
    problems.push(`${name}@${version}: CHANGELOG.md has no text for this version`);
  }
  if (notes.length > MAX_RELEASE_NOTES_LENGTH) {
    problems.push(
      `${name}@${version}: the changelog section has ${notes.length} characters, ` +
        `GitHub releases take ${MAX_RELEASE_NOTES_LENGTH}`,
    );
  }
  return problems;
}
