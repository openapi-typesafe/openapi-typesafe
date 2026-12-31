import { assignmentHead, type MakeAssignmentHead } from "./make-definitions.js";
import { findOutsideReferences, makeWords, type TextRange } from "./make-line-text.js";
import { assignmentOf, hideComment, type Line, type Reader } from "./make-line-types.js";
import { DEFAULT_RECIPE_PREFIX, recipePrefixOf } from "./make-recipe-prefix.js";

/**
 * The rule lines of a Makefile: targets, a `:` or `::`, then the prerequisites and an inline
 * recipe after `;`, or an assignment for the targets (`gen: GEN = x`).
 */

const COLON: ReadonlySet<string> = new Set([":"]);
const SEMICOLON: ReadonlySet<string> = new Set([";"]);
const GROUPED_TARGETS = "&";
const DOUBLE_COLON_SECOND = ":";
/** `|` puts order-only prerequisites after the normal ones; both are built first. */
const ORDER_ONLY = "|";
const REFERENCE_START = "$";

/**
 * Read a rule line, or one that sets a variable for its targets. The targets end at the first
 * `:` outside references; an inline recipe starts at a `;` before any comment.
 */
export function readRule(reader: Reader, line: Line, first: number): void {
  const { text, found } = reader;
  const colon = findOutsideReferences(text, { start: first, end: line.content.end }, COLON);
  if (colon === -1 || text[line.start] === recipePrefixOf(reader.prefix)) {
    hideComment(found, line);
    readUnruledLine(reader, line);
    return;
  }
  const targetsEnd = text[colon - 1] === GROUPED_TARGETS ? colon - 1 : colon;
  const targets = makeWords(text, { start: first, end: targetsEnd }).map((word) => word.text);
  const isDoubleColon = text[colon + 1] === DOUBLE_COLON_SECOND;
  const restStart = isDoubleColon ? colon + 2 : colon + 1;
  const rest = { start: restStart, end: line.content.end };
  const head = assignmentHead(text, rest);
  if (head?.kind === "definition") {
    readTargetAssignment(reader, head, { start: first, end: rest.end }, targets);
    hideComment(found, line);
    return;
  }
  const semicolon = findOutsideReferences(text, rest, SEMICOLON);
  const recipes = semicolon === -1 ? [] : [{ start: semicolon + 1, end: line.end }];
  if (semicolon === -1) {
    hideComment(found, line);
  }
  const { prerequisites, inputs } = prerequisitesOf(text, {
    start: restStart,
    end: semicolon === -1 ? rest.end : semicolon,
  });
  reader.recipes = recipes;
  const recipePrefix = recipePrefixOf(reader.prefix) ?? DEFAULT_RECIPE_PREFIX;
  const range = { start: first, end: line.end, isDoubleColon };
  found.rules.push({ ...range, targets, prerequisites, inputs, recipes, recipePrefix });
}

/**
 * A line that is no rule as written (GNU make read.c `eval`). Make stops on one that starts with
 * the recipe prefix ("recipe commences before first target") or that holds no reference
 * ("missing separator"): it is uncertain. One with a reference may expand to a rule head with
 * a recipe after `;` (`$(GEN) a.yaml` with `GEN = gen: ; npx openapi-typescript`), or stops on
 * its expansion: it is uncertain too (`computed-line`). The tool does not read it as a rule head,
 * so each recipe line after it starts with the prefix outside a rule and is uncertain as well:
 * whatever the expansion, make runs it for that rule or stops on it, and either way the tool
 * cannot edit it.
 */
function readUnruledLine(reader: Reader, line: Line): void {
  const { text, found } = reader;
  const written = text.slice(line.content.start, line.content.end);
  const recipePrefix = recipePrefixOf(reader.prefix);
  const isRecipeLine = text[line.start] === recipePrefix;
  // A line in a rule after an unknown prefix is uncertain already (make-lines.ts readLine).
  if (found.uncertain.at(-1)?.start !== line.start) {
    const cause = isRecipeLine
      ? "recipe-outside-rule"
      : written.includes(REFERENCE_START)
        ? "computed-line"
        : "rejected-line";
    found.uncertain.push({ start: line.start, end: line.end, recipePrefix, cause });
  }
}

/** Read an assignment for some targets (`gen: GEN = x`), whose value ends at `range.end`. */
function readTargetAssignment(
  reader: Reader,
  head: Extract<MakeAssignmentHead, { kind: "definition" }>,
  range: TextRange,
  targets: readonly string[],
): void {
  const { nameStart, nameEnd, operator, valueStart } = head.definition;
  const name = reader.text.slice(nameStart, nameEnd);
  const fields = { name, operator, start: range.start, valueStart, valueEnd: range.end, targets };
  reader.found.assignments.push(assignmentOf(reader, head, fields));
}

/** The prerequisites of a rule; a static pattern rule (`a.o: %.o: %.c`) names them last. */
function prerequisitesOf(text: string, range: TextRange) {
  const pattern = findOutsideReferences(text, range, COLON);
  const start = pattern === -1 ? range.start : pattern + 1;
  const words = makeWords(text, { start, end: range.end }).map((word) => word.text);
  const orderOnly = words.indexOf(ORDER_ONLY);
  return {
    prerequisites: words.filter((word) => word !== ORDER_ONLY),
    inputs: orderOnly === -1 ? words : words.slice(0, orderOnly),
  };
}
