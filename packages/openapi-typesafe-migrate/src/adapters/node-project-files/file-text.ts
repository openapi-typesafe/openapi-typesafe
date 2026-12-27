import type { FileProblem, FileRead } from "../../application/ports.js";

const NOT_UTF_8: FileProblem = { kind: "not-utf-8" };
const UTF_8 = "utf-8";

/**
 * The text of a file's bytes, or "not-utf-8". Decoding replaces invalid bytes with U+FFFD by
 * default, and writing that text back would destroy them (a Latin-1 `é` became `�`). A fatal
 * decoder refuses them instead. The byte order mark stays in the text, so it is written back.
 */
export function decodeUtf8(bytes: Uint8Array): FileRead {
  try {
    const text = new TextDecoder(UTF_8, { fatal: true, ignoreBOM: true }).decode(bytes);
    return { kind: "read", text };
  } catch (error) {
    // The fatal decoder reports invalid bytes as a TypeError; anything else is a bug.
    if (error instanceof TypeError) {
      return { kind: "skipped", reason: NOT_UTF_8 };
    }
    throw error;
  }
}

/** The code of a failed file system call; an error without an error code is passed on. */
export function errorCode(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (typeof code !== "string") {
    throw error;
  }
  return code;
}
