import type { ContainerUnknown, IncludeProblem, ManualStep } from "../domain/migration-findings.js";

/** The user-facing text of the steps about containers and Compose files (CODING_PRINCIPLES 7.8). */

const CONTAINER_NOT_KNOWN_NOTES: Readonly<Record<ContainerUnknown, string>> = {
  "image-program":
    "gives these arguments to the program of its image, which the file does not name, so they " +
    "were kept: where they run the generator, rename",
  "other-file":
    "is a service whose entrypoint or command another Compose file may set (an override file, " +
    "a file given with -f, or the file its extends names), so it was kept: where it runs the " +
    "generator, rename",
};
const INCLUDE_NOT_READ_NOTES: Readonly<Record<IncludeProblem, string>> = {
  "not-in-project":
    "which the tool cannot read (it is missing, outside the project, remote or named by a " +
    "variable): migrate the old package names in it by hand",
  cycle:
    "which includes this file again, a cycle that Compose rejects: remove one of the includes, " +
    "then run the tool again",
};
const includeNote = (problem: IncludeProblem): string => INCLUDE_NOT_READ_NOTES[problem];
const SERVICE_CONFLICT_NOTE =
  "is also defined by a file that this Compose file includes, which Compose rejects, so its " +
  "container was kept: keep one of them, then run the tool again";

function containerNotKnownMessage(
  step: Extract<ManualStep, { kind: "container-not-known" }>,
): string {
  const renames = step.renames.map(({ from, to }) => `${from} to ${to}`).join(", ");
  return `${step.location}: the container ${CONTAINER_NOT_KNOWN_NOTES[step.unknown]} ${renames}`;
}

/** A step about a container: its program is not known, or a Compose file is not read. */
export function composeStepMessage(
  step: Extract<
    ManualStep,
    { kind: "container-not-known" | "compose-include-not-read" | "compose-service-conflict" }
  >,
): string {
  if (step.kind === "container-not-known") {
    return containerNotKnownMessage(step);
  }
  return step.kind === "compose-include-not-read"
    ? `${step.location}: the file includes ${step.path}, ${includeNote(step.problem)}`
    : `${step.location}: the service ${step.service} ${SERVICE_CONFLICT_NOTE}`;
}
