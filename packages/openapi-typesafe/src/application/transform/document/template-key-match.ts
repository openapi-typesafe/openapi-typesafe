/**
 * Whether a key type is assignable to a template literal key type, decided the way TypeScript's
 * checker decides it (`inferFromLiteralPartsToTemplateLiteral` and
 * `isValidTypeForTemplateLiteralPlaceholder` in TypeScript 5 and 6). An index signature checks
 * exactly the keys that are assignable to its key type, so the overlap check must match the
 * checker, not the strings a template stands for: the checker matches each text of the target at
 * its first occurrence, so it misses some keys a regular expression would match, and a key it
 * misses is never checked against the signature.
 */

/** A placeholder type of a template, after `${boolean}` became the texts `true` and `false`. */
export type TemplatePlaceholder = "string" | "number";

/**
 * A key type as TypeScript stores a template literal: texts around placeholders, one more text
 * than placeholders. A string literal is one text and no placeholder.
 */
export interface TemplateShape {
  readonly texts: readonly string[];
  readonly types: readonly TemplatePlaceholder[];
}

/** The text at an index of the shape; every caller passes one of `0 .. types.length`. */
function textAt(shape: TemplateShape, index: number): string {
  return shape.texts[index] as string;
}

/** TypeScript's `isValidNumberString(text, false)`: a text that converts to a finite number. */
export function isNumberText(text: string): boolean {
  return text !== "" && Number.isFinite(Number(text));
}

/**
 * The scan of `inferFromLiteralPartsToTemplateLiteral`, over one source and one target. The
 * checker infers a type for each target placeholder, a text or a slice of the source, and then
 * checks it against the placeholder: any inference fits `string`; a text that is a number, or
 * exactly one `${number}` of the source with no text around it, fits `number`. The scan checks
 * each inference as it makes it and keeps none, so a `string` placeholder costs no text at all:
 * the overlap check runs it for every pair of path keys with one first and last text.
 */
class LiteralPartsScan {
  /** The cursor: a text of the source and a position in it. */
  private segment = 0;
  private position: number;
  private placeholderIndex = 0;
  private readonly source: TemplateShape;
  private readonly placeholders: readonly TemplatePlaceholder[];
  private readonly lastSourceIndex: number;
  private readonly remainingEndText: string;

  constructor(source: TemplateShape, target: TemplateShape) {
    this.source = source;
    this.placeholders = target.types;
    this.lastSourceIndex = source.texts.length - 1;
    const endText = textAt(source, this.lastSourceIndex);
    const endTextLength = textAt(target, target.texts.length - 1).length;
    this.remainingEndText = endText.slice(0, endText.length - endTextLength);
    this.position = textAt(target, 0).length;
  }

  /** Whether each text between the target's first and last is found, and every inference fits. */
  run(target: TemplateShape): boolean {
    for (let at = 1; at < target.texts.length - 1; at += 1) {
      if (!this.matchDelimiter(textAt(target, at))) {
        return false;
      }
    }
    return this.fitsNext(this.lastSourceIndex, this.sourceText(this.lastSourceIndex).length);
  }

  private matchDelimiter(delimiter: string): boolean {
    const { segment, position } = this;
    if (delimiter.length > 0) {
      return this.matchText(delimiter);
    }
    if (position < this.sourceText(segment).length) {
      return this.fitsNext(segment, position + 1);
    }
    return segment < this.lastSourceIndex && this.fitsNext(segment + 1, 0);
  }

  /** The inference up to the first occurrence of the text at or after the cursor; then past it. */
  private matchText(delimiter: string): boolean {
    for (let segment = this.segment; segment < this.source.texts.length; segment += 1) {
      const from = segment === this.segment ? this.position : 0;
      const index = this.sourceText(segment).indexOf(delimiter, from);
      if (index >= 0) {
        const fits = this.fitsNext(segment, index);
        this.position += delimiter.length;
        return fits;
      }
    }
    return false;
  }

  private sourceText(index: number): string {
    return index < this.lastSourceIndex ? textAt(this.source, index) : this.remainingEndText;
  }

  /** Whether the inference from the cursor to this point fits the next placeholder; moves on. */
  private fitsNext(segment: number, position: number): boolean {
    const placeholder = this.placeholders[this.placeholderIndex];
    this.placeholderIndex += 1;
    const fits =
      placeholder === "string" ||
      (placeholder === "number" && this.isNumberInference(segment, position));
    this.segment = segment;
    this.position = position;
    return fits;
  }

  private isNumberInference(segment: number, position: number): boolean {
    if (segment === this.segment) {
      return isNumberText(this.sourceText(segment).slice(this.position, position));
    }
    return (
      segment === this.segment + 1 &&
      this.position >= textAt(this.source, this.segment).length &&
      position === 0 &&
      this.source.types[this.segment] === "number"
    );
  }
}

/** Whether the target's first and last texts fit the source, and then the scan does. */
function isInferredFromTexts(source: TemplateShape, target: TemplateShape): boolean {
  const sourceStart = textAt(source, 0);
  const sourceEnd = textAt(source, source.texts.length - 1);
  const targetStart = textAt(target, 0);
  const targetEnd = textAt(target, target.texts.length - 1);
  const isTooShort =
    source.texts.length === 1 && sourceStart.length < targetStart.length + targetEnd.length;
  if (isTooShort || !sourceStart.startsWith(targetStart) || !sourceEnd.endsWith(targetEnd)) {
    return false;
  }
  return new LiteralPartsScan(source, target).run(target);
}

function haveSameTexts(source: TemplateShape, target: TemplateShape): boolean {
  return (
    source.texts.length === target.texts.length &&
    source.texts.every((text, index) => text === target.texts[index])
  );
}

/**
 * Whether the source key type is assignable to the target template. Templates with the same texts
 * compare placeholder by placeholder (`inferTypesFromTemplateLiteralType`).
 */
export function isAssignableToTemplate(source: TemplateShape, target: TemplateShape): boolean {
  if (source.types.length > 0 && haveSameTexts(source, target)) {
    return source.types.every((type, index) => {
      const placeholder = target.types[index];
      return placeholder === "string" || type === placeholder;
    });
  }
  return isInferredFromTexts(source, target);
}
