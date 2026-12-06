import type { EmbeddedScript } from "../source/embedded-script.js";
import { sourceOffset } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import {
  isSharedNode,
  MAX_PASTE_DEPTH,
  OPEN,
  type SharedNode,
  type ValueNode,
  type ValuePaster,
} from "./paste-choices.js";
import { isEscapeAt, keyOf, referenceAt } from "./paste-sizes.js";
import { PastedText } from "./pasted-text.js";
import { sharedSpan, topLevelStubs } from "./shared-lists.js";

/**
 * Each make value of shell syntax is read once, as a node (ADR-048, step 5 review round 3): its
 * text with its own references pasted, each a node too, so a value that pastes another twice
 * holds two short copies of it, not two whole ones. A value whose middle command lists are
 * shared (shared-lists.ts) is pasted at a use as its first list, a stub and its last list; the
 * shared lists are a script of their own, read once (`bodyScript`). A stub that a use does not
 * read as a command of its own (in quotes, in a group) makes that use paste the whole value
 * (`flatValue`), within the bound of one use (paste-choices.ts). The work of a file is then
 * linear: each value is lexed and parsed once, and each use reads its own text, the two ends
 * of what it pastes, and at most `MAX_PASTED_TEXT` more.
 */

const ESCAPE_WIDTH = 2;
const VALUE_JOIN = " ";

/** The length of what a use pastes of a node: its text, with the stub for its shared lists. */
const pastedLength = (node: ValueNode): number =>
  node.shared === undefined
    ? node.text.length
    : node.text.length - (node.shared.end - node.shared.start) + 1;

/** Appends a node at reference `reference` of a text: the stub for its shared lists. */
function appendNode(text: PastedText, node: ValueNode, reference: number): void {
  if (isSharedNode(node)) {
    text.copyNode(node, 0, node.shared.start, reference);
    text.writeStub(sourceOffset(node.map, node.shared.start), reference);
    text.copyNode(node, node.shared.end, node.text.length, reference);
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
 * is `offset`: its node, or the whole value when `isFlat`, within what the text may still paste
 * and `MAX_PASTE_DEPTH`. False when it is not pasted: the reference is then named in
 * `unpasted`, and the caller keeps it as a hole.
 */
export function appendValue(
  text: PastedText,
  ranges: readonly Span[],
  place: { readonly offset: number; readonly reference: number; readonly isFlat: boolean },
): boolean {
  const size = text.paster.sizes.sizeOf(ranges);
  const node =
    place.isFlat || size.depth > MAX_PASTE_DEPTH ? undefined : valueNode(text.paster, ranges);
  if (node !== undefined && pastedLength(node) <= text.budget) {
    text.budget -= pastedLength(node);
    appendNode(text, node, place.reference);
    return true;
  }
  if (size.depth > MAX_PASTE_DEPTH || size.length > text.budget) {
    text.unpasted(place.offset);
    return false;
  }
  text.budget -= size.length;
  appendFlatRanges(text, ranges);
  return true;
}

/** The references of a text whose stubs it does not read as commands of their own. */
export function flatReferences(text: PastedText): ReadonlySet<number> {
  const { text: built } = text.builder.build();
  const spans = text.holes.map((hole) => hole.span);
  const top = topLevelStubs(
    built,
    spans,
    text.stubs.map((stub) => stub.at),
  );
  return new Set(text.stubs.filter((stub) => !top.has(stub.at)).map((stub) => stub.reference));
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
 * itself, which make refuses to expand.
 */
export function valueNode(paster: ValuePaster, ranges: readonly Span[]): ValueNode | undefined {
  const key = keyOf(ranges);
  const known = paster.nodes.get(key);
  if (known !== undefined) {
    return known === OPEN ? undefined : known;
  }
  paster.nodes.set(key, OPEN);
  let text = nodeText(paster, ranges, new Set());
  const flat = flatReferences(text);
  if (flat.size > 0) {
    text = nodeText(paster, ranges, flat);
  }
  const { text: built, map } = text.builder.build();
  const node: ValueNode = {
    text: built,
    map,
    holes: text.holes,
    seams: text.seams,
    stubs: text.stubs.map((stub) => stub.at),
    shared: sharedSpan(
      built,
      text.holes.map((hole) => hole.span),
    ),
    bodies: text.bodies,
    bodyScripts: new Map(),
  };
  paster.nodes.set(key, node);
  return node;
}

/** The script of a node's shared lists, read as `like` reads its text (mode, dialect). */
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
  const { start, end } = node.shared;
  const text = new PastedText(paster, sourceOffset(node.map, start));
  text.copyNode(node, start, end, 0);
  const { text: derived, map } = text.builder.build();
  const script: EmbeddedScript = {
    ...like,
    text: derived,
    map,
    holes: text.holes,
    seams: text.seams,
  };
  const { variants: _variants, shared: _shared, ...body } = script;
  node.bodyScripts.set(key, body);
  return body;
}
