import type { OlderPackage, OlderPackagesStep } from "../domain/older-packages.js";
import type { OlderProgram, OlderToolchainStep } from "../domain/older-toolchain.js";

/**
 * The user-facing text of the steps about dependencies older than openapi-typesafe continues, and
 * about a TypeScript or a Node.js older than it needs.
 */

const UPDATE_NOTE =
  "update to that version first and run your type check, or read the changes since your version " +
  "in the openapi-typescript changelogs: the migration brings them all at once";
const PRETTIER_CONFIG_NOTE =
  "Before openapi-typescript 6, -c named the Prettier config; openapi-typesafe reads it as the " +
  "Redocly config, so remove -c from commands that pass a Prettier config";

/** `openapi-fetch "^0.13.0" is older than 0.17.0`, and why where the numbers say otherwise. */
function olderNote({ name, spec, continued, misnumbered }: OlderPackage): string {
  const note = `${name} "${spec}" is older than ${continued}`;
  return misnumbered === undefined
    ? note
    : `${note} (${misnumbered.version} was published before ${misnumbered.publishedBefore})`;
}

const PROGRAM_NAMES: Readonly<Record<OlderProgram["name"], string>> = {
  typescript: "TypeScript",
  node: "Node.js",
};

/** `devDependencies: typescript "~5.2.0" allows no TypeScript 5.4.0 or later`. */
const olderProgramNote = ({ name, field, spec, needed }: OlderProgram): string =>
  `${field}: ${name} "${spec}" allows no ${PROGRAM_NAMES[name]} ${needed} or later`;

/** The message of a manifest whose TypeScript or Node.js is too old. */
const olderToolchainMessage = ({ programs }: OlderToolchainStep): string =>
  `${programs.map(olderProgramNote).join(", ")}: openapi-typesafe needs it, so update it first`;

/** The message of a file's older packages. */
function olderPackagesMessage({ packages }: OlderPackagesStep): string {
  const message = `${packages.map(olderNote).join(", ")}: ${UPDATE_NOTE}`;
  return packages.some(({ tookPrettierConfig }) => tookPrettierConfig)
    ? `${message}. ${PRETTIER_CONFIG_NOTE}`
    : message;
}

/** The message of either step (above). */
export const olderVersionMessage = (step: OlderPackagesStep | OlderToolchainStep): string =>
  step.kind === "older-packages" ? olderPackagesMessage(step) : olderToolchainMessage(step);
