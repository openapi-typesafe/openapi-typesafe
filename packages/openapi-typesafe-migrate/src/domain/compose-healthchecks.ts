import type { DocumentString } from "./config-documents.js";

/**
 * The health check of a Compose service (`healthcheck.test`). Compose runs a string, and the
 * second item of `["CMD-SHELL", "…"]`, with the container's shell (`/bin/sh -c`), so each is a
 * command value; it runs the items after `"CMD"` as exec form, one word each that no shell
 * splits; `["NONE"]` runs nothing.
 */

const HEALTHCHECK_KEY = "healthcheck";
export const HEALTHCHECK_TEST_KEY = "test";
/** The first item of a test list: how Compose runs the items after it. */
const SHELL_TEST = "CMD-SHELL";
const EXEC_TEST = "CMD";

/** The commands of the health checks of a file. */
export interface HealthCheckTests {
  /** The values that the container's shell runs. */
  readonly shellValues: readonly DocumentString[];
  /** The exec-form lists: the items after `"CMD"`, each one word. */
  readonly execForms: readonly (readonly DocumentString[])[];
}

const isTestPath = (path: readonly unknown[]): boolean =>
  path.at(-1) === HEALTHCHECK_TEST_KEY && path.at(-2) === HEALTHCHECK_KEY;

/** Whether a value is a health check test: the test string, or an item of the test list. */
export const isHealthCheckValue = (path: readonly unknown[]): boolean =>
  isTestPath(typeof path.at(-1) === "number" ? path.slice(0, -1) : path);

/** The items of each test list by the path of the list, each place once, in order. */
function testLists(strings: readonly DocumentString[]): DocumentString[][] {
  const lists = new Map<string, DocumentString[]>();
  const starts = new Set<number>();
  for (const string of strings) {
    const listPath = string.path.slice(0, -1);
    if (typeof string.path.at(-1) !== "number" || !isTestPath(listPath)) {
      continue;
    }
    if (!starts.has(string.start)) {
      starts.add(string.start);
      const key = JSON.stringify(listPath);
      lists.set(key, [...(lists.get(key) ?? []), string]);
    }
  }
  return [...lists.values()];
}

/** The commands that the health checks of a Compose file run. */
export function healthCheckTests(strings: readonly DocumentString[]): HealthCheckTests {
  const lists = testLists(strings);
  const scalars = strings.filter((string) => isTestPath(string.path));
  const shellItems = lists.flatMap(([first, second]) =>
    first?.value === SHELL_TEST && second !== undefined ? [second] : [],
  );
  return {
    shellValues: [...scalars, ...shellItems],
    execForms: lists.filter(([first]) => first?.value === EXEC_TEST).map(([, ...words]) => words),
  };
}
