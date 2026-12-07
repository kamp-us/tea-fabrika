// Today's CI, serving both versions. The top folders a root rule file names (ticket 3503). A stub until the build.

/** One glob a rule file holds, with the file that holds it, so a miss can name both. */
export type Rule = { readonly file: string; readonly glob: string };

/** A first folder a rule's glob names that git tracks no path under. */
export type Miss = Rule & { readonly head: string };

export const heads = (_glob: string): ReadonlyArray<string> => [];

export const missing = (_rules: ReadonlyArray<Rule>, _tracked: ReadonlyArray<string>): ReadonlyArray<Miss> => [];
