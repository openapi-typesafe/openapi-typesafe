import type { RunIdentity } from "../../src/adapters/node-project-files/temporary-names.js";

export const HOST = "a1b2c3";
export const STARTED_AT = 1_000_000;
export const RUNNING_PID = 7;
export const GONE_PID = 8;

/** The identity of a run on a known system where every process but GONE_PID runs. */
export const fixedRunIdentity = (parts: Partial<RunIdentity> = {}): RunIdentity => ({
  system: { host: HOST, startedAt: STARTED_AT },
  pid: 42,
  run: "own",
  isRunning: (pid) => pid !== GONE_PID,
  ...parts,
});

/** The name of the temporary file of another run, on the same system unless `parts` say so. */
export const temporaryNameOf = (
  pid: number,
  { host = HOST, startedAt = STARTED_AT }: { host?: string; startedAt?: number } = {},
): string => `.${host}-${startedAt}-${pid}-other.openapi-typesafe-migrate.tmp`;
