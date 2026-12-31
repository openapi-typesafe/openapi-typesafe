import type { OlderPackage, OlderPackagesStep } from "../domain/older-packages.js";

/** The user-facing text of the step about dependencies older than openapi-typesafe continues. */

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

/** The message of a file's older packages. */
export function olderPackagesMessage({ packages }: OlderPackagesStep): string {
  const message = `${packages.map(olderNote).join(", ")}: ${UPDATE_NOTE}`;
  return packages.some(({ tookPrettierConfig }) => tookPrettierConfig)
    ? `${message}. ${PRETTIER_CONFIG_NOTE}`
    : message;
}
