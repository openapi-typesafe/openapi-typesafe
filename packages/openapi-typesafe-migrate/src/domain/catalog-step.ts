/** The steps at catalog entries, and at dependencies on them, that keep their old names. */
export type CatalogStep =
  | {
      readonly kind:
        | "catalog-reference-kept"
        /** No catalog of the project has the entry, but one above its root may. */
        | "catalog-entry-outside"
        /** No catalog of the workspace has the entry. */
        | "catalog-entry-missing";
      readonly field: string;
      readonly name: string;
      readonly catalog: string;
    }
  | { readonly kind: "catalog-entry-in-use"; readonly catalog: string; readonly name: string };
