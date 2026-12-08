import type { DocumentAliasUse, DocumentPath, DocumentString } from "./config-documents.js";
import {
  type DefinitionGroup,
  definitionGroups,
  type PlacedDefinition,
  reachingGroups,
} from "./definition-groups.js";
import type { FileVariables } from "./file-variables.js";
import type { VariableFilter, VariableInheritance } from "./gitlab-variable-inheritance.js";
import { withInputDefaults } from "./input-defaults.js";
import { PARSED_COMMAND_READER } from "./shell-policy/parsed-commands.js";
import { shellVariables } from "./shell-variables.js";
import type { EnvironmentEntry } from "./yaml-environment-entries.js";
import { readReferences, type VariableReferences } from "./yaml-environments.js";

/**
 * The variables of a YAML file as its commands use them (yaml-environment-entries.ts): `$GEN`
 * runs the generator when a map sets `GEN` to it. The maps that reach a command are read as one,
 * by name: those of the file and of a job a map names, and those of the list items (steps,
 * jobs, stages) that the command is in.
 */

/** What the variables of a file are read from. */
export interface VariableSources {
  readonly entries: ReadonlyMap<DocumentString, EnvironmentEntry>;
  /** The aliases whose nodes an earlier place gives, which reach their own part of the file. */
  readonly links: readonly DocumentAliasUse[];
  /** The values of the file's parameters by name (input-defaults.ts). */
  readonly inputs: ReadonlyMap<string, string>;
  readonly references: VariableReferences;
  /** The variables at a path with the matrix of its job (matrix-holes.ts). */
  /** The variables with the matrix of the job of a value, found by the first keys of its path. */
  readonly withMatrix: (variables: FileVariables, head: DocumentPath) => FileVariables;
  /** Which top-level variables the job of a value inherits (gitlab-variable-inheritance.ts). */
  readonly inheritance?: VariableInheritance;
}

/** Where the top-level variables of a file are: a map that no job holds. */
const TOP_LEVEL_VARIABLES = "variables";

/** The definitions without the top-level ones that a job's filter does not keep. */
const inheritedOnly = (
  definitions: readonly ScopedDefinition[],
  filter: VariableFilter | undefined,
): readonly ScopedDefinition[] =>
  filter === undefined
    ? definitions
    : definitions.filter(
        ({ path, name }) => path[0] !== TOP_LEVEL_VARIABLES || filter.isInherited(name),
      );

/** A variable map's value, with where it is set and the part of the file it reaches. */
interface ScopedDefinition extends PlacedDefinition {
  readonly name: string;
  readonly value: string;
}

/** An id per group of definitions, for the key of a set of groups. */
function groupIds<T>(): (group: DefinitionGroup<T>) => number {
  const ids = new Map<DefinitionGroup<T>, number>();
  return (group) => {
    const id = ids.get(group) ?? ids.size;
    ids.set(group, id);
    return id;
  };
}

/**
 * The variables that reach each value of a file: the maps of the scopes its path is in, and
 * those that alias references give it (definition-groups.ts). The values of one part of the file
 * get the same groups, so the variables of each set of groups are read once: a file of many
 * variables reads each definition once, not once per value.
 */
export function scopedVariables({
  entries,
  links,
  inputs,
  references,
  withMatrix,
  inheritance,
}: VariableSources): (value: DocumentString) => FileVariables {
  const definitions = [...entries].map(([value, entry]): ScopedDefinition => {
    const shell = readReferences(value.value.slice(entry.head), references);
    return {
      name: entry.name,
      value: shell,
      path: value.path,
      scope: entry.scope,
      start: value.start,
    };
  });
  const byScope = definitionGroups(definitions, links);
  const idOf = groupIds<ScopedDefinition>();
  const bySet = new Map<string, FileVariables>();
  return (value) => {
    const groups = reachingGroups(byScope, value.place);
    const filter = inheritance?.(value.place.head);
    const key = [...groups.map(idOf), filter?.key ?? ""].join(",");
    const reaching = inheritedOnly(
      groups.flatMap((group) => group.definitions),
      filter,
    );
    const variables =
      bySet.get(key) ?? withInputDefaults(shellVariables(reaching, PARSED_COMMAND_READER), inputs);
    bySet.set(key, variables);
    return withMatrix(variables, value.place.head);
  };
}
