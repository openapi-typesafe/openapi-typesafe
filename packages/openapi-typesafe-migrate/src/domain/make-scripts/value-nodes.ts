import { logicalLines } from "../line-continuations.js";
import type { EmbeddedScript, ScriptMode, StubFlow } from "../source/embedded-script.js";
import { sourceOffset } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import {
  isSharedNode,
  OPEN,
  type SharedNode,
  type ValueNode,
  type ValuePaster,
} from "./paste-choices.js";
import { isEscapeAt, keyOf, referenceAt } from "./paste-sizes.js";
import { type PastedStub, PastedText } from "./pasted-text.js";
import { heldStubs, sharedPipelines } from "./shared-lists.js";

/**
 * Each make value of shell syntax is read once, as a node (ADR-048, step 5 review rounds 3 and
 * 4): its text with its own references pasted, each a node too, so a value that pastes another
 * twice holds two short copies of it, not two whole ones. A value whose middle pipelines are
 * shared (shared-lists.ts) is pasted at a use as its first pipeline, a stub and its last one;
 * the shared pipelines are a script of their own, read once (`bodyScript`). A stub that the
 * shell of a use does not read as a command of its own, or whose shared pipelines it may change
 * (shared-lists.ts `heldStubs`), makes that use paste the whole value, within the bound of one
 * use (paste-choices.ts). The work of a file is then linear: each value is lexed and parsed
 * once, and each use reads its own text, the two ends of what it pastes, and at most
 * `MAX_PASTED_TEXT` more.
 */

const ESCAPE_WIDTH = 2;
const LINE_MODE: ScriptMode = "line";
/** A value is read as one text; a use that splits it in lines is checked again. */
const WHOLE_MODE: ScriptMode = "whole";
const VALUE_JOIN = " ";

/** The length of what a use pastes of a node: its text, with the stub for its shared pipelines. */
const pastedLength = (node: ValueNode): number =>
  node.shared === undefined
    ? node.text.length
    : node.text.length - (node.shared.span.end - node.shared.span.start) + 1;

/** Appends a node at reference `reference` of a text: the stub for its shared pipelines. */
function appendNode(text: PastedText, node: ValueNode, reference: number): void {
  if (isSharedNode(node)) {
    text.copyNode(node, 0, node.shared.span.start, reference);
    text.writeStub(node, reference);
    text.copyNode(node, node.shared.span.end, node.text.length, reference);
    text.bodies.add(node);
  } else {
    text.copyNode(node, 0, node.text.length, reference);
  }
  for (const body of node.bodies) {
    text.bodies.add(body);
  }
}

/** Appends the ranges of a value in full, each reference of it pasted in full too. */
function appendFlatRanges(text: PastedText, ranges: readonly Span[]): void {
  ranges.forEach((range, index) => {
    if (index > 0) {
      text.builder.write(VALUE_JOIN, range.start);
    }
    text.seams.push(text.builder.length);
    appendRangeText(text, range, (span) => appendFlatReference(text, span));
    text.seams.push(text.builder.length);
  });
}

/** Appends a value's own reference in full, or the reference as a hole if it is not known. */
function appendFlatReference(text: PastedText, span: Span): void {
  const written = text.paster.make.text.slice(span.start, span.end);
  const ranges = text.paster.words.valueAt(written, span.start);
  if (ranges === undefined) {
    text.keepJoinedHole(span);
  } else {
    appendFlatRanges(text, ranges);
  }
}

/**
 * Appends the text of one range of a value as make pastes it: `$$` and `\#` as one character,
 * and each reference by `onReference`.
 */
function appendRangeText(text: PastedText, range: Span, onReference: (span: Span) => void): void {
  const source = text.paster.make.text;
  let copied = range.start;
  for (let at = range.start; at < range.end; at++) {
    const reference = referenceAt(text.paster.make, range, at);
    if (reference === undefined && !isEscapeAt(source, at)) {
      continue;
    }
    text.builder.copy(copied, at);
    if (reference === undefined) {
      text.builder.write(source[at + 1] as string, at, ESCAPE_WIDTH);
      copied = at + ESCAPE_WIDTH;
    } else {
      onReference(reference);
      copied = reference.end;
    }
    at = copied - 1;
  }
  text.builder.copy(copied, range.end);
}

/**
 * Pastes the value `ranges` at reference `reference` of a text, whose place in the joined text
 * is `offset`: its node, or the whole value when `isFlat`, within what the text may still paste.
 * False when it is not pasted (too long, or a value that pastes itself): the reference is then
 * named in `unpasted`, and the caller keeps it as a hole.
 */
export function appendValue(
  text: PastedText,
  ranges: readonly Span[],
  place: { readonly offset: number; readonly reference: number; readonly isFlat: boolean },
): boolean {
  const size = text.paster.sizes.sizeOf(ranges);
  const node = place.isFlat ? undefined : valueNode(text.paster, ranges);
  if (node !== undefined && pastedLength(node) <= text.budget) {
    text.budget -= pastedLength(node);
    appendNode(text, node, place.reference);
    return true;
  }
  if (size.length > text.budget) {
    text.unpasted(place.offset);
    return false;
  }
  text.budget -= size.length;
  appendFlatRanges(text, ranges);
  return true;
}

/** A stub that its shell holds, and what its shared pipelines do to the data the shell touches. */
interface HeldStub {
  readonly stub: PastedStub;
  readonly flow: StubFlow;
}

/** The stubs of a text that one shell of it (a line, or all of it) holds (`heldStubs`). */
function heldIn(
  text: string,
  holes: readonly Span[],
  stubs: readonly PastedStub[],
  shell: Span,
): HeldStub[] {
  const inside = (at: number): boolean => at >= shell.start && at <= shell.end;
  const own = stubs.filter((stub) => inside(stub.at));
  if (own.length === 0) {
    return [];
  }
  const shifted = own.map((stub) => ({ ...stub, at: stub.at - shell.start }));
  const spans = holes
    .filter((hole) => inside(hole.start) && inside(hole.end))
    .map((hole) => ({ start: hole.start - shell.start, end: hole.end - shell.start }));
  const held = heldStubs(text.slice(shell.start, shell.end), spans, shifted);
  return own.flatMap((stub) => {
    const group = held.get(stub.at - shell.start);
    return group === undefined ? [] : [{ stub, flow: { ...group, at: stub.at } }];
  });
}

/** The stubs of a text that its shells hold (above), each logical line in `line` mode. */
function heldInShells(text: PastedText, mode: ScriptMode): HeldStub[] {
  if (text.stubs.length === 0) {
    return [];
  }
  const { text: built } = text.builder.build();
  const holes = text.holes.map((hole) => hole.span);
  const shells = mode === LINE_MODE ? logicalLines(built) : [{ start: 0, end: built.length }];
  return shells.flatMap((shell) => heldIn(built, holes, text.stubs, shell));
}

/**
 * The flows of the stubs a text holds that reach data (`heldStubs`): kept with the text, so
 * its reader joins them where a stub stands (embedded-script.ts `StubFlow`).
 */
export function heldFlows(text: PastedText, mode: ScriptMode): StubFlow[] {
  return heldInShells(text, mode)
    .map(({ flow }) => flow)
    .filter((flow) => flow.runs.length > 0 || flow.copies.length > 0);
}

/**
 * The references of a text whose stubs do not stand for their shared pipelines (shared-lists.ts
 * `heldStubs`), checked in each shell that reads the text: each logical line in `line` mode,
 * as the reader reads a recipe (embedded-findings.ts), or the whole text.
 */
export function flatReferences(text: PastedText, mode: ScriptMode): ReadonlySet<number> {
  const held = new Set(heldInShells(text, mode).map(({ stub }) => stub));
  return new Set(text.stubs.filter((stub) => !held.has(stub)).map((stub) => stub.reference));
}

/** The text of a value with its own references pasted, those in `flat` in full. */
function nodeText(paster: ValuePaster, ranges: readonly Span[], flat: ReadonlySet<number>) {
  const text = new PastedText(paster, ranges[0]?.start ?? 0);
  ranges.forEach((range, index) => {
    if (index > 0) {
      text.builder.write(VALUE_JOIN, range.start);
    }
    text.seams.push(text.builder.length);
    appendRangeText(text, range, (span) => {
      const reference = text.references++;
      const written = paster.make.text.slice(span.start, span.end);
      const value = paster.words.valueAt(written, span.start);
      const place = { offset: span.start, reference, isFlat: flat.has(reference) };
      if (value === undefined || !appendValue(text, value, place)) {
        text.keepJoinedHole(span);
      }
    });
    text.seams.push(text.builder.length);
  });
  return text;
}

/**
 * The node of the value `ranges`, read once per joined file; undefined for a value that pastes
 * itself, which make refuses to expand. The values it pastes are read first, deepest first, so
 * reading a node of a chain of any depth goes one value deep, not one call per value.
 */
export function valueNode(paster: ValuePaster, ranges: readonly Span[]): ValueNode | undefined {
  readNestedFirst(paster, ranges);
  return readNode(paster, ranges);
}

/** Reads the nodes of the values that `ranges` pastes, through any depth, deepest first. */
function readNestedFirst(paster: ValuePaster, ranges: readonly Span[]): void {
  const stack = [{ ranges, next: 0 }];
  const seen = new Set([keyOf(ranges)]);
  for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
    const nested = paster.sizes.nestedOf(top.ranges)[top.next];
    top.next += 1;
    if (nested === undefined) {
      stack.pop();
      if (stack.length > 0) {
        readNode(paster, top.ranges);
      }
    } else if (!paster.nodes.has(keyOf(nested)) && !seen.has(keyOf(nested))) {
      seen.add(keyOf(nested));
      stack.push({ ranges: nested, next: 0 });
    }
  }
}

/** The node of a value whose nested values are read (above). */
function readNode(paster: ValuePaster, ranges: readonly Span[]): ValueNode | undefined {
  const key = keyOf(ranges);
  const known = paster.nodes.get(key);
  if (known !== undefined) {
    return known === OPEN ? undefined : known;
  }
  paster.nodes.set(key, OPEN);
  let text = nodeText(paster, ranges, new Set());
  const flat = flatReferences(text, WHOLE_MODE);
  if (flat.size > 0) {
    text = nodeText(paster, ranges, flat);
  }
  const { text: built, map } = text.builder.build();
  const node: ValueNode = {
    text: built,
    map,
    holes: text.holes,
    seams: text.seams,
    stubs: text.stubs.map(({ at, flow }) => ({ at, flow })),
    flows: heldFlows(text, WHOLE_MODE),
    shared: sharedPipelines(
      built,
      text.holes.map((hole) => hole.span),
    ),
    bodies: text.bodies,
    bodyScripts: new Map(),
  };
  paster.nodes.set(key, node);
  return node;
}

/** The script of a node's shared pipelines, read as `like` reads its text (mode, dialect). */
export function bodyScript(
  paster: ValuePaster,
  node: SharedNode,
  like: EmbeddedScript,
): EmbeddedScript {
  const key = `${like.mode}:${like.dialect}`;
  const known = node.bodyScripts.get(key);
  if (known !== undefined) {
    return known;
  }
  const { start, end } = node.shared.span;
  const text = new PastedText(paster, sourceOffset(node.map, start));
  text.copyBody(node, start, end);
  const { text: derived, map } = text.builder.build();
  const script: EmbeddedScript = {
    ...like,
    text: derived,
    map,
    holes: text.holes,
    seams: text.seams,
    flows: text.flows,
  };
  const { variants: _variants, shared: _shared, valueRanges: _ranges, ...body } = script;
  node.bodyScripts.set(key, body);
  return body;
}
