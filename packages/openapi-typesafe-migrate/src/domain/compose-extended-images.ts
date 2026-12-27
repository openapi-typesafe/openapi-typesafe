import type { ServiceDockerfile } from "./compose-builds.js";
import type { ServiceExtension } from "./compose-services.js";

/**
 * The image of each Compose service through its `extends` (round 21). A service gets the keys
 * of the service it extends that it does not set itself (Compose spec, "extends"): its `build`,
 * `image` and `entrypoint` come from its base where it has none. A base of the same file is
 * read here; a base of another file, a missing one or a cycle is not known, so the service's
 * image is unknown and its words may reach the generator (ADR-048 item 6: a step unless proven
 * safe). A chain of `extends` is walked once: each service on it gets its answer from the next.
 */

/** What a service's own keys say of its image. */
export interface OwnImage {
  readonly build: ServiceDockerfile | undefined;
  readonly image: string | undefined;
  readonly isEntered: boolean;
}

/** A service's image through its bases; `isUnknown` when a base is not read. */
export interface ExtendedImage extends OwnImage {
  readonly isUnknown: boolean;
}

/** What the services of one file are resolved with. */
export interface ExtendedServices {
  readonly own: ReadonlyMap<string, OwnImage>;
  readonly extensions: ReadonlyMap<string, ServiceExtension>;
}

const NO_IMAGE: OwnImage = { build: undefined, image: undefined, isEntered: false };
const UNKNOWN: ExtendedImage = { ...NO_IMAGE, isUnknown: true };

/** A service's own keys over the image its base gives. */
const over = (own: OwnImage, base: ExtendedImage): ExtendedImage => ({
  build: own.build ?? base.build,
  image: own.image ?? base.image,
  isEntered: own.isEntered || base.isEntered,
  isUnknown: own.build === undefined && own.image === undefined && base.isUnknown,
});

/** The services a walk from `start` passes, up to one with a known answer, and what ends it. */
function chainFrom(start: string, services: ExtendedServices, answers: Map<string, ExtendedImage>) {
  const chain: string[] = [];
  const seen = new Set<string>();
  for (let name: string | undefined = start; name !== undefined; ) {
    if (answers.has(name)) {
      return { chain, end: answers.get(name) as ExtendedImage };
    }
    if (seen.has(name) || !services.own.has(name)) {
      return { chain, end: UNKNOWN };
    }
    seen.add(name);
    chain.push(name);
    const extension = services.extensions.get(name);
    if (extension === undefined) {
      return { chain, end: { ...NO_IMAGE, isUnknown: false } };
    }
    name = extension.isOtherFile ? undefined : extension.base;
  }
  return { chain, end: UNKNOWN };
}

/** The image of every service of a file through its `extends` (above). */
export function extendedImages(services: ExtendedServices): Map<string, ExtendedImage> {
  const answers = new Map<string, ExtendedImage>();
  for (const start of services.own.keys()) {
    const { chain, end } = chainFrom(start, services, answers);
    let base = end;
    for (const name of chain.reverse()) {
      base = over(services.own.get(name) ?? NO_IMAGE, base);
      answers.set(name, base);
    }
  }
  return answers;
}
