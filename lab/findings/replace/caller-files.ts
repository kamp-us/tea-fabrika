/**
 * The caller for the per-file trace, in the shape of the installed draft's walkthrough. The same lines for every Brief,
 * but for the one line that says where Brief gets the notes.
 *
 * `test/files.test.ts` reads every line here with the product's own reader (`kalfa/fabsh`, `read`) and expects no fault.
 * That is a check of the grammar. It is not a check against the programs, and no line was run in an installed fabsh.
 */
export const start = (notes: "copy" | "role") =>
  [
    "notes as mine",
    notes === "copy" ? "brief as today" : "brief with { notebook: @mine } as today",
    ...(notes === "copy" ? ["@mine: kept -> @today.heard"] : []),
    "watch --branch main as eye",
    "@eye: changed -> @today.changed",
    `@mine save --text "src/cart.ts rounds the total wrong"`,
    `@mine save --text "src/main.ts starts too slowly"`,
  ] as const;

export const scan = "@eye scan";
export const archive = "@mine archive --id 2";
/** Not in fabsh: an edge that reads an output. The reader's answer to it is pinned in the test. */
export const proposed =
  "@eye: changed -> @today.look { path: path, change: change, notes: @mine.active }";
