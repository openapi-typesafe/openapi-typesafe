import { decodeManifest } from "../application/codecs.ts";
import { REPOSITORY_PATHS } from "../application/layout.ts";
import { HarnessError, HarnessErrorCode } from "../domain/errors.ts";
import type { CorpusManifest } from "../domain/manifest.ts";
import type { HarnessContainer } from "./container.ts";
import { type HarnessCommand, requireOption } from "./settings.ts";

/** The corpus manifest of the repository; the manifest command writes it. */
export async function readManifest(container: HarnessContainer): Promise<CorpusManifest> {
  const text = await container.repository.readText(REPOSITORY_PATHS.manifest);
  if (text === undefined) {
    throw new HarnessError(
      HarnessErrorCode.StoredFileInvalid,
      "No corpus manifest; run the manifest command first",
    );
  }
  return decodeManifest(text);
}

/** `--golden` and `--candidate`, both required by the command. */
export function readLabels(container: HarnessContainer, command: HarnessCommand) {
  return {
    goldenLabel: requireOption(container.settings.golden, "golden", command),
    candidateLabel: requireOption(container.settings.candidate, "candidate", command),
  };
}
