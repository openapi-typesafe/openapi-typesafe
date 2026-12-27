/**
 * How long a test or a hook may run, in every package: a stop for a hung one only. No test measures
 * time by it, and on a busy CI machine a test that starts a compiler or a child process took more
 * than the defaults of Vitest (5 s and 10 s), while it takes under 1 s on an idle one. A test sets
 * a limit of its own only where it needs more.
 */
export const HANG_STOPS = { testTimeout: 60_000, hookTimeout: 60_000 } as const;
