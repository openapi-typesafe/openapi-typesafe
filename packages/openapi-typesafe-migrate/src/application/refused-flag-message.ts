import { assertNever } from "../domain/assert-never.js";
import type { FlagRefusal, RefusedFlagStep } from "../domain/refused-flag-step.js";

/** The user-facing text of the step at a flag that openapi-typesafe refuses. */

const STOPS_NOTE = "openapi-typescript 7 took it, openapi-typesafe stops with an error at it";

/** What is wrong with the flag, and what to write. */
function refusalNote(reason: FlagRefusal): string {
  switch (reason.kind) {
    case "boolean-value":
      return (
        "a boolean flag takes no value, or =true or =false, and openapi-typescript 7 read any " +
        `other value as false: write ${reason.option}=false to keep the types, or ` +
        `${reason.option} to turn it on`
      );
    case "negated-with-value":
      return (
        "a --no- form takes no value, and openapi-typescript 7 ignored one with a value: remove " +
        `the flag to keep the types, or write ${reason.option}=false to turn it off`
      );
    case "negated-value-flag":
      return `${reason.option} takes a value and has no --no- form: remove the flag`;
    case "letter-after-value-flag":
      return (
        `${reason.option} takes a value, so no letter may stand right after it: write ` +
        `${reason.option}, a space and its value, and the other short flags apart from it`
      );
    case "empty-location":
      return `${reason.option} has no value: give it a file, or remove it`;
    case "check-without-output":
      return (
        "it needs the file to compare the types with: add --output <file>, unless the apis of " +
        "redocly.yaml name their outputs"
      );
    default:
      return assertNever(reason);
  }
}

/** The message of the step (above). */
export const refusedFlagMessage = ({ location, flag, reason }: RefusedFlagStep): string =>
  `${location}: ${flag}: ${STOPS_NOTE}; ${refusalNote(reason)}`;
