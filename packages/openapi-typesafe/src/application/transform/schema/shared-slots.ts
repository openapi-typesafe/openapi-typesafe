/**
 * Short names for the slots of a run (`SchemaRequest.sharedSlot`): the steps that lead into a
 * schema typed at its holder's location, each with the path it was taken at. The same steps get
 * the same name, and other steps another one. A name does not grow with the steps: the steps
 * written into the slot itself would double its length with each level of nested arrays.
 */
export class SharedSlots {
  private readonly names = new Map<string, string>();

  /** The slot of a schema one step into the schema that has the slot `holder`. */
  after(holder: string, path: string | undefined, step: readonly unknown[]): string {
    const steps = JSON.stringify([holder, path ?? null, step]);
    const known = this.names.get(steps);
    if (known !== undefined) {
      return known;
    }
    const name = String(this.names.size + 1);
    this.names.set(steps, name);
    return name;
  }
}
