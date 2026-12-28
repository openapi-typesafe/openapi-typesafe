import type { Finding } from "./argument-findings.js";
import { type KeptReason, keptInSpans } from "./linked-renames.js";
import { appendAll } from "./list-append.js";
import type { CallRead } from "./make-call-groups.js";
import type { MakeTextIndex } from "./make-text-index.js";
import { assignedName, type PlacedLine } from "./make-text-lines.js";
import type { ManualStep } from "./migration-findings.js";
import { isEnvironmentReader, runCommands } from "./shell-policy/value-readers.js";
import type { Span } from "./source/span.js";
import { lastAtMost, offsetsInSpan, spanCover } from "./source/span-cover.js";

/**
 * The readers of a make variable whose value names the generator (ADR-048, stage e), as
 * value-readers.ts reads those of a shell value. The value is renamed only together with every
 * reader, so these readers hold it, with a step at both ends:
 *
 * - a recipe command that runs the variable from its environment (`npx $$N a.yaml -it`) and
 *   keeps old flags after it;
 * - for an exported variable (`export N = …`, `export N`, `.EXPORT_ALL_VARIABLES:`), a recipe
 *   program that gets it in its environment and that the tool does not read (`bash gen.sh`). A
 *   sub-make (`$(MAKE) -C api`) is not one: the tool reads the Makefile it runs with the values
 *   the call gives it (called-makefiles.ts), and a call it cannot follow has its own step.
 *
 * A file that only a reading the tool does not see includes (a `.mk` file read alone: another
 * Makefile's `include`, `MAKEFILES=vars.mk make`, `make -f` of a Makefile outside) gives every
 * variable that no line of it uses to readers the tool cannot name: those values keep the old
 * name with a step that says so.
 */

/** A variable that a step names (`$$N`, `$${N}`, `$(N)`), as its name. */
const STEP_VARIABLE_RE = /^"?\$+[{(]?([A-Za-z_][\w.-]*)[})]?"?$/;
const RECIPE_PREFIX = "\t";
const RECIPE_FLAGS_RE = /^[@+-]*/;
const CONTINUATION = "\\";
/** A make reference to one variable, `$(NAME)`, not an escaped `$$(…)` of the shell. */
const MAKE_REFERENCE_RE = /(?<!\$)\$\(([A-Za-z_][\w.-]*)\)/g;
/**
 * The words that run a sub-make, whose Makefile the tool reads with the call's values; `$(MAKE)`
 * is read as the shell variable `${MAKE}` there, which runs no unread program.
 */
const SUB_MAKES: ReadonlySet<string> = new Set(["make", "gmake"]);
/** The names make runs a Makefile by in its folder (GNU make 3.3); any other is a fragment. */
const RUN_NAMES: ReadonlySet<string> = new Set(["GNUmakefile", "makefile", "Makefile"]);

/**
 * The variables whose assignments hold a rename of the generator, with their spans. Only the
 * lines of the renames are read, by the text's index, so a read costs its own findings.
 */
function renamedValues(findings: readonly Finding[], index: MakeTextIndex) {
  const { lines } = index;
  const renamedLines = new Set(
    findings.flatMap(({ change, offset }) =>
      change?.kind === "command-renamed" ? [index.lineAt(offset)] : [],
    ),
  );
  const values = new Map<string, readonly Span[]>();
  for (const at of [...renamedLines].sort((left, right) => left - right)) {
    // A recipe line is shell text: its `G=…` sets a variable of the shell, not of make.
    const head = lines[headOf(lines, at)]?.text ?? RECIPE_PREFIX;
    const name = head.startsWith(RECIPE_PREFIX) ? undefined : assignedName(head);
    if (name !== undefined && !values.has(name)) {
      values.set(name, index.definitionsOf(name));
    }
  }
  return values;
}

/** The line a run of backslash-continued lines starts at, for the line at `index`. */
function headOf(lines: readonly PlacedLine[], index: number): number {
  let head = index;
  while (head > 0 && lines[head - 1]?.text.endsWith(CONTINUATION) === true) {
    head -= 1;
  }
  return head;
}

/** The first recipe command that may read its environment where the tool cannot see. */
function firstOpenReader(lines: readonly PlacedLine[], hasGenerator: (span: Span) => boolean) {
  for (const line of lines.filter(({ text }) => text.startsWith(RECIPE_PREFIX))) {
    const body = line.text.slice(RECIPE_PREFIX.length);
    const skipped = RECIPE_FLAGS_RE.exec(body)?.[0].length ?? 0;
    const from = line.start + RECIPE_PREFIX.length + skipped;
    // A make reference (`$(GEN)`) is read as the shell variable it becomes, of one length.
    const shellText = body.slice(skipped).replace(MAKE_REFERENCE_RE, "$${$1}");
    const isReader = runCommands(shellText).some((words) => {
      const span = { start: from + (words[0]?.start ?? 0), end: from + (words.at(-1)?.end ?? 0) };
      const isSubMake = SUB_MAKES.has(words[0]?.raw.split("/").at(-1) ?? "");
      return !isSubMake && isEnvironmentReader({ words, span }, hasGenerator);
    });
    if (isReader) {
      return line.start;
    }
  }
  return undefined;
}

/** Why a renamed value is held: its reason, the reader step to point back, and where it reads. */
interface ValueHold {
  readonly reason: KeptReason;
  readonly reader?: Finding;
  readonly at?: number;
}

/** The reasons each renamed value is held for, by name, and the reader steps to point back. */
function holdsOf(findings: readonly Finding[], file: CallRead) {
  const { lines } = file.index;
  const values = renamedValues(findings, file.index);
  const holds = new Map<string, ValueHold>();
  if (values.size === 0) {
    return { values, holds };
  }
  for (const finding of findings) {
    const step = finding.manualStep;
    if (step?.kind !== "variable-not-only-generator" || step.flags.length === 0) {
      continue;
    }
    const name = STEP_VARIABLE_RE.exec(step.variable)?.[1];
    if (name !== undefined && values.has(name)) {
      holds.set(name, { reason: { location: step.location, flags: step.flags }, reader: finding });
    }
  }
  const exported = file.index.exported();
  // A span's end is the end of its line, which no finding of the span is at.
  const isInValue = spanCover(
    [...values.values()].flat().map(({ start, end }) => ({ start, end: end - 1 })),
  );
  // Any rename or step outside the values is at a command the policy read where it is written.
  const generators = findings.flatMap(({ change, manualStep, offset }) =>
    (change ?? manualStep) !== undefined && !isInValue(offset) ? [offset] : [],
  );
  const at = firstOpenReader(lines, offsetsInSpan(generators));
  for (const name of values.keys()) {
    const isExported = exported === "all" || exported.has(name);
    if (isExported && at !== undefined && !holds.has(name)) {
      holds.set(name, { reason: { readBy: file.locate(at) }, at });
    }
  }
  return { values, holds };
}

const isIn = (offset: number, { start, end }: Span): boolean => start <= offset && offset < end;

/** The offset of the first rename of the generator in the spans: the word the value keeps. */
const firstRenameIn = (findings: readonly Finding[], spans: readonly Span[]) =>
  findings.find(
    ({ change, offset }) =>
      change?.kind === "command-renamed" && spans.some((span) => isIn(offset, span)),
  )?.offset;

/**
 * The held value whose lines hold an offset, by binary search over their starts: the one that
 * starts last before it, so a value set inside another's `define` block is its own.
 */
function heldValueAt(values: ReadonlyMap<string, readonly Span[]>, held: ReadonlySet<string>) {
  const entries = [...values]
    .filter(([name]) => held.has(name))
    .flatMap(([name, spans]) => spans.map((span) => ({ ...span, name })))
    .sort((left, right) => left.start - right.start);
  const starts = entries.map(({ start }) => start);
  return (offset: number): string | undefined => {
    const entry = entries[lastAtMost(starts, offset)];
    return entry !== undefined && isIn(offset, entry) ? entry.name : undefined;
  };
}

/** The findings of a read sorted by the held value they are in, and those in none. */
function findingsByValue(
  findings: readonly Finding[],
  valueAt: (offset: number) => string | undefined,
) {
  const outside: Finding[] = [];
  const byValue = new Map<string, Finding[]>();
  for (const finding of findings) {
    const name = valueAt(finding.offset);
    const group = name === undefined ? outside : (byValue.get(name) ?? []);
    group.push(finding);
    if (name !== undefined) {
      byValue.set(name, group);
    }
  }
  return { outside, byValue };
}

/**
 * The findings of a Makefile read with each make value that a reader refuses kept (above): the
 * value's step names the reader, and the reader's step names the value. Each finding is sorted
 * to its value once, so a Makefile of many held values stays linear (round 29).
 */
export function makeValueGroups(findings: readonly Finding[], file: CallRead): Finding[] {
  const { values, holds } = holdsOf(findings, file);
  if (holds.size === 0) {
    return [...findings];
  }
  const { outside, byValue } = findingsByValue(
    findings,
    heldValueAt(values, new Set(holds.keys())),
  );
  const keptAts = new Map<Finding, string>();
  const groups: Finding[] = [];
  for (const [name, { reason, reader, at }] of holds) {
    const spans = values.get(name) ?? [];
    const own = byValue.get(name) ?? [];
    const keptAt = file.locate(firstRenameIn(own, spans) ?? spans[0]?.start ?? 0);
    appendAll(groups, keptInSpans(own, { text: file.text, spans }, reason));
    if (reader !== undefined) {
      keptAts.set(reader, keptAt);
    }
    if (at !== undefined && file.isHere(at)) {
      const manualStep = {
        kind: "value-reader",
        location: file.locate(at),
        variable: name,
        keptAt,
      };
      groups.push({ offset: at, manualStep: manualStep as ManualStep });
    }
  }
  return [...outside, ...groups].map((finding) => {
    const keptAt = keptAts.get(finding);
    return keptAt === undefined ? finding : withValueKeptAt(finding, keptAt);
  });
}

/** A reader step that keeps old flags, naming where the value it runs was kept. */
function withValueKeptAt(finding: Finding, keptAt: string): Finding {
  const { manualStep } = finding;
  return manualStep?.kind === "variable-not-only-generator"
    ? { ...finding, manualStep: { ...manualStep, keptAt } }
    : finding;
}

/**
 * The findings of a fragment read alone (above): each renamed value that no line of it uses
 * keeps the old name, with a step at it.
 */
export function fragmentValueSteps(
  findings: readonly Finding[],
  file: CallRead & { path: string },
) {
  if (RUN_NAMES.has(file.path.split("/").at(-1) ?? "")) {
    return [...findings];
  }
  const unused = [...renamedValues(findings, file.index)].filter(
    ([name]) => !usesName(file.text, name),
  );
  const spans = unused.flatMap(([, spans]) => spans);
  return findings.flatMap((finding): Finding[] => {
    const { change, edit, offset } = finding;
    if (!spans.some((span) => isIn(offset, span)) || change === undefined || edit === undefined) {
      return [finding];
    }
    if (change.kind !== "command-renamed") {
      return [];
    }
    const word = file.text.slice(edit.start, edit.end);
    const manualStep = { kind: "old-name-in-command", location: change.location, word } as const;
    return [{ offset, manualStep, wordSpan: { start: edit.start, end: edit.end } }];
  });
}

/** Whether a make text uses a variable: `$(N)`, `${N}`, or `$N` for a one-letter name. */
const usesName = (text: string, name: string): boolean =>
  text.includes(`$(${name})`) ||
  text.includes(`\${${name}}`) ||
  (name.length === 1 && text.includes(`$${name}`));
