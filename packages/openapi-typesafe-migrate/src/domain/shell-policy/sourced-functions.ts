import { placedAssignments } from "../appended-assignments.js";
import { commandRoles } from "../command-roles.js";
import type { FoundInvocations, Invocation } from "../shell-invocations/found-invocations.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import type { LeftName } from "./prior-names.js";
import { changesFolder } from "./source-paths.js";
import { commandEvents, type VariableEvent } from "./variable-events.js";

/**
 * The functions a sourced file defines, as a script that sources it and calls one reads them: a
 * call runs the body in the script's shell, so the names the body sets are sets at the call. A
 * name the body sets once, on every path of the body, gets its whole value there; any other may
 * keep the value before the call beside the body's.
 */

/** What a call of one function leaves: the names its body sets, or undefined for any name. */
export type FunctionNames = ReadonlyMap<string, LeftName> | undefined;

/** A file's functions, by name, each with what a call of it leaves. */
export type FunctionTable = ReadonlyMap<string, FunctionNames>;

export const NO_FUNCTIONS: FunctionTable = new Map();

type ValueAt = (offset: number) => string | undefined;

/** A name the body declares `local`: its later sets stay in the body. */
const LOCAL: LeftName = { name: "", values: [], isWhole: false };

/**
 * Adds the values a body may leave a name with; undefined values make it open. Only a first set
 * that is sure gives the whole value.
 */
function addValues(found: Map<string, LeftName>, name: string, added: AddedValues) {
  const { texts, isSure } = added;
  const known = found.get(name);
  const isKnown = texts !== undefined && (known === undefined || known.values !== undefined);
  const values = isKnown ? [...(known?.values ?? []), ...texts] : undefined;
  found.set(name, { name, values, isWhole: known === undefined && isSure });
}

/** The values of one set or call in a body, and whether it runs on every path of the body. */
interface AddedValues {
  readonly texts: readonly string[] | undefined;
  readonly isSure: boolean;
}

/** The names one body event leaves, added to `found`; false where the body may set any name. */
function addEvent(found: Map<string, LeftName>, event: VariableEvent, valueAt: ValueAt): boolean {
  if (event.kind === "source") {
    return false;
  }
  if (event.kind !== "set" && event.kind !== "end") {
    return true;
  }
  const { name } = event;
  const known = found.get(name);
  if (event.kind === "set" && event.isLocal) {
    // A name set before its `local` in the body is the caller's: it may hold either value.
    if (known === undefined || known === LOCAL) {
      found.set(name, LOCAL);
    } else {
      addValues(found, name, { texts: undefined, isSure: false });
    }
    return true;
  }
  if (known !== LOCAL) {
    const texts = event.kind === "set" ? event.values.map(valueAt) : [undefined];
    const isSure = event.kind === "set" && event.isSure;
    const known = texts.includes(undefined) ? undefined : (texts as string[]);
    addValues(found, name, { texts: known, isSure });
  }
  return true;
}

/** Reads the bodies of a file's functions once each, following the calls between them. */
class FunctionReading {
  private readonly bodies = new Map<string, Invocation[]>();
  private readonly read = new Map<string, FunctionNames | typeof PENDING>();
  private readonly valueAt: ValueAt;
  /** The functions of the files the file sources, which its bodies may call. */
  private readonly sourced: FunctionTable;

  constructor(found: FoundInvocations, sourced: FunctionTable) {
    this.sourced = sourced;
    for (const invocation of found.invocations) {
      const { functionName } = invocation;
      if (functionName !== undefined) {
        this.bodies.set(functionName, [...(this.bodies.get(functionName) ?? []), invocation]);
      }
    }
    const commands = found.invocations.map(({ words }) => words);
    const placed = new Map(
      placedAssignments(commands).map(({ assignment }) => [
        assignment.word.start,
        assignment.value,
      ]),
    );
    this.valueAt = (offset) => placed.get(offset);
  }

  table(): FunctionTable {
    return new Map([...this.bodies.keys()].map((name) => [name, this.namesOf(name)]));
  }

  /** What a call of `name` leaves; a call back into a function being read may set any name. */
  private namesOf(name: string): FunctionNames {
    const known = this.read.get(name);
    if (known !== undefined || this.read.has(name)) {
      return known === PENDING ? undefined : known;
    }
    this.read.set(name, PENDING);
    const names = this.bodyNames(this.bodies.get(name) ?? []);
    this.read.set(name, names);
    return names;
  }

  private bodyNames(body: readonly Invocation[]): FunctionNames {
    const functions = new Set(this.bodies.keys());
    const found = new Map<string, LeftName>();
    for (const invocation of body) {
      if (changesFolder(invocation)) {
        return undefined;
      }
      const { words } = invocation;
      const callee = words[commandRoles(words).program ?? -1]?.value ?? "";
      const isSourcedCall = !functions.has(callee) && this.sourced.has(callee);
      if (isSourcedCall && !this.addCall(found, this.sourced.get(callee))) {
        return undefined;
      }
      for (const event of commandEvents(invocation, functions)) {
        const isKnown =
          event.kind === "call"
            ? this.addCall(found, this.namesOf(event.callee))
            : addEvent(found, event, this.valueAt);
        if (!isKnown) {
          return undefined;
        }
      }
    }
    return new Map([...found].filter(([, left]) => left !== LOCAL));
  }

  /** Adds what a call in a body leaves; false where it may set any name. */
  private addCall(found: Map<string, LeftName>, called: FunctionNames): boolean {
    for (const [name, left] of called ?? []) {
      if (found.get(name) !== LOCAL) {
        addValues(found, name, { texts: left.values, isSure: false });
      }
    }
    return called !== undefined;
  }
}

const PENDING = "pending";

/** Whether a shell text defines a function. */
export const definesFunction = (text: string): boolean =>
  findInvocations(text).invocations.some(({ functionName }) => functionName !== undefined);

/** The functions a parsed file defines, each with what a call of it leaves. */
export const sourcedFunctions = (found: FoundInvocations, sourced: FunctionTable): FunctionTable =>
  new FunctionReading(found, sourced).table();
