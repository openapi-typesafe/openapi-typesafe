#!/usr/bin/env bash
# Move the npm tags that `npm publish` left behind (ADR-007). `npm publish` tags a stable version
# `latest` and a prerelease `next`; this script adds the other tag where it is due:
#   - a prerelease also takes `latest` while its package has no stable release, so the npm page and
#     `npm install <name>` show working code instead of the deprecated `0.0.0` placeholder;
#   - a stable version also takes `next`, unless `next` is a prerelease of a higher version, so
#     users of `next` do not stay on an old release candidate (`next-tag.mjs`).
#
# Usage: scripts/release/move-dist-tags.sh <release-dir>     (the directory from pack-release.sh)
#        The last step of the publish job in release.yml, after every package is published and its
#        provenance checked. Needs npm 12.2.0 or later and "Allow npm dist-tag" on each package's
#        trusted publisher (RELEASING.md). A rerun adds a tag again, which npm accepts.
set -euo pipefail

readonly ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
readonly RELEASE_DIR="${1:?usage: move-dist-tags.sh <release-dir>}"

move_latest_to_prerelease() {
  local name="$1"
  local version="$2"
  # Assigned first: inside `[[ ]]` a failed lookup would read as "no stable release", and a
  # registry hiccup would make a prerelease `latest`.
  local has_stable_release
  has_stable_release="$("${ROOT_DIR}/scripts/release/has-stable-release.sh" "${name}")"
  if [[ "${has_stable_release}" == "true" ]]; then
    echo "move-dist-tags: ${name}@${version}: a stable release exists, latest unchanged"
    return 0
  fi
  npm dist-tag add "${name}@${version}" latest
  echo "move-dist-tags: ${name}@${version}: tagged latest (no stable release yet)"
}

move_next_to_stable() {
  local name="$1"
  local version="$2"
  local next
  next="$(npm view "${name}" dist-tags.next)"
  local takes_next
  takes_next="$(NEXT_VERSION="${next}" STABLE_VERSION="${version}" node --input-type=module -e "
    import { stableTakesNext } from '${ROOT_DIR}/scripts/release/next-tag.mjs';
    console.log(stableTakesNext(process.env.STABLE_VERSION, process.env.NEXT_VERSION));
  ")"
  if [[ "${takes_next}" != "true" ]]; then
    echo "move-dist-tags: ${name}@${version}: next stays on ${next}"
    return 0
  fi
  npm dist-tag add "${name}@${version}" next
  echo "move-dist-tags: ${name}@${version}: tagged next (was ${next:-unset})"
}

# The manifest is read on descriptor 3, so npm cannot consume it from standard input.
while IFS=$'\t' read -r -u 3 name version _; do
  if [[ "${version}" == *-* ]]; then
    move_latest_to_prerelease "${name}" "${version}"
  else
    move_next_to_stable "${name}" "${version}"
  fi
done 3< "${RELEASE_DIR}/manifest.tsv"
