import { envFileNames } from "./compose-env-files.js";
import type { FileVariables, VariableReference } from "./file-variables.js";
import { PARSED_COMMAND_READER } from "./shell-policy/parsed-commands.js";
import { type LeftName, PriorNames, type PriorShell } from "./shell-policy/prior-names.js";
import type { SourcedRead } from "./shell-policy/sourced-scripts.js";

/**
 * Compose fills a `$FLAGS` or `${FLAGS}` of a Compose file itself, when it reads the file, from
 * the environment of the run and the project's `.env`; the container's `env_file` and
 * `environment` do not reach it, only a `$$FLAGS` that the container's shell reads
 * (compose-env-files.ts). The tool reads the `.env` beside the Compose file: a name it sets
 * there has that value; any other, or one whose value the tool does not read, is open, as the
 * run may set it.
 */

/** The file Compose reads the values of a Compose file's own references from. */
export const COMPOSE_DOTENV = ".env";

const DOLLAR = "$";
const BRACE_OPEN = "{";
const BRACE_CLOSE = "}";
const NAME_START_RE = /[A-Za-z_]/;
const NAME_CHARACTER_RE = /[A-Za-z0-9_]/;
const NAME_RE = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/;
const WHOLE_REFERENCE_RE = /^\$(?:[A-Za-z_][A-Za-z0-9_]*|\{[A-Za-z_][A-Za-z0-9_]*\})$/;

/** A reference that Compose fills: the name, and whether it is plain (no `:-` default). */
interface FilledReference {
  readonly name: string;
  readonly isPlain: boolean;
}

/** The end of the name that starts at `at`. */
function nameEnd(text: string, at: number): number {
  let end = at;
  while (NAME_CHARACTER_RE.test(text.charAt(end))) {
    end++;
  }
  return end;
}

/** The reference whose `$` is at `at`, and the offset after it; a `$$` is the shell's. */
function referenceAt(text: string, at: number): { found?: FilledReference; next: number } {
  const after = text.charAt(at + 1);
  if (after === DOLLAR) {
    return { next: at + 2 };
  }
  if (NAME_START_RE.test(after)) {
    const end = nameEnd(text, at + 1);
    return { found: { name: text.slice(at + 1, end), isPlain: true }, next: end };
  }
  const close = after === BRACE_OPEN ? text.indexOf(BRACE_CLOSE, at + 2) : -1;
  if (close < 0) {
    return { next: at + 1 };
  }
  const end = nameEnd(text, at + 2);
  const found = { name: text.slice(at + 2, end), isPlain: end === close };
  return { found, next: close + 1 };
}

/** The references of a decoded Compose value that Compose fills. */
function filledReferences(text: string): FilledReference[] {
  const found: FilledReference[] = [];
  for (let at = text.indexOf(DOLLAR); at >= 0; ) {
    const reference = referenceAt(text, at);
    if (reference.found !== undefined && reference.found.name !== "") {
      found.push(reference.found);
    }
    at = text.indexOf(DOLLAR, reference.next);
  }
  return found;
}

/** Whether a decoded Compose value is one reference that Compose fills, as a whole. */
export const isWholeReference = (text: string): boolean => WHOLE_REFERENCE_RE.test(text);

/** The values Compose fills references with: those the project's `.env` sets. */
export class ComposeInterpolation {
  private readonly names: ReadonlyMap<string, LeftName> | undefined;

  constructor(envFiles: ReadonlyMap<string, SourcedRead> | undefined) {
    const read = envFiles?.get(COMPOSE_DOTENV);
    this.names = read?.kind === "read" ? envFileNames(read.text) : undefined;
  }

  /** The variables a Compose file's own references read (script-findings.ts `filled`). */
  variables(): FileVariables {
    return {
      programAt: () => undefined,
      referenceAt: (word): VariableReference => {
        const name = NAME_RE.exec(word.raw)?.[1];
        const values = name === undefined ? undefined : this.names?.get(name)?.values;
        const reference = { written: word.raw, reader: PARSED_COMMAND_READER };
        return values === undefined
          ? { ...reference, value: "", open: "parameter" }
          : { ...reference, value: values.join(" ") };
      },
    };
  }

  /**
   * The start of a container's shell whose exec-form items hold references that Compose fills
   * (`sh -c "… $FLAGS"`): the shell sees their values, read here as names set over `start`.
   */
  startOf(start: PriorShell | undefined, texts: readonly string[]): PriorShell | undefined {
    const layer = new Map<string, LeftName>();
    for (const { name, isPlain } of texts.flatMap(filledReferences)) {
      const values = isPlain ? this.names?.get(name)?.values : undefined;
      layer.set(name, { name, values, isWhole: true });
    }
    if (layer.size === 0 || (start !== undefined && start.names === undefined)) {
      return start;
    }
    const names = PriorNames.after(layer, start?.names);
    return { isFolderChanged: false, ...start, names };
  }
}
