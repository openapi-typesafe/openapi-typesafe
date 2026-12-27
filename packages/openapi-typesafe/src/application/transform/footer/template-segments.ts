import type { TemplateShape } from "../document/template-key-match.js";

/**
 * The path segments of a template or key type, which the signature trie matches
 * (`template-trie.ts`): the text between two slashes of its texts, where a placeholder ends the
 * text a segment is matched by.
 */

const SEPARATOR = "/";

/** One segment of a key or a template: the text between two of its slashes. */
export interface Segment {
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
