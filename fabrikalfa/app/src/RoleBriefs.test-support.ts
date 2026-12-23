// What the laws of the role briefs share: the files of a pack with drawn or fixed words in them, and the version that a person would work out.
import { createHash } from "node:crypto";

import { type Role, roleBriefs, Version } from "./RoleBriefs.ts";

type Words = Readonly<Record<Role, string | Uint8Array>>;
export const roles = ["planner", "builder", "reviewer"] as const satisfies readonly Role[];
const bytesOf = (words: string | Uint8Array) =>
  typeof words === "string" ? new TextEncoder().encode(words) : words;

/** The Markdown files of a build, as `kalfa` holds them. Each pack has others beside its role briefs. */
export const documents = (words: Partial<Words>) => [
  { path: "README.md", bytes: bytesOf("# Not a role brief") },
  ...Object.entries(words).map(([role, text]) => ({
    path: `role-briefs/${role}.md`,
    bytes: bytesOf(text),
  })),
  { path: "tickets/planner.md", bytes: bytesOf("Not a role brief either") },
];
/** What `sha256sum` says of the file. It is worked out here, and never asked of the code. */
export const versionOf = (words: string | Uint8Array) =>
  Version.make(createHash("sha256").update(bytesOf(words)).digest("hex"));

/** What the pack says before a law changes it, and after. */
export const texts = {
  planner: "You plan one ticket.\n",
  builder: "You build one ticket.\r\nLeave commits.",
  reviewer: "\uFEFFGözden geçir.\n",
};
export const later = {
  planner: "You plan one ticket, with care.\n",
  builder: "You build one ticket, with care.\n",
  reviewer: "You review one change, with care.\n",
};
export const briefs = roleBriefs(documents(texts));
export const changed = roleBriefs(documents(later));
/** A build whose brief for one role is missing, blank or no text, while the other two are good. */
export const broken = (role: Role, how: "missing" | "blank" | "encoding") => {
  const { [role]: _, ...rest } = texts;
  const words = { blank: " \r\n\t", encoding: Uint8Array.of(0x59, 0xff, 0x6f) };
  return roleBriefs(documents(how === "missing" ? rest : { ...texts, [role]: words[how] }));
};
