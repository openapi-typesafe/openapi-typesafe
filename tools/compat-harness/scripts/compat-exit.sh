# Exit code handling of the compatibility scripts, shared by run-compat.sh and merge-compat.sh.
# shellcheck shell=bash

# Exit code of a harness command that ran and found differences, failures or timeouts. Any other
# non-zero code means the command itself did not finish: 2 for invalid arguments or an error, or
# a signal or out-of-memory exit of node.
readonly FINDINGS_EXIT_CODE=1

# accept_findings <exit code>: returns for findings; ends the script with any other code, so a
# broken run is never reported as "differences found" (or, behind `|| true`, as passed).
accept_findings() {
  if [[ "$1" -ne "${FINDINGS_EXIT_CODE}" ]]; then
    echo "harness command stopped with exit code $1, not with findings" >&2
    exit "$1"
  fi
}
