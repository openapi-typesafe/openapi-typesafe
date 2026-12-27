/**
 * Whole `$(call NAME,ARG,…)` and `$(value NAME)` texts with plain arguments (ADR-048, eighteenth
 * review): make expands NAME's value with `$(1)`, `$(2)`… as the arguments, and `value` gives
 * NAME's text as written, which the use then expands, so both read as NAME's value.
 */

const CALL_HEADS = ["$(call ", "${call "] as const;
const VALUE_HEADS = ["$(value ", "${value "] as const;
const CALL_CLOSES: Readonly<Record<string, string>> = { "(": ")", "{": "}" };
const ARGUMENT_SEPARATOR = ",";
const PARAMETER_OPEN = "$(";
const PARAMETER_CLOSE = ")";
/** A reference or a parenthesis in a call's arguments, which this reading does not split. */
const NOT_PLAIN_ARGUMENTS_RE = /[$(){}]/;

/** The name a whole call or value text reads, and the arguments it gives. */
export interface CalledTemplate {
  readonly name: string;
  readonly arguments: readonly string[];
}

/**
 * The template a text calls, or undefined for any other text, for arguments with references or
 * parentheses, which this does not split, and for a `value` with more than a name.
 */
export function calledTemplate(written: string): CalledTemplate | undefined {
  const isValue = VALUE_HEADS.some((one) => written.startsWith(one));
  const head = [...CALL_HEADS, ...VALUE_HEADS].find((one) => written.startsWith(one));
  const close = head === undefined ? undefined : CALL_CLOSES[head[1] as string];
  if (head === undefined || close === undefined || !written.endsWith(close)) {
    return undefined;
  }
  const body = written.slice(head.length, -close.length);
  if (NOT_PLAIN_ARGUMENTS_RE.test(body) || (isValue && body.includes(ARGUMENT_SEPARATOR))) {
    return undefined;
  }
  const [name = "", ...rest] = body.split(ARGUMENT_SEPARATOR);
  return { name: name.trim(), arguments: rest };
}

/**
 * A call's template with each `$(n)` up to one past its arguments replaced by the nth argument
 * (none: empty). A higher one stays a reference, which the reader does not know: a step.
 */
export function withCallArguments(template: string, values: readonly string[]): string {
  let text = template;
  for (let index = values.length + 1; index >= 1; index -= 1) {
    text = text.replaceAll(`${PARAMETER_OPEN}${index}${PARAMETER_CLOSE}`, values[index - 1] ?? "");
  }
  return text;
}
