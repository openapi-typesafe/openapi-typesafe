#!/usr/bin/env bash
# Build the pinned shell oracles of the migration tool's differential tests (ADR-048): GNU bash and
# GNU make, from their GNU release tarballs, and the just release binary, checked against pinned
# SHA-256 sums.
#
# Usage: scripts/build-shell-oracles.sh <prefix>
#        Installs bash, make and just in <prefix>/bin; a binary already there is kept.
#        Then run the tests with BASH5=<prefix>/bin/bash GNU_MAKE=<prefix>/bin/make
#        JUST=<prefix>/bin/just.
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
readonly JUST_VERSION_PINNED="1.60.0"
readonly JUST_RELEASES="https://github.com/casey/just/releases/download"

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

# The target and the SHA-256 sum of the just release for this machine.
just_release() {
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64)
      echo "x86_64-unknown-linux-musl c8f0c3c43a4ad4061857a491dce23427f2828f24cff2ebb6dd8d8024ba79a131" ;;
    Linux-aarch64)
      echo "aarch64-unknown-linux-musl 0f87f3faa0b6de4316e75e599543d9011476299702015191ad085870466125ca" ;;
    Darwin-arm64)
      echo "aarch64-apple-darwin e106705404a9d8a6309378437503bc32d5e81c60afb194996ea8079f0936debd" ;;
    Darwin-x86_64)
      echo "x86_64-apple-darwin b6eb1eac785f2cde6257b5414848e45402151b491ca1fa18db622c7c8554eb77" ;;
    *)
      echo "no pinned just for $(uname -s) $(uname -m)" >&2
      return 1 ;;
  esac
}

# Download the just release of this machine, check its sum, and copy the binary into the prefix.
install_just() {
  if [[ -x "${PREFIX}/bin/just" ]]; then
    echo "just: kept $("${PREFIX}/bin/just" --version)"
    return 0
  fi
  local release target sum tarball
  release="$(just_release)"
  read -r target sum <<<"${release}"
  tarball="${WORK_DIR}/just.tar.gz"
  curl --fail --silent --show-error --location --output "${tarball}" \
    "${JUST_RELEASES}/${JUST_VERSION_PINNED}/just-${JUST_VERSION_PINNED}-${target}.tar.gz"
  echo "${sum}  ${tarball}" | shasum -a 256 --check --status
  mkdir -p "${PREFIX}/bin"
  tar -xzf "${tarball}" -C "${PREFIX}/bin" just
  echo "just: installed $("${PREFIX}/bin/just" --version)"
}

build_tarball bash "${BASH_VERSION_PINNED}" "${BASH_SHA256}" bash
build_tarball make "${MAKE_VERSION_PINNED}" "${MAKE_SHA256}" make
install_just
