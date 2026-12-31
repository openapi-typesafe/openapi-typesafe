/** The other lines a step stands for, in its message. */

/** `lines 12, 40`, or `line 12` for one. */
export const lineList = (lines: readonly number[]): string =>
  `line${lines.length > 1 ? "s" : ""} ${lines.join(", ")}`;
