import ts from "typescript";

/**
 * The places a script may read a clock, found in its syntax tree. Every reference to the global
 * `Date` or `performance` written in the script counts: as a name (an alias `const D = Date`,
 * `new (Date)()`), as a property (`globalThis.Date`), or as a string key (`globalThis["Date"]`,
 * `Reflect.get(globalThis, "performance")`), except `Date.UTC(…)` and `Date.parse(…)` called
 * with arguments, which compute a fixed time. So do `perf_hooks`, `process.uptime`, `hrtime`,
 * `cpuUsage`, `resourceUsage`, the CPU times of `os.cpus()`, an event's `timeStamp`, the times of
 * a file (`statSync(path).mtimeMs`), `Temporal`, `Intl.DateTimeFormat`, `console.timeEnd` and the
 * generator's own clock port, `monotonicNow`. A name in a type (`: Date`) reads nothing, and a
 * string elsewhere (`"Date"`, the name of a TypeScript type a callback returns) names no global.
 *
 * Not found, and done by no test of the package:
 * - a key computed at run time (`globalThis["Da" + "te"]`, `globalThis["set" + "Timeout"]`);
 * - a global reached through a value at run time (`Object.getPrototypeOf(value).constructor`);
 * - a clock read in another process (a child script, `date` or `/usr/bin/time`);
 * - a duration a test runner measures (`task.result.duration`).
 */

/** Modules whose only use is reading a clock. */
const CLOCK_MODULES = new Set(["perf_hooks", "node:perf_hooks"]);
/** Names that read a clock wherever they are used, as a name, a property or a string key. */
const CLOCK_NAMES = new Set([
  "Date",
  "performance",
  "hrtime",
  "cpuUsage",
  "uptime",
  "monotonicNow",
  "Temporal",
  // `format()` without a date formats the current time.
  "DateTimeFormat",
  "timeEnd",
  "timeLog",
  "resourceUsage",
  // `os.cpus()` reads the time each CPU has spent.
  "cpus",
  // The time an event was made at.
  "timeStamp",
  // The times a file was read, written or made at, which the file system takes from the clock.
  ...["atime", "mtime", "ctime", "birthtime"].flatMap((name) => [name, `${name}Ms`, `${name}Ns`]),
]);
/** Static methods of `Date` that compute a fixed time from their arguments. */
const FIXED_TIME_METHODS = new Set(["UTC", "parse"]);
const DATE = "Date";
/**
 * Timers race a growth check against the clock (`Promise.race([run(), setTimeout(…)])`): a
 * growth check counts executed blocks, and only the test's abort signal ends a hung run. A value
 * use of `AbortSignal` (`AbortSignal.timeout(…)`) or `Atomics` (`Atomics.wait(…)`, a sleep)
 * counts too; a growth check names `AbortSignal` only as the type of the signal the test hands
 * it.
 */
const TIMER_NAMES = new Set(["setTimeout", "setInterval", "setImmediate", "AbortSignal", "Atomics"]);
const TIMER_MODULES = new Set(["timers", "node:timers", "timers/promises", "node:timers/promises"]);

/** Calls whose second argument names a property they read: `Reflect.get(target, "key")`. */
const KEY_READERS = new Set(["get", "getOwnPropertyDescriptor"]);

/** Whether a string is the key of a computed access or of a call that reads a property. */
function isReadKey(node: ts.StringLiteralLike): boolean {
  const { parent } = node;
  if (ts.isElementAccessExpression(parent)) {
    return parent.argumentExpression === node;
  }
  if (!ts.isCallExpression(parent) || !ts.isPropertyAccessExpression(parent.expression)) {
    return false;
  }
  return KEY_READERS.has(parent.expression.name.text) && parent.arguments[1] === node;
}

/** The name an identifier or a property key read by a string names. */
function nameOf(node: ts.Node): string | null {
  if (ts.isIdentifier(node)) {
    return node.text;
  }
  return ts.isStringLiteralLike(node) && isReadKey(node) ? node.text : null;
}

/** Whether a name stands in a type, where it reads nothing (`let at: Date`). */
function isInType(node: ts.Node): boolean {
  return ts.isTypeReferenceNode(node.parent) || ts.isExpressionWithTypeArguments(node.parent);
}

/** Whether a node is `Date` in `Date.UTC(…)` or `Date.parse(…)` called with arguments. */
function isFixedTimeCall(node: ts.Node): boolean {
  const access = node.parent;
  if (!ts.isIdentifier(node) || !ts.isPropertyAccessExpression(access)) {
    return false;
  }
  const call = access.parent;
  const isCallee = ts.isCallExpression(call) && call.expression === access;
  const isFixed = access.expression === node && FIXED_TIME_METHODS.has(access.name.text);
  return isCallee && isFixed && call.arguments.length > 0;
}

/** Whether a node names a clock module or a clock. */
function isClockRead(node: ts.Node): boolean {
  if (ts.isStringLiteralLike(node) && CLOCK_MODULES.has(node.text)) {
    return true;
  }
  const { parent } = node as { parent?: ts.Node };
  const isPropertyKey = parent !== undefined && ts.isPropertyAssignment(parent) && parent.name === node;
  const name = isPropertyKey ? null : nameOf(node);
  if (name === null || !CLOCK_NAMES.has(name) || isInType(node)) {
    return false;
  }
  return !(name === DATE && isFixedTimeCall(node));
}

/** Whether a node names a timer or a timer module. */
function isTimer(node: ts.Node): boolean {
  if (ts.isStringLiteralLike(node)) {
    return TIMER_MODULES.has(node.text) || TIMER_NAMES.has(node.text);
  }
  return ts.isIdentifier(node) && TIMER_NAMES.has(node.text) && !isInType(node);
}

/** What a scan looks for: clock reads always, timers too in a growth check. */
export interface ClockScan {
  readonly isGrowthCheck: boolean;
}

/** The clock reads of a script (and its timers, in a growth check), each as its line and text. */
export function clockReads(
  path: string,
  text: string,
  { isGrowthCheck }: ClockScan = { isGrowthCheck: false },
): string[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (isClockRead(node) || (isGrowthCheck && isTimer(node))) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      found.push(`${path}:${line + 1}: ${node.getText(source)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}
