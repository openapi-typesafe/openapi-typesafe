/**
 * The names of the temporary files of a write. Each run has a name of its own, so two runs at once
 * never touch each other's file, and a leftover of a killed run never blocks a later one. The name
 * says which process made the file, so a later run can tell a leftover from a file in use.
 */

const PREFIX = ".";
const SUFFIX = ".openapi-typesafe-migrate.tmp";
const PART_SEPARATOR = "-";
/** The host, the second its system started, the process and the run. */
const PART_COUNT = 4;
const DIGITS_RE = /^\d+$/;
/** The start of a system is the clock less its uptime, both rounded, and clocks are set. */
const START_TOLERANCE_SECONDS = 5;

/** The system a run is on: process ids mean the same process only within one. */
export interface HostIdentity {
  /** Tells hosts and containers apart; letters and digits only. */
  readonly host: string;
  /** When the system started, in seconds; 0 where `host` is new with each start. */
  readonly startedAt: number;
}

/** What tells one run of the tool from all others. */
export interface RunIdentity {
  /** Undefined where the system cannot be told from others: then no leftover is certain. */
  readonly system: HostIdentity | undefined;
  readonly pid: number;
  /** A random text of letters and digits. */
  readonly run: string;
  /** Whether a process with this id runs; true where that is not known. */
  readonly isRunning: (pid: number) => boolean;
}

/**
 * Whose a temporary file is: of a run whose process is gone, or "unsure": the process may run, or
 * another host or container on a shared disk may have it, whose process ids say nothing here.
 */
export type TemporaryOwner = "finished-run" | "unsure";

const UNKNOWN_HOST = "unknown";

/** Whether a file of this name is a temporary file of the tool, of any run and version. */
export const isTemporaryName = (name: string): boolean =>
  name.startsWith(PREFIX) && name.endsWith(SUFFIX) && name.length >= SUFFIX.length + PREFIX.length;

/** The names that one run gives and reads. */
export class TemporaryNames {
  /** The name of this run's temporary file; it writes one file at a time. */
  readonly own: string;
  readonly #identity: RunIdentity;

  constructor(identity: RunIdentity) {
    const { system, pid, run } = identity;
    const parts = [system?.host ?? UNKNOWN_HOST, system?.startedAt ?? 0, pid, run];
    this.own = `${PREFIX}${parts.join(PART_SEPARATOR)}${SUFFIX}`;
    this.#identity = identity;
  }

  /** Whose the temporary file of another run is (above). */
  ownerOf(name: string): TemporaryOwner {
    const parts = name.slice(PREFIX.length, -SUFFIX.length).split(PART_SEPARATOR);
    const [host, startedAt = "", pid = ""] = parts;
    const { system, isRunning } = this.#identity;
    const isReadable =
      parts.length === PART_COUNT && [startedAt, pid].every((n) => DIGITS_RE.test(n));
    if (!isReadable || system === undefined || host !== system.host) {
      return "unsure";
    }
    const isSameStart = Math.abs(Number(startedAt) - system.startedAt) <= START_TOLERANCE_SECONDS;
    return isSameStart && !isRunning(Number(pid)) ? "finished-run" : "unsure";
  }
}
