import type { GraphCall } from "../domain/call-graph/graph-calls.js";
import {
  type ManifestScript,
  scriptEntry,
  scriptRuns,
  scriptTextCalls,
} from "../domain/call-graph/manifest-calls.js";
import { scriptTextPath } from "../domain/call-graph/shell-bodies.js";
import type { ShellCalls } from "../domain/call-graph/shell-calls.js";
import type { ShellsOf } from "../domain/call-graph/site-calls.js";
import type { LineTarget } from "../domain/call-graph/text-line-calls.js";
import type { OpenEdge } from "../domain/closed-set.js";
import { manifestBinPaths } from "../domain/manifest-bins.js";
import type { ManifestPattern } from "../domain/package-script-sites.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
import { readingFile } from "./tool-bugs.js";

/**
 * The manifests of the project in its call graph (domain/call-graph/manifest-calls.ts): each
 * script is a body whose text the shell front-end reads once, the commands that run it through
 * a package manager are its calls, and a script that names a shell script or a function runs it
 * from that body.
 */

/** The scripts of the project's manifests in the call graph (above). */
export class ManifestGraphCalls {
  private readonly commands: ProjectCommandIndex | undefined;
  private readonly texts = new Map<string, ShellCalls>();
  private readonly scripts = new Map<string, ManifestScript>();

  constructor(commands: ProjectCommandIndex | undefined) {
    this.commands = commands;
    for (const [manifest, scripts] of commands?.manifests ?? []) {
      for (const [name, { text, line }] of scripts) {
        this.scripts.set(scriptTextPath(manifest, name), { manifest, name, text, line });
      }
    }
  }

  /** The shell calls of the text of the script read at `path`, if it is a script's text. */
  textAt(path: string): ShellCalls | undefined {
    const script = this.scripts.get(path);
    if (script === undefined) {
      return undefined;
    }
    const known =
      this.texts.get(path) ?? readingFile(script.manifest, () => scriptTextCalls(script));
    this.texts.set(path, known);
    return known;
  }

  /** The shell calls of the text of the script `name` of `manifest`. */
  textOf(manifest: string, name: string): ShellCalls | undefined {
    return this.textAt(scriptTextPath(manifest, name));
  }

  /** The calls of a target in the scripts of a manifest, by the shell front-end. */
  callsIn(manifest: string, target: LineTarget): GraphCall[] {
    const names = [...(this.commands?.manifests.get(manifest)?.keys() ?? [])];
    return names.flatMap((name) => {
      const calls = this.textAt(scriptTextPath(manifest, name));
      if (calls === undefined) {
        return [];
      }
      return target.kind === "segment"
        ? calls.callsOfSegment(target.segment)
        : calls.callsOf(target.name);
    });
  }

  /** The calls that run the script `name` of `manifest` through a package manager. */
  runsOf(manifest: string, name: string, shellsOf: ShellsOf): GraphCall[] {
    const sites = this.commands?.calls.sitesOf(manifest, name) ?? [];
    return scriptRuns(sites, shellsOf);
  }

  /** The patterns of names that may run the script `name` of `manifest`. */
  patternsOf(manifest: string, name: string): readonly ManifestPattern[] {
    return this.commands?.calls.patternsOf(manifest, name) ?? [];
  }

  /** The shell calls of the script `name`, where `text` is the text of it that the graph reads. */
  scriptCalls(manifest: string, name: string, text: string): ShellCalls | undefined {
    const path = scriptTextPath(manifest, name);
    return this.scripts.get(path)?.text === text ? this.textAt(path) : undefined;
  }

  /** Who else may run the script `name` of `manifest` (manifest-calls.ts). */
  entryOf(manifest: string, name: string): OpenEdge | undefined {
    const script = this.scripts.get(scriptTextPath(manifest, name));
    return script === undefined ? undefined : scriptEntry(script.text);
  }
}

/**
 * Why the calls of a manifest that names `script` may pass more than their words: the script is
 * a program of the package (`bin`), which its users run, or the manifest is no JSON the tool
 * reads; undefined where its scripts are all its runs.
 */
export function manifestEdge(file: string, text: string, script: string): OpenEdge | undefined {
  const bins = manifestBinPaths(file, text);
  if (bins === undefined) {
    return "unread-site";
  }
  return bins.includes(script) ? "no-visible-caller" : undefined;
}
