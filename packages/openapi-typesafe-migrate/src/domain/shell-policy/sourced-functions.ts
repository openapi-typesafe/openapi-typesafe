import { placedAssignments } from "../appended-assignments.js";
import { commandRoles } from "../command-roles.js";
import { appendAll } from "../list-append.js";
import type { FoundInvocations, Invocation } from "../shell-invocations/found-invocations.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import type { LeftName } from "./prior-names.js";
import { changesFolder } from "./source-paths.js";
import {
  ANY_FUNCTION,
  changesOuterShell,
  commandEvents,
  type EventContext,
  eventContext,
  type VariableEvent,
} from "./variable-events.js";

/**
 * The functions a sourced file defines, as a script that sources it and calls one reads them: a
 * call runs the body in the script's shell, so the names the body sets are sets at the call. A
 * name the body sets once, on every path of the body, gets its whole value there; any other may
 * keep the value before the call beside the body's.
 */

/** What a call of one function leaves: the names its body sets, or undefined for any name. */
export type FunctionNames = ReadonlyMap<string, LeftName> | undefined;

/**
 * A file's functions, by name, each with what a call of it leaves. Only lookups, so the tables
 * of sourced files are layered, never copied (function-tables.ts).
 */
export interface FunctionTable {
  has(name: string): boolean;
  get(name: string): FunctionNames;
}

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
    // Code the tool does not read in a subshell of the body changes nothing after it.
    return !changesOuterShell(event.scope);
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

/**
 * One step of a body, in the order the shell runs them: a folder change (the body's names are
 * unknown from there), a call of a function of a sourced file, a call of a function of this
 * file, or another event.
 */
type BodyStep =
  | { readonly kind: "moved" }
  | { readonly kind: "sourced"; readonly names: FunctionNames }
  | { readonly kind: "own"; readonly callee: string }
  | { readonly kind: "event"; readonly event: VariableEvent };

/** The steps of one event of a body: a call of any function is a call of each of the file's. */
function eventSteps(event: VariableEvent, functions: ReadonlySet<string>): BodyStep[] {
  if (event.kind !== "call") {
    return [{ kind: "event", event }];
  }
  const callees = event.callee === ANY_FUNCTION ? [...functions] : [event.callee];
  return callees.map((callee): BodyStep => ({ kind: "own", callee }));
}

/** A body being read, on the explicit stack of the reading: its steps and the names so far. */
interface BodyFrame {
  readonly name: string;
  readonly steps: readonly BodyStep[];
  index: number;
  readonly found: Map<string, LeftName>;
}

/**
 * Reads the bodies of a file's functions once each, following the calls between them. A call of
 * a body not read yet reads that body first, on an explicit stack: a chain of calls of any
 * length does not grow the call stack, and the bodies are read in the order of the recursion.
 */
class FunctionReading {
  private readonly bodies = new Map<string, Invocation[]>();
  private readonly read = new Map<string, FunctionNames | typeof PENDING>();
  private readonly valueAt: ValueAt;
  /** The functions of the files the file sources, which its bodies may call. */
  private readonly sourced: FunctionTable;
  /** What the file's commands are read with: its sources are read as calls of their functions. */
  private readonly context: EventContext;

  constructor(found: FoundInvocations, sourced: FunctionTable) {
    this.sourced = sourced;
    this.context = eventContext(found.invocations, { eventsAt: NO_EVENTS, functions: sourced });
    for (const invocation of found.invocations) {
      const { functionName } = invocation;
      if (functionName !== undefined) {
        const body = this.bodies.get(functionName) ?? [];
        body.push(invocation);
        this.bodies.set(functionName, body);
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
    const functions = new Set(this.bodies.keys());
    return new Map([...functions].map((name) => [name, this.namesOf(name, functions)]));
  }

  /** What a call of `name` leaves; a call back into a function being read may set any name. */
  private namesOf(name: string, functions: ReadonlySet<string>): FunctionNames {
    if (this.read.has(name)) {
      return this.knownNames(name);
    }
    const stack = [this.openFrame(name, functions)];
    for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
      const callee = this.readSteps(frame);
      if (callee !== undefined) {
        stack.push(this.openFrame(callee, functions));
        continue;
      }
      stack.pop();
    }
    return this.knownNames(name);
  }

  /** The names of a body read or being read (unknown: a call back into it). */
  private knownNames(name: string): FunctionNames {
    const known = this.read.get(name);
    return known === PENDING ? undefined : known;
  }

  private openFrame(name: string, functions: ReadonlySet<string>): BodyFrame {
    this.read.set(name, PENDING);
    const steps = this.bodySteps(this.bodies.get(name) ?? [], functions);
    return { name, steps, index: 0, found: new Map() };
  }

  /**
   * Reads a frame's steps until its end, where its names are kept, or until a call of a body
   * not read yet: that body's name, read first, and the frame resumes at the same call.
   */
  private readSteps(frame: BodyFrame): string | undefined {
    const { found, steps } = frame;
    for (let step = steps[frame.index]; step !== undefined; step = steps[frame.index]) {
      if (step.kind === "own" && !this.read.has(step.callee)) {
        return step.callee;
      }
      if (!this.addStep(found, step)) {
        this.read.set(frame.name, undefined);
        return undefined;
      }
      frame.index += 1;
    }
    this.read.set(frame.name, new Map([...found].filter(([, left]) => left !== LOCAL)));
    return undefined;
  }

  /** Adds what one step leaves; false where the body may set any name from there. */
  private addStep(found: Map<string, LeftName>, step: BodyStep): boolean {
    switch (step.kind) {
      case "moved":
        return false;
      case "sourced":
        return this.addCall(found, step.names);
      case "own":
        return this.addCall(found, this.knownNames(step.callee));
      case "event":
        return addEvent(found, step.event, this.valueAt);
    }
  }

  /** The steps of a body, up to its first folder change. */
  private bodySteps(body: readonly Invocation[], functions: ReadonlySet<string>): BodyStep[] {
    const steps: BodyStep[] = [];
    for (const invocation of body) {
      if (changesFolder(invocation)) {
        steps.push({ kind: "moved" });
        return steps;
      }
      const { words } = invocation;
      const callee = words[commandRoles(words).program ?? -1]?.value ?? "";
      if (!functions.has(callee) && this.sourced.has(callee)) {
        steps.push({ kind: "sourced", names: this.sourced.get(callee) });
      }
      for (const event of commandEvents(invocation, this.context)) {
        appendAll(steps, eventSteps(event, functions));
      }
    }
    return steps;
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
/** A source in a sourced file's body: the body may set any name (`addEvent`). */
const NO_EVENTS = (): undefined => undefined;

/** Whether a shell text defines a function. */
export const definesFunction = (text: string): boolean =>
  findInvocations(text).invocations.some(({ functionName }) => functionName !== undefined);

/** The functions a parsed file defines, each with what a call of it leaves. */
export const sourcedFunctions = (found: FoundInvocations, sourced: FunctionTable): FunctionTable =>
  new FunctionReading(found, sourced).table();
