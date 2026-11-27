/**
 * Makefiles and justfiles are read as shell text in which each make expansion (`$(BIN)`) or
 * just interpolation (`{{BIN}}`) is one masked word of the same length: `$` and then a character
 * that no shell or make text holds, so the mask is never read as a shell variable's name
 * (`$(X)openapi-typescript` is the expansion and then the name, not a variable `Xopenapi`) and
 * never mistaken for text the user wrote. Every offset stays where it is in the file.
 */

/** A private-use character: not a blank, operator, quote or name character of any shell. */
export const EXPANSION_MASK = "\uE000";
const DOLLAR = "$";

/** The masked word of an expansion `length` characters long. */
export const maskedExpansion = (length: number): string =>
  `${DOLLAR}${EXPANSION_MASK.repeat(length - 1)}`;
