import type { TemplateShape } from "../document/template-key-match.js";
import { KeyIndex, LeadingIds, LiteralIds } from "./template-key-index.js";
import { segmentsOf } from "./template-segments.js";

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

/** A node of the trie: the edges out of it and the values of the templates that end at it. */
class TrieNode {
  /** The edges of segments with no placeholder, by the id of their text (`LiteralIds`). */
  readonly literals = new Map<number, TrieNode>();
  /** The edges of segments with a placeholder, by the id of their leading text (`LeadingIds`). */
  readonly open = new Map<number, TrieNode>();
  readonly ends: number[] = [];
  readonly parent: TrieNode | undefined;
  /** The id of the literal edge into this node; undefined for the root and an open edge. */
  readonly literal: number | undefined;

  constructor(parent?: TrieNode, literal?: number) {
    this.parent = parent;
    this.literal = literal;
  }

  get childCount(): number {
    return this.literals.size + this.open.size;
  }
}

/** The trie of the templates of index signatures, each with a value. */
export class TemplateTrie {
  private readonly root = new TrieNode();
  private readonly literalIds = new LiteralIds();
  private readonly leadingIds = new LeadingIds();

  /** Adds a template, which the keys it may admit then find with its value. */
  add(template: TemplateShape, value: number): void {
    let node = this.root;
    for (const segment of segmentsOf(template)) {
      node =
        segment.literal === undefined
          ? this.openChild(node, segment.leading)
          : this.literalChild(node, segment.literal);
    }
    node.ends.push(value);
  }

  /** The values of the templates the key may be assignable to. */
  matches(key: TemplateShape): ReadonlySet<number> {
    const index = new KeyIndex(segmentsOf(key), this.literalIds, this.leadingIds);
    return new TrieWalk(index).run(this.root);
  }

  private literalChild(node: TrieNode, text: string): TrieNode {
    const id = this.literalIds.idOf(text);
    const found = node.literals.get(id) ?? new TrieNode(node, id);
    node.literals.set(id, found);
    return found;
  }

  private openChild(node: TrieNode, leading: string): TrieNode {
    const id = this.leadingIds.idOf(leading);
    const found = node.open.get(id) ?? new TrieNode(node);
    node.open.set(id, found);
    return found;
  }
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
 *   only and visits each node once. Each child is reached at the first later key position that
 *   matches its edge. This admits a later segment anywhere after a placeholder, a superset; the
 *   literal segments after a template's last open edge are then checked against the key's last
 *   segments, as the template must end with them.
 * Bound: the key's C characters are read once, to index its L segments (`KeyIndex`); the walk
 * compares ids only. A node below an open edge either searches the index for each of its k
 * children (k binary searches, O(k log L)) or reads the ids from its position to the key's end,
 * whichever meets fewer ids, so it costs O(k log L); no node is reached twice. The check of a
 * template's last segments reads at most L ids. So a key that reaches nodes with K edges out of
 * them and T templates costs O(C + K log L + L·T) steps, of which O(C) read characters, and keeps
 * no set of states.
 */
class TrieWalk {
  private readonly index: KeyIndex;
  private readonly pending: Reached[] = [];
  private readonly found = new Set<number>();

  constructor(index: KeyIndex) {
    this.index = index;
  }

  run(root: TrieNode): ReadonlySet<number> {
    this.walkLiteralPath(root);
    for (let next = this.pending.pop(); next !== undefined; next = this.pending.pop()) {
      this.visit(next);
    }
    return this.found;
  }

  /** The nodes above every open edge, one a key position, and the open edges out of them. */
  private walkLiteralPath(root: TrieNode): void {
    const { index } = this;
    let node: TrieNode | undefined = root;
    for (let position = 0; node !== undefined; position += 1) {
      if (position === index.length) {
        this.addEnds(node);
        return;
      }
      for (const id of index.leadingsAt[position] as readonly number[]) {
        const child = node.open.get(id);
        if (child !== undefined) {
          this.pending.push({ node: child, position: position + 1 });
        }
      }
      const literal = index.literalAt[position];
      node = literal === undefined ? undefined : node.literals.get(literal);
    }
  }

  private visit({ node, position }: Reached): void {
    if (node.ends.length > 0 && this.endsWithTail(node)) {
      this.addEnds(node);
    }
    const { index } = this;
    if (node.childCount * index.searchSteps <= index.readCostFrom(position)) {
      this.searchChildren(node, position);
    } else {
      this.readPositions(node, position);
    }
  }

  /** Each child of the node at the first key position from `position` that matches its edge. */
  private searchChildren(node: TrieNode, position: number): void {
    for (const [id, child] of node.literals) {
      this.reachFrom(child, this.index.firstLiteral(id, position));
    }
    for (const [id, child] of node.open) {
      this.reachFrom(child, this.index.firstLeading(id, position));
    }
  }

  private reachFrom(child: TrieNode, matched: number | undefined): void {
    if (matched !== undefined) {
      this.pending.push({ node: child, position: matched + 1 });
    }
  }

  /**
   * Reads the ids of the key from `position` to its end, each child at the first that matches it.
   * The walk reads only where that meets fewer ids than a search per child, so stopping once each
   * child is found would save nothing the bound counts: it reads to the end.
   */
  private readPositions(node: TrieNode, position: number): void {
    const { index } = this;
    const children = new Set<TrieNode>();
    for (let at = position; at < index.length; at += 1) {
      const literal = index.literalAt[at];
      this.reachOnce(literal === undefined ? undefined : node.literals.get(literal), at, children);
      for (const id of index.leadingsAt[at] as readonly number[]) {
        this.reachOnce(node.open.get(id), at, children);
      }
    }
  }

  /** A child of a read node, at the first position that matches it in that node's reading. */
  private reachOnce(child: TrieNode | undefined, at: number, children: Set<TrieNode>): void {
    if (child !== undefined && !children.has(child)) {
      children.add(child);
      this.pending.push({ node: child, position: at + 1 });
    }
  }

  /**
   * Whether the key ends with the literal segments of the node's path after its last open edge.
   * The walk found each of them at its own key position after that edge's placeholder, so there
   * are no more of them than key segments after it, and they never reach into it.
   */
  private endsWithTail(node: TrieNode): boolean {
    let position = this.index.length;
    for (let step = node; step.literal !== undefined; step = step.parent as TrieNode) {
      position -= 1;
      if (this.index.literalAt[position] !== step.literal) {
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
