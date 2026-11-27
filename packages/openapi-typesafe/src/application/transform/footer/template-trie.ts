import type { TemplateShape } from "../document/template-key-match.js";

/**
 * The templates a key type may be assignable to, found by the path segments of both. The checker
 * matches each text of a template within one text of the key (`isAssignableToTemplate`), so a
 * slash of a template is a slash of the key, and:
 * - a template segment with no placeholder is exactly one key segment of the same text;
 * - a template segment with a placeholder is one or more key segments (a `${string}` may hold a
 *   slash), the first of which starts with the template segment's text before its placeholder.
 * The trie returns every template these rules admit, and some more (`TrieWalk`): a superset that
 * the exact check then filters. A key walks only the branches its segments match.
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
/** A node of the trie: the edges out of it and the values of the templates that end at it. */
class TrieNode {
  /** The edges of segments with no placeholder, by text. */
  readonly literals = new Map<string, TrieNode>();
  /** The edges of segments with a placeholder, by their leading text, one character a step. */
  readonly open = new LeadingNode();
  /** The number of open edges out of this node. */
  openCount = 0;
  readonly ends: number[] = [];
  readonly parent: TrieNode | undefined;
  /** The text of the literal edge into this node; undefined for the root and an open edge. */
  readonly literal: string | undefined;

  constructor(parent?: TrieNode, literal?: string) {
    this.parent = parent;
    this.literal = literal;
  }

  get childCount(): number {
    return this.literals.size + this.openCount;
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
  private readonly root = new TrieNode();

  /** Adds a template, which the keys it may admit then find with its value. */
  add(template: TemplateShape, value: number): void {
    let node = this.root;
    for (const segment of segmentsOf(template)) {
      node =
        segment.literal === undefined
          ? openEdge(node, segment.leading)
          : literalEdge(node, segment.literal);
    }
    node.ends.push(value);
  }

  /** The values of the templates the key may be assignable to. */
  matches(key: TemplateShape): ReadonlySet<number> {
    return new TrieWalk(segmentsOf(key)).run(this.root);
  }
}

function literalEdge(node: TrieNode, text: string): TrieNode {
  const found = node.literals.get(text) ?? new TrieNode(node, text);
  node.literals.set(text, found);
  return found;
}

function openEdge(node: TrieNode, leading: string): TrieNode {
  let step = node.open;
  for (let at = 0; at < leading.length; at += 1) {
    const code = leading.charCodeAt(at);
    const next = step.next.get(code) ?? new LeadingNode();
    step.next.set(code, next);
    step = next;
  }
  if (step.child === undefined) {
    step.child = new TrieNode(node);
    node.openCount += 1;
  }
  return step.child;
}

/** A node a key reaches below an open edge, and the first key position it is reached at. */
interface Reached {
  readonly node: TrieNode;
  readonly position: number;
}

/**
 * One key's walk of the trie, in two parts.
 * - Above every open edge each segment is one key segment, so the walk follows one node a key
 *   position: the key's literal path.
 * - Below an open edge, whose placeholder holds one or more key segments, the walk takes a node
 *   reached at a position as reached at every later one too, so it keeps the first position
 *   only and visits each node once. This admits a later segment anywhere after a placeholder, a
 *   superset; the literal segments after a template's last open edge are then checked against the
 *   key's last segments, as the template must end with them.
 * Bound: a node below an open edge reads the key positions from its own until each of its
 * children is found or the key ends. Charge each node's reads to its child found last: these
 * chains telescope to at most the key's L segments each, and each chain, like each node with a
 * child never found, ends at a template of its own. The check of a template's last segments
 * reads at most L more. So a key reads at most R + 4·L·T segments, where R is the nodes it
 * reaches and T the templates through them, and keeps no set of states.
 */
class TrieWalk {
  private readonly segments: readonly Segment[];
  private readonly pending: Reached[] = [];
  private readonly found = new Set<number>();

  constructor(segments: readonly Segment[]) {
    this.segments = segments;
  }

  run(root: TrieNode): ReadonlySet<number> {
    this.walkLiteralPath(root);
    for (let next = this.pending.pop(); next !== undefined; next = this.pending.pop()) {
      this.scan(next);
    }
    return this.found;
  }

  /** The nodes above every open edge, one a key position, and the open edges out of them. */
  private walkLiteralPath(root: TrieNode): void {
    let node: TrieNode | undefined = root;
    for (let position = 0; node !== undefined; position += 1) {
      const segment = this.segments[position];
      if (segment === undefined) {
        this.addEnds(node);
        return;
      }
      for (const child of openChildren(node.open, segment.leading)) {
        this.pending.push({ node: child, position: position + 1 });
      }
      node = segment.literal === undefined ? undefined : node.literals.get(segment.literal);
    }
  }

  /** Reads the key from a node below an open edge until each of its children is found. */
  private scan({ node, position }: Reached): void {
    if (node.ends.length > 0 && this.endsWithTail(node)) {
      this.addEnds(node);
    }
    const children = new Set<TrieNode>();
    for (let at = position; at < this.segments.length; at += 1) {
      if (children.size === node.childCount) {
        return;
      }
      const segment = this.segments[at] as Segment;
      const literal =
        segment.literal === undefined ? undefined : node.literals.get(segment.literal);
      if (literal !== undefined) {
        this.reach(literal, at + 1, children);
      }
      for (const child of openChildren(node.open, segment.leading)) {
        this.reach(child, at + 1, children);
      }
    }
  }

  /** A child of a scanned node, at the first position it is found at in that node's scan. */
  private reach(child: TrieNode, position: number, children: Set<TrieNode>): void {
    if (!children.has(child)) {
      children.add(child);
      this.pending.push({ node: child, position });
    }
  }

  /**
   * Whether the key ends with the literal segments of the node's path after its last open edge.
   * The walk found each of them at its own key position after that edge's placeholder, so there
   * are no more of them than key segments after it, and they never reach into it.
   */
  private endsWithTail(node: TrieNode): boolean {
    let position = this.segments.length;
    for (let step = node; step.literal !== undefined; step = step.parent as TrieNode) {
      position -= 1;
      if ((this.segments[position] as Segment).literal !== step.literal) {
        return false;
      }
    }
    return true;
  }

  private addEnds(node: TrieNode): void {
    for (const value of node.ends) {
      this.found.add(value);
    }
  }
}
