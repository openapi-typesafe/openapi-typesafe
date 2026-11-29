#!/usr/bin/env bash
# Build the pinned shell oracles of the migration tool's differential tests (ADR-047): GNU bash and
# GNU make, from their GNU release tarballs, checked against pinned SHA-256 sums.
#
# Usage: scripts/build-shell-oracles.sh <prefix>
#        Installs <prefix>/bin/bash and <prefix>/bin/make; a binary already there is kept.
#        Then run the tests with BASH5=<prefix>/bin/bash GNU_MAKE=<prefix>/bin/make.
#
# The runner's own shells are not used as oracles: macOS ships bash 3.2, which reads `case` inside
# `$(…)` wrongly, and Ubuntu's make is 4.3. The versions are pinned so a runner image update
# cannot change what the tests compare with.
set -euo pipefail

readonly BASH_VERSION_PINNED="5.3"
readonly BASH_SHA256="0d5cd86965f869a26cf64f4b71be7b96f90a3ba8b3d74e27e8e9d9d5550f31ba"
readonly MAKE_VERSION_PINNED="4.4.1"
readonly MAKE_SHA256="dd16fb1d67bfab79a72f5e8390735c49e3e8e70b4945a15ab1f81ddb78658fb3"
readonly GNU_MIRROR="https://ftp.gnu.org/gnu"

if [[ $# -ne 1 ]]; then
  echo "usage: $0 <prefix>" >&2
  exit 2
fi
mkdir -p "$1"
PREFIX="$(cd "$1" && pwd)"
readonly PREFIX
WORK_DIR="$(mktemp -d)"
readonly WORK_DIR
trap 'rm -rf "${WORK_DIR}"' EXIT

# Download one GNU tarball, check its sum, and build it into the prefix.
build_tarball() {
  local name="$1" version="$2" sum="$3" binary="$4"
  if [[ -x "${PREFIX}/bin/${binary}" ]]; then
    echo "${binary}: kept $("${PREFIX}/bin/${binary}" --version | head -n 1)"
    return 0
  fi
  local tarball="${WORK_DIR}/${name}-${version}.tar.gz"
  curl --fail --silent --show-error --location --output "${tarball}" \
    "${GNU_MIRROR}/${name}/${name}-${version}.tar.gz"
  echo "${sum}  ${tarball}" | shasum -a 256 --check --status
  tar -xzf "${tarball}" -C "${WORK_DIR}"
  (
    cd "${WORK_DIR}/${name}-${version}"
    ./configure --prefix="${PREFIX}" --disable-nls >"${WORK_DIR}/${name}-configure.log" 2>&1
    make -j 4 >"${WORK_DIR}/${name}-build.log" 2>&1
    make install >"${WORK_DIR}/${name}-install.log" 2>&1
  )
  echo "${binary}: built $("${PREFIX}/bin/${binary}" --version | head -n 1)"
}

build_tarball bash "${BASH_VERSION_PINNED}" "${BASH_SHA256}" bash
build_tarball make "${MAKE_VERSION_PINNED}" "${MAKE_SHA256}" make
