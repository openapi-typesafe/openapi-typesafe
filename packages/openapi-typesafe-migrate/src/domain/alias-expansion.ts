import {
  type AliasTarget,
  aliasTargets,
  type TreeNode,
  type TreeOther,
  textEntries,
} from "./config-documents.js";

/**
 * How much work the YAML aliases of a document add when each gives the values of its node again
 * (`usedDocumentValues`). Aliases of aliases multiply: a chain of anchors that each use the one
 * before (`x2: &a2 [*a1]`) is walked again at every alias, with paths as long as the chain, so
 * reading it in full is cubic work. YAML readers refuse such documents ("excessive aliasing",
 * the `yaml` package and Go's yaml.v3); so does this tool, past a budget linear in the document.
 */

/**
 * The nodes that reading the values below a node walks, aliases followed, and the sum of their
 * path lengths counted from the node: each walked node builds its path.
 */
interface Expansion {
  readonly nodes: number;
  readonly work: number;
}

/**
 * The work that aliases may add: this many times the work of the document read without them.
 * Real configs that reuse a block in every job stay far below it (about 10 times).
 */
const ALIAS_WORK_FACTOR = 64;
/** Work that aliases may always add, so that a small document with a few big blocks is read. */
const MIN_ALIAS_WORK = 250_000;

const ONE_NODE: Expansion = { nodes: 1, work: 0 };

/** How the walk counts: the target of an alias (none when aliases count as one value). */
interface Counting {
  readonly targetOf: AliasTarget;
  readonly counted: Map<TreeNode, Expansion>;
  /** The alias that gives the most work, the place a step points at. */
  largest?: { readonly alias: TreeOther; readonly work: number };
}

/** Adds the expansion of a child one path step below. */
const below = (total: Expansion, child: Expansion): Expansion => ({
  nodes: total.nodes + child.nodes,
  work: total.work + child.work + child.nodes,
});

/**
 * The children whose values `usedDocumentValues` reads (list items, values of text keys), or
 * undefined for a node without them: a scalar, an alias, an empty list or map.
 */
function valueChildren(node: TreeNode): readonly TreeNode[] | undefined {
  if (node.kind === "list") {
    return node.items.length === 0 ? undefined : node.items;
  }
  if (node.kind === "map") {
    return node.entries.length === 0 ? undefined : textEntries(node).map(({ value }) => value);
  }
  return undefined;
}

/** The expansion of an alias: that of its target at its path, or one node for none. */
function aliasExpansion(alias: TreeOther, counting: Counting): Expansion {
  const target = counting.targetOf(alias);
  const expansion = target === undefined ? ONE_NODE : expansionOf(target, counting);
  if (expansion.work > (counting.largest?.work ?? -1)) {
    counting.largest = { alias, work: expansion.work };
  }
  return expansion;
}

/**
 * The expansion of `node`, each node counted once. A target ends before its alias, so in
 * document order it is counted before the alias needs it: the walk stays as deep as the tree.
 */
function expansionOf(node: TreeNode, counting: Counting): Expansion {
  const known = counting.counted.get(node);
  if (known !== undefined) {
    return known;
  }
  const children = valueChildren(node);
  const expansion =
    node.kind === "other"
      ? aliasExpansion(node, counting)
      : children === undefined
        ? ONE_NODE
        : children.reduce((total, child) => below(total, expansionOf(child, counting)), ONE_NODE);
  counting.counted.set(node, expansion);
  return expansion;
}

const NO_TARGETS: AliasTarget = () => undefined;

/**
 * Where the aliases of `document` add more work than the budget allows, read in full: the
 * alias that gives the most work. Undefined for a document the budget lets be read.
 */
export function excessiveAliasOffset(document: TreeNode): number | undefined {
  const plain = expansionOf(document, { targetOf: NO_TARGETS, counted: new Map() });
  const counting: Counting = { targetOf: aliasTargets(document), counted: new Map() };
  const used = expansionOf(document, counting);
  const budget = Math.max(MIN_ALIAS_WORK, ALIAS_WORK_FACTOR * (plain.work + plain.nodes));
  const isOver = used.work + used.nodes - plain.work - plain.nodes > budget;
  return isOver ? counting.largest?.alias.start : undefined;
}
