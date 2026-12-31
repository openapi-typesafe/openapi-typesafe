/**
 * The step at the config of a tool that names old packages (a lint rule, an ignore entry): one
 * for a file, at the first line, with the other lines (application/tool-config-names.ts).
 */
export type ConfigNameStep = {
  readonly kind: "config-names-package";
  readonly location: string;
  /** The old packages that the config names, each once, in the order of the text. */
  readonly names: readonly string[];
  readonly alsoLines?: readonly number[];
};
