import type { TemplateShape } from "../document/template-key-match.js";

/**
 * The templates a key type may be assignable to, found by the path segments of both. The checker
 * matches each text of a template within one text of the key (`isAssignableToTemplate`), so a
 * slash of a template is a slash of the key, and:
 * - a template segment with no placeholder is exactly one key segment of the same text;
 * - a template segment with a placeholder is one or more key segments (a `${string}` may hold a
 *   slash), the first of which starts with the template segment's text before its placeholder.
 * The trie returns every template these rules admit, a superset that the exact check then filters,
 * and a key walks only the branches its segments match.
 */

const SEPARATOR = "/";

/** One segment of a key or a template: the text between two of its slashes. */
interface Segment {
  /** The text of a segment with no placeholder; undefined where it has one. */
  readonly literal: string | undefined;
  /** The text before the segment's first placeholder; all of it where it has none. */
  readonly leading: string;
}

/** A segment being read: its text so far, and whether a placeholder has been met. */
interface OpenSegment {
  leading: string;
  hasPlaceholder: boolean;
}

function closeSegment(open: OpenSegment): Segment {
  return { literal: open.hasPlaceholder ? undefined : open.leading, leading: open.leading };
}

/** The segments of a shape: its texts and placeholders, split at each slash of a text. */
export function segmentsOf(shape: TemplateShape): readonly Segment[] {
  const segments: Segment[] = [];
  let open: OpenSegment = { leading: "", hasPlaceholder: false };
  shape.texts.forEach((text, index) => {
    text.split(SEPARATOR).forEach((piece, at) => {
      if (at > 0) {
        segments.push(closeSegment(open));
        open = { leading: "", hasPlaceholder: false };
      }
      if (!open.hasPlaceholder) {
        open.leading += piece;
      }
    });
    open.hasPlaceholder ||= index < shape.types.length;
  });
  segments.push(closeSegment(open));
  return segments;
}

/** A node of the trie: the edges out of it and the values of the templates that end at it. */
class TrieNode {
  /** The edges of segments with no placeholder, by text. */
  readonly literals = new Map<string, TrieNode>();
  /** The edges of segments with a placeholder, by their leading text, one character a step. */
  readonly open = new LeadingNode();
  readonly ends: number[] = [];
  readonly id: number;

  constructor(id: number) {
    this.id = id;
  }
}

/** A step of the leading texts of the open edges out of one trie node. */
class LeadingNode {
  readonly next = new Map<number, LeadingNode>();
  /** The node an open edge of exactly this leading text leads to. */
  child: TrieNode | undefined;
}

/** The nodes of the open edges whose leading text starts the text, read one character a step. */
function openChildren(root: LeadingNode, text: string): readonly TrieNode[] {
  const children: TrieNode[] = [];
  let step: LeadingNode | undefined = root;
  for (let at = 0; step !== undefined; at += 1) {
    if (step.child !== undefined) {
      children.push(step.child);
    }
    step = at < text.length ? step.next.get(text.charCodeAt(at)) : undefined;
  }
  return children;
}

/** The trie of the templates of index signatures, each with a value. */
export class TemplateTrie {
  private nodeCount = 0;
  private readonly root = this.createNode();

  /** Adds a template, which the keys it may admit then find with its value. */
  add(template: TemplateShape, value: number): void {
    let node = this.root;
    for (const segment of segmentsOf(template)) {
      node =
        segment.literal === undefined
          ? this.openEdge(node, segment.leading)
          : this.literalEdge(node, segment.literal);
    }
    node.ends.push(value);
  }

  /** The values of the templates the key may be assignable to. */
  matches(key: TemplateShape): ReadonlySet<number> {
    return new TrieWalk(segmentsOf(key)).run(this.root);
  }

  private createNode(): TrieNode {
    this.nodeCount += 1;
    return new TrieNode(this.nodeCount);
  }

  private literalEdge(node: TrieNode, text: string): TrieNode {
    const found = node.literals.get(text) ?? this.createNode();
    node.literals.set(text, found);
    return found;
  }

  private openEdge(node: TrieNode, leading: string): TrieNode {
    let step = node.open;
    for (let at = 0; at < leading.length; at += 1) {
      const code = leading.charCodeAt(at);
      const next = step.next.get(code) ?? new LeadingNode();
      step.next.set(code, next);
      step = next;
    }
    step.child ??= this.createNode();
    return step.child;
  }
}

/**
 * One key's walk of the trie. A state is a node and the key segments read so far; an open state
 * may also read one more segment into the placeholder that led to it, so an open edge that holds
 * any number of segments costs one state per segment, and each state is visited once.
 */
class TrieWalk {
  private readonly segments: readonly Segment[];
  private readonly seen = new Set<number>();
  private readonly pending: (readonly [TrieNode, number, boolean])[] = [];
  private readonly found = new Set<number>();

  constructor(segments: readonly Segment[]) {
    this.segments = segments;
  }

  run(root: TrieNode): ReadonlySet<number> {
    this.visit(root, 0, false);
    for (let next = this.pending.pop(); next !== undefined; next = this.pending.pop()) {
      this.step(...next);
    }
    return this.found;
  }

  private step(node: TrieNode, position: number, isOpen: boolean): void {
    const segment = this.segments[position];
    if (segment === undefined) {
      for (const value of node.ends) {
        this.found.add(value);
      }
      return;
    }
    if (isOpen) {
      this.visit(node, position + 1, true);
    }
    const literal = segment.literal === undefined ? undefined : node.literals.get(segment.literal);
    if (literal !== undefined) {
      this.visit(literal, position + 1, false);
    }
    for (const child of openChildren(node.open, segment.leading)) {
      this.visit(child, position + 1, true);
    }
  }

  private visit(node: TrieNode, position: number, isOpen: boolean): void {
    const id = (node.id * (this.segments.length + 1) + position) * 2 + Number(isOpen);
    if (!this.seen.has(id)) {
      this.seen.add(id);
      this.pending.push([node, position, isOpen]);
    }
  }
}
