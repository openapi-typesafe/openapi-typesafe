import { createHash } from "node:crypto";
import type { HostIdentity, RunIdentity } from "../node-project-files/temporary-names.js";

/** What tells this run of the tool, and the system it is on, from all others. */

const LINUX = "linux";
/** New with each start of the kernel, and the same in every container of it. */
const BOOT_ID_FILE = "/proc/sys/kernel/random/boot_id";
/** The containers of one kernel count their processes apart, each in a namespace of its own. */
const PROCESS_NAMESPACE_LINK = "/proc/self/ns/pid";
const HASH_LENGTH = 12;
const MILLISECONDS_PER_SECOND = 1000;
const NO_PROCESS_CODE = "ESRCH";
const ANY_SIGNAL_CHECK = 0;

/** The system calls that tell a system and its processes. */
export interface IdentityHost {
  readonly platform: NodeJS.Platform;
  readonly pid: number;
  readonly hostname: () => string;
  /** Seconds since the system started. */
  readonly uptime: () => number;
  readonly now: () => Date;
  readonly readFile: (path: string) => string;
  readonly readLink: (path: string) => string;
  /** Signal 0 sends nothing; it fails where the process is not there. */
  readonly kill: (pid: number, signal: number) => unknown;
  readonly randomText: () => string;
}

const hashOf = (parts: readonly string[]): string =>
  createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, HASH_LENGTH);

/** The identity of a Linux system, or undefined where `/proc` does not tell it. */
function linuxIdentity({ readFile, readLink }: IdentityHost): HostIdentity | undefined {
  try {
    const host = hashOf([readFile(BOOT_ID_FILE), readLink(PROCESS_NAMESPACE_LINK)]);
    return { host, startedAt: 0 };
  } catch {
    // A sandbox hides `/proc`: the caller then takes no leftover for a finished run's.
    return undefined;
  }
}

function systemIdentity(host: IdentityHost): HostIdentity | undefined {
  if (host.platform === LINUX) {
    return linuxIdentity(host);
  }
  const startedAt = Math.round(host.now().getTime() / MILLISECONDS_PER_SECOND - host.uptime());
  return { host: hashOf([host.platform, host.hostname()]), startedAt };
}

/** Whether a process runs: only "no such process" says that it does not. */
function isRunning(host: IdentityHost, pid: number): boolean {
  try {
    host.kill(pid, ANY_SIGNAL_CHECK);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== NO_PROCESS_CODE;
  }
}

/** The identity of this run (above). */
export const createRunIdentity = (host: IdentityHost): RunIdentity => ({
  system: systemIdentity(host),
  pid: host.pid,
  run: host.randomText(),
  isRunning: (pid) => isRunning(host, pid),
});
