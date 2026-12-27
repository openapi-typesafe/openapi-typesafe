import type { DocumentString } from "./config-documents.js";
import type { Container } from "./yaml-container-keys.js";

/**
 * The reading of each container, once for the containers with the same values: the maps that
 * merge one anchor share its values as references (yaml-container-keys.ts), so a block that
 * 1000 services merge is read once, not once per service (ADR-048, step 3, review round 5).
 */
export function sharedReadings<T>(read: (container: Container) => T): (container: Container) => T {
  const found = new Map<readonly DocumentString[], Map<string, T>>();
  const commandIds = new Map<readonly DocumentString[], number>();
  const commandId = (strings: readonly DocumentString[] | undefined): number | undefined => {
    if (strings !== undefined && !commandIds.has(strings)) {
      commandIds.set(strings, commandIds.size);
    }
    return strings === undefined ? undefined : commandIds.get(strings);
  };
  return (container) => {
    const { entrypoint, command, unknown } = container;
    // The reading uses the entrypoint's key, not the command's (yaml-entrypoints.ts).
    const key = JSON.stringify([entrypoint.key, commandId(command?.strings), unknown]);
    const readings = found.get(entrypoint.strings) ?? new Map<string, T>();
    found.set(entrypoint.strings, readings);
    const reading = readings.get(key) ?? read(container);
    readings.set(key, reading);
    return reading;
  };
}
