import type { OlderPackagesStep } from "../domain/older-packages.js";

/** The user-facing text of the step about dependencies older than openapi-typesafe continues. */

const UPDATE_NOTE =
  "update to that version first and run your type check, or read the changes since your version " +
  "in the openapi-typescript changelogs: the migration brings them all at once";
const PRETTIER_CONFIG_NOTE =
  "Before openapi-typescript 6, -c named the Prettier config; openapi-typesafe reads it as the " +
  "Redocly config, so remove -c from commands that pass a Prettier config";

/** `openapi-fetch "^0.13.0" is older than 0.17.0`. */
export function olderPackagesMessage({ packages }: OlderPackagesStep): string {
  const older = packages.map(
    ({ name, spec, continued }) => `${name} "${spec}" is older than ${continued}`,
  );
  const message = `${older.join(", ")}: ${UPDATE_NOTE}`;
  return packages.some(({ tookPrettierConfig }) => tookPrettierConfig)
    ? `${message}. ${PRETTIER_CONFIG_NOTE}`
    : message;
}
