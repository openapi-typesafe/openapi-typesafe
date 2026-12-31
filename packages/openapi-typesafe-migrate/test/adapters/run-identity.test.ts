import { describe, expect, it } from "vitest";
import {
  createRunIdentity,
  type IdentityHost,
} from "../../src/adapters/run-identity/run-identity.js";

const failure = (code: string) => Object.assign(new Error(code), { code });
const missing = (): never => {
  throw failure("ENOENT");
};

/** A system that started 100 seconds before its clock's time. */
const hostWith = (parts: Partial<IdentityHost> = {}): IdentityHost => ({
  platform: "darwin",
  pid: 42,
  hostname: () => "laptop",
  uptime: () => 100,
  now: () => new Date("2026-01-01T00:01:40Z"),
  readFile: missing,
  readLink: missing,
  kill: () => true,
  randomText: () => "abc",
  ...parts,
});

const container = (namespace: string, bootId = "boot-1") =>
  hostWith({ platform: "linux", readFile: () => bootId, readLink: () => namespace });

const systemOf = (host: IdentityHost) => createRunIdentity(host).system;

describe("createRunIdentity", () => {
  it("createRunIdentity gives the process and the random text of the run", () => {
    expect(createRunIdentity(hostWith())).toMatchObject({ pid: 42, run: "abc" });
  });

  it("system tells hosts apart by name and by when they started", () => {
    const start = Date.parse("2026-01-01T00:00:00Z") / 1000;

    expect(systemOf(hostWith())?.startedAt).toBe(start);
    expect(systemOf(hostWith())).toEqual(systemOf(hostWith()));
    expect(systemOf(hostWith({ hostname: () => "other" }))?.host).not.toBe(
      systemOf(hostWith())?.host,
    );
  });

  it("system tells containers of one kernel, and two kernels, apart", () => {
    const hosts = [container("pid:[1]"), container("pid:[2]"), container("pid:[1]", "boot-2")].map(
      (host) => systemOf(host)?.host,
    );

    expect(new Set(hosts).size).toBe(3);
    expect(systemOf(container("pid:[1]"))).toEqual(systemOf(container("pid:[1]")));
  });

  it("system is unknown on a Linux that hides its process namespace", () => {
    expect(systemOf(hostWith({ platform: "linux" }))).toBeUndefined();
  });

  it.each([
    ["a process that takes the signal", () => true, true],
    [
      "a process of another user",
      () => {
        throw failure("EPERM");
      },
      true,
    ],
    [
      "no process",
      () => {
        throw failure("ESRCH");
      },
      false,
    ],
  ])("isRunning of %s", (_, kill, expected) => {
    expect(createRunIdentity(hostWith({ kill })).isRunning(5)).toBe(expected);
  });
});
