/**
 * Rule sets for words and properties: the module words and the banned properties of a package's code. Each is a rule set and no files: the config that takes it says where in its own folder it applies.
 */
import type { OxlintOverride } from "oxlint";

/**
 * A folder of libfabrika is a module and its rank is a layer, so the old words do not come back as names in next/,
 * tests included. oxlint's own rule (an existing, widely used tool comes before a hand-written one) reads
 * declarations and object keys only: a call such as `Math.floor(n)`, a property read, a comment and a string pass,
 * and those stay review work. A conversation room, which the module and layer rename keeps, takes a local
 * `oxlint-disable-next-line eslint/id-denylist -- <why>` on its one line. Its glob is `next/** /*`, the same files
 * as `next/**`: that exact key names the exam block above, which `.agents/` repeats (lead tooling under .agents/
 * follows next/'s code rules), and this rule holds next/ alone (`terminology.test.ts`). A later override replaces
 * a rule's whole list, so this one repeats the five question words (a question word is never a name).
 *
 * @category lint config
 */
export const moduleWords: OxlintOverride["rules"] = {
  "fabrika/isolate-boundary": "error",
  "eslint/id-denylist": [
    "error",
    "where",
    "why",
    "what",
    "who",
    "how",
    "room",
    "rooms",
    "Room",
    "Rooms",
    "ROOM",
    "ROOMS",
    "floor",
    "floors",
    "Floor",
    "Floors",
    "FLOOR",
    "FLOORS",
    "otherRoom",
    "floorsByName",
    "floorRank",
    "floored",
    "unfloored",
  ],
};

/**
 * kalfa/ (@kalfa is our namespace for tooling packages, which live in kalfa/) takes the block above as its own
 * copy, so that block names next/ folders only (advice.repo.test.ts, Reflect ban L4): the parse rule, the Reflect ban
 * (a field is read through its type or a decode, never past it with Reflect) and the service ID rule.
 *
 * @category lint config
 */
export const kalfaStyle: OxlintOverride["rules"] = {
  "eslint/no-restricted-properties": [
    "error",
    {
      object: "Data",
      property: "TaggedError",
      message:
        "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
    },
    {
      object: "JSON",
      property: "parse",
      message:
        "Decode with Effect Schema (Schema.fromJsonString or Schema.UnknownFromJsonString), not a bare JSON.parse (next/ follows Effect's code style and doc comments).",
    },
    {
      object: "Reflect",
      property: "get",
      message:
        "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
    },
    {
      object: "Reflect",
      property: "set",
      message: "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
    },
    {
      object: "Reflect",
      property: "has",
      message:
        "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
    },
    {
      object: "globalThis",
      property: "Reflect",
      message:
        "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
    },
  ],
  "fabrika/service-id": ["error", { package: "@kampus/libfabrika", src: "next/packages/libfabrika/src" }],
};
