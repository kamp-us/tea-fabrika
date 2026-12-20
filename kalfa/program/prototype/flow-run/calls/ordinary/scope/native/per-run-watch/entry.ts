// Build safeguard for this proposal. A namespace cannot distinguish a named
// export from a value leaked through an export-star statement after the fact.
import { parseSync } from "oxc-parser";

export function checkExports(source: string) {
  const parsed = parseSync("declaration.ts", source);
  if (parsed.errors.length) throw Error(parsed.errors[0]?.message);
  if (
    parsed.program.body.some((s) => s.type === "ExportAllDeclaration" && s.exportKind !== "type")
  ) {
    throw Error("Name each public export in the declaration entry");
  }
}
