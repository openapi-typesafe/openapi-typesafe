import type { TreeNode, TreeScalar } from "../domain/config-tree.js";
import { appendAll } from "../domain/list-append.js";

/**
 * The item of a YAML file around each line (step-coverage.ts): its readers name a command, a
 * container or a CI step by one line of it, and a step there is about the whole item.
 */

const NEWLINE = "\n";
/** What starts a YAML line before its content: the indent and list dashes. */
const LINE_PREFIX_CHARACTERS: ReadonlySet<string> = new Set([" ", "\t", "-"]);

/** The maps below the roots of documents, in document order (outer before inner), and the texts. */
interface ItemNodes {
  readonly maps: readonly TreeNode[];
  /** The literal block scalars (`run: |`), whose lines are commands of their own. */
  readonly literals: readonly TreeScalar[];
}

function itemNodes(documents: readonly TreeNode[]): ItemNodes {
  const found: TreeNode[] = [];
  const literals: TreeScalar[] = [];
  const pending: [TreeNode, boolean][] = documents.map((root) => [root, true]);
  pending.reverse();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [node, isRoot] = next;
    if (node.kind === "map" && !isRoot) {
      found.push(node);
    }
    if (node.kind === "scalar" && !node.isFolded) {
      literals.push(node);
    }
    const children = node.kind === "map" ? node.entries.map(({ value }) => value) : [];
    const inner = node.kind === "list" ? [...node.items] : children;
    appendAll(
      pending,
      inner.reverse().map((child): [TreeNode, boolean] => [child, false]),
    );
  }
  return { maps: found.sort((one, other) => one.start - other.start), literals };
}

/**
 * The lines of the innermost item around each line of a YAML text: the innermost map below a
 * root that holds the line's content (after its indent and dashes). One sweep over the lines
 * with a stack of the maps open at each offset; the maps nest, so the top is the innermost.
 * A line of a literal block has no item: a step there is about its own command, and the block may
 * run others.
 */
export function itemLines(
  text: string,
  documents: readonly TreeNode[],
  lineAt: (at: number) => number,
): Map<number, readonly [number, number]> {
  const { maps, literals } = itemNodes(documents);
  const items = new Map<number, readonly [number, number]>();
  const open: TreeNode[] = [];
  let next = 0;
  let start = 0;
  for (let line = 1; start <= text.length; line += 1) {
    let content = start;
    while (LINE_PREFIX_CHARACTERS.has(text[content] ?? "")) {
      content += 1;
    }
    for (; next < maps.length && (maps[next]?.start ?? 0) <= content; next += 1) {
      open.push(maps[next] as TreeNode);
    }
    while (open.length > 0 && (open.at(-1)?.end ?? 0) < content) {
      open.pop();
    }
    const item = open.at(-1);
    if (item !== undefined) {
      items.set(line, [lineAt(item.start), lineAt(item.end)]);
    }
    const end = text.indexOf(NEWLINE, start);
    start = end === -1 ? text.length + 1 : end + 1;
  }
  for (const { content } of literals) {
    for (let line = lineAt(content.start); line <= lineAt(content.end); line += 1) {
      items.delete(line);
    }
  }
  return items;
}
