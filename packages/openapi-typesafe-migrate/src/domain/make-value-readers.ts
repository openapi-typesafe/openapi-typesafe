import type { Finding } from "./argument-findings.js";
import { type KeptReason, keptInSpans } from "./linked-renames.js";
import { type CallRead, definitionSpans } from "./make-call-groups.js";
import type { ManualStep } from "./migration-findings.js";
import { isEnvironmentReader, runCommands } from "./shell-policy/value-readers.js";
import type { Span } from "./source/span.js";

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
const ASSIGNED_NAME_RE = /^([A-Za-z_][\w.-]*)[ \t]*[:?+!]*=/;
const ASSIGNMENT_PREFIXES: ReadonlySet<string> = new Set(["override", "export"]);
const EXPORT_WORD = "export";
const EXPORT_ALL = ".EXPORT_ALL_VARIABLES:";
const RECIPE_PREFIX = "\t";
const RECIPE_FLAGS_RE = /^[@+-]*/;
const BLANKS_RE = /\s+/;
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

/** A line of the text and where it starts. */
interface PlacedLine {
  readonly text: string;
  readonly start: number;
}

/** The lines of a text with their starts. */
function placedLines(text: string): PlacedLine[] {
  let start = 0;
  return text.split("\n").map((line) => {
    const placed = { text: line, start };
    start += line.length + 1;
    return placed;
  });
}

/** The variable a line assigns (`N = …`, `override export N := …`), if it assigns one. */
function assignedName(line: string): string | undefined {
  const words = line.trimStart().split(BLANKS_RE);
  const at = words.findIndex((word) => !ASSIGNMENT_PREFIXES.has(word));
  return ASSIGNED_NAME_RE.exec(words.slice(Math.max(at, 0)).join(" "))?.[1];
}

/** The variables whose assignments hold a rename of the generator, with their spans. */
function renamedValues(findings: readonly Finding[], lines: readonly PlacedLine[], text: string) {
  const renames = findings.flatMap(({ change, offset }) =>
    change?.kind === "command-renamed" ? [offset] : [],
  );
  const values = new Map<string, Span[]>();
  for (const [index, line] of lines.entries()) {
    const end = line.start + line.text.length;
    if (!renames.some((offset) => line.start <= offset && offset < end)) {
      continue;
    }
    // A recipe line is shell text: its `G=…` sets a variable of the shell, not of make.
    const head = lines[headOf(lines, index)]?.text ?? RECIPE_PREFIX;
    const name = head.startsWith(RECIPE_PREFIX) ? undefined : assignedName(head);
    if (name !== undefined && !values.has(name)) {
      values.set(name, definitionSpans(text, name));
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

/** The names the text exports, or all for `.EXPORT_ALL_VARIABLES:`. */
function exportedNames(lines: readonly PlacedLine[]): Set<string> | "all" {
  const names = new Set<string>();
  for (const { text } of lines) {
    const line = text.trimStart();
    if (line.startsWith(EXPORT_ALL)) {
      return "all";
    }
    const words = line.split(BLANKS_RE);
    if (words[0] === EXPORT_WORD) {
      const assigned = assignedName(line);
      for (const name of assigned === undefined ? words.slice(1) : [assigned]) {
        names.add(name);
      }
    }
  }
  return names;
}

/** The first recipe command that may read its environment where the tool cannot see. */
function firstOpenReader(lines: readonly PlacedLine[], generators: readonly number[]) {
  for (const line of lines.filter(({ text }) => text.startsWith(RECIPE_PREFIX))) {
    const body = line.text.slice(RECIPE_PREFIX.length);
    const skipped = RECIPE_FLAGS_RE.exec(body)?.[0].length ?? 0;
    const from = line.start + RECIPE_PREFIX.length + skipped;
    // A make reference (`$(GEN)`) is read as the shell variable it becomes, of one length.
    const shellText = body.slice(skipped).replace(MAKE_REFERENCE_RE, "$${$1}");
    const isReader = runCommands(shellText).some((words) => {
      const span = { start: from + (words[0]?.start ?? 0), end: from + (words.at(-1)?.end ?? 0) };
      const isSubMake = SUB_MAKES.has(words[0]?.raw.split("/").at(-1) ?? "");
      return !isSubMake && isEnvironmentReader({ words, span }, generators);
    });
    if (isReader) {
      return line.start;
    }
  }
  return undefined;
}

/** The reasons each renamed value is held for, by name, and the reader steps to point back. */
function holdsOf(findings: readonly Finding[], lines: readonly PlacedLine[], file: CallRead) {
  const values = renamedValues(findings, lines, file.text);
  const holds = new Map<string, { reason: KeptReason; reader?: Finding; at?: number }>();
  for (const finding of findings) {
    const step = finding.manualStep;
    const name =
      step?.kind === "variable-not-only-generator" && step.flags.length > 0
        ? STEP_VARIABLE_RE.exec(step.variable)?.[1]
        : undefined;
    if (step !== undefined && "flags" in step && name !== undefined && values.has(name)) {
      holds.set(name, { reason: { location: step.location, flags: step.flags }, reader: finding });
    }
  }
  const exported = exportedNames(lines);
  const inValues = [...values.values()].flat();
  // Any rename or step outside the values is at a command the policy read where it is written.
  const generators = findings.flatMap(({ change, manualStep, offset }) =>
    (change ?? manualStep) !== undefined && !inValues.some((span) => isIn(offset, span))
      ? [offset]
      : [],
  );
  const at = values.size === 0 ? undefined : firstOpenReader(lines, generators);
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
 * The findings of a Makefile read with each make value that a reader refuses kept (above): the
 * value's step names the reader, and the reader's step names the value.
 */
export function makeValueGroups(findings: readonly Finding[], file: CallRead): Finding[] {
  const lines = placedLines(file.text);
  const { values, holds } = holdsOf(findings, lines, file);
  let decided: Finding[] = [...findings];
  for (const [name, { reason, reader, at }] of holds) {
    const spans = values.get(name) ?? [];
    const keptAt = file.locate(firstRenameIn(decided, spans) ?? spans[0]?.start ?? 0);
    decided = keptInSpans(decided, { text: file.text, spans }, reason).map((finding) =>
      finding === reader ? withValueKeptAt(finding, keptAt) : finding,
    );
    if (at !== undefined && file.isHere(at)) {
      const manualStep = {
        kind: "value-reader",
        location: file.locate(at),
        variable: name,
        keptAt,
      };
      decided.push({ offset: at, manualStep: manualStep as ManualStep });
    }
  }
  return decided;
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
  const lines = placedLines(file.text);
  const unused = [...renamedValues(findings, lines, file.text)].filter(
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
