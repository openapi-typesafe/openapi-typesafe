import { folderOf } from "../domain/make-includes.js";

/**
 * The folders that `$0` may name in a script (source-paths.ts `SourceFolders`): `$0` is the
 * script that started the shell, so a script run directly names its own folder, and one that
 * other scripts source names theirs too, up their chains. A shell that a CI file starts has a
 * `$0` the tool does not know (a runner's file), so a script it sources gets no folder.
 *
 * The scripts that source each other in a cycle share their folders, so the chains are read as
 * their strongly connected groups (Tarjan's algorithm), each group once from the groups that
 * source it: a long chain of scripts costs its length, not its square.
 */

/** What the plan knows of who sources each script. */
export interface SourcingChains {
  /** The scripts that may source a script. */
  readonly sourcersOf: (path: string) => ReadonlySet<string> | undefined;
  /** Whether a CI file sources the script. */
  readonly isCiSourced: (path: string) => boolean;
}

/** The folders of a script's chains, or null where a CI file sources one of them. */
type ChainFolders = ReadonlySet<string> | null;

/** A script on the walk, with the sourcers of it left to visit. */
interface Frame {
  readonly path: string;
  readonly next: Iterator<string>;
}

const NO_SOURCERS: ReadonlySet<string> = new Set();

/** The folders of the chains of scripts, each group of scripts read once. */
class ChainWalk {
  private readonly chains: SourcingChains;
  private readonly solved = new Map<string, ChainFolders>();
  private readonly order = new Map<string, number>();
  private readonly low = new Map<string, number>();
  private readonly open: string[] = [];
  private readonly isOpen = new Set<string>();

  constructor(chains: SourcingChains) {
    this.chains = chains;
  }

  /** The folders of a script and all that source it; none where a CI file sources one. */
  foldersOf(path: string): readonly string[] {
    if (!this.solved.has(path)) {
      this.walk(path);
    }
    return [...(this.solved.get(path) ?? [])];
  }

  private walk(root: string): void {
    const frames = [this.enter(root)];
    for (let frame = frames.at(-1); frame !== undefined; frame = frames.at(-1)) {
      const step = frame.next.next();
      if (step.done !== true) {
        const sourcer = step.value;
        if (!this.order.has(sourcer)) {
          frames.push(this.enter(sourcer));
        } else if (this.isOpen.has(sourcer)) {
          this.lower(frame.path, this.order.get(sourcer) ?? 0);
        }
        continue;
      }
      frames.pop();
      const parent = frames.at(-1);
      if (parent !== undefined) {
        this.lower(parent.path, this.low.get(frame.path) ?? 0);
      }
      if (this.low.get(frame.path) === this.order.get(frame.path)) {
        this.close(frame.path);
      }
    }
  }

  private enter(path: string): Frame {
    this.order.set(path, this.order.size);
    this.low.set(path, this.order.size - 1);
    this.open.push(path);
    this.isOpen.add(path);
    return { path, next: (this.chains.sourcersOf(path) ?? NO_SOURCERS).values() };
  }

  private lower(path: string, to: number): void {
    this.low.set(path, Math.min(this.low.get(path) ?? to, to));
  }

  /** Solves the group of scripts whose head is `head`: their folders and their sourcers'. */
  private close(head: string): void {
    const members = new Set<string>();
    for (let path = this.open.pop(); path !== undefined; path = this.open.pop()) {
      members.add(path);
      this.isOpen.delete(path);
      if (path === head) {
        break;
      }
    }
    let folders: Set<string> | null = new Set();
    for (const member of members) {
      folders = this.chains.isCiSourced(member) ? null : folders;
      folders?.add(folderOf(member));
      for (const sourcer of this.chains.sourcersOf(member) ?? NO_SOURCERS) {
        const theirs = members.has(sourcer) ? new Set<string>() : this.solved.get(sourcer);
        folders = theirs === null || theirs === undefined ? null : folders;
        for (const folder of theirs ?? NO_SOURCERS) {
          folders?.add(folder);
        }
      }
    }
    for (const member of members) {
      this.solved.set(member, folders);
    }
  }
}

/** The folders `$0` may name in each script, read once per script. */
export function zeroFolders(chains: SourcingChains): (path: string) => readonly string[] {
  const walk = new ChainWalk(chains);
  return (path) => walk.foldersOf(path);
}
