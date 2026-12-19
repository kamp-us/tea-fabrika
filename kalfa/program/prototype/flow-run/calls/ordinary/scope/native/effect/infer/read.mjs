import assert from "node:assert/strict";
import { join } from "node:path";

import { API, TypeFlags } from "typescript/unstable/sync";

import { watchReviews } from "../declaration.ts";
import * as protocols from "./protocols.ts";

// The catalog contains operation schemas. The compiler decides which ones
// each function uses. Nothing here consults a program's published manifest.
const operations = [watchReviews.requirement, ...Object.values(protocols).map((op) => op.data)];
const catalog = new Map(
  operations.map((op) => [JSON.stringify([op.role, op.operation, op.protocol]), op]),
);
assert.equal(catalog.size, operations.length, "duplicate operation key");

// Read the mapped return types without importing or running any handler.
export function inspect() {
  const api = new API();
  try {
    using snapshot = api.updateSnapshot({
      openProjects: [join(import.meta.dirname, "tsconfig.json")],
    });
    const [{ checker, program }] = snapshot.getProjects();
    const file = program.getSourceFile(join(import.meta.dirname, "handlers.ts"));
    const module = checker.getSymbolAtLocation(file);
    const needs = checker.getDeclaredTypeOfSymbol(
      checker.getMemberInModuleExports(module, "Needs"),
    );
    function read(type) {
      if (type.flags & TypeFlags.Never) return [];
      const out = [];
      for (const part of type.isUnionType() ? type.getTypes() : [type]) {
        const field = checker.getPropertyOfType(part, "actorUse");
        const id = field && checker.getTypeOfSymbol(field);
        if (!id) return null;
        const keys = [];
        for (const index of ["0", "1", "2"]) {
          const slot = checker.getPropertyOfType(id, index);
          const key = slot && checker.getTypeOfSymbol(slot);
          if (!key?.isStringLiteralType()) return null;
          keys.push(key.value);
        }
        const match = catalog.get(JSON.stringify(keys));
        if (!match) return null;
        out.push(match);
      }
      return out;
    }
    return Object.fromEntries(
      checker.getPropertiesOfType(needs).map((p) => [p.name, read(checker.getTypeOfSymbol(p))]),
    );
  } finally {
    api.close();
  }
}

if (import.meta.main) {
  const needs = inspect();
  const key = process.argv[2] ?? "onReady";
  if (!Object.hasOwn(needs, key) || needs[key] === null) throw new Error("unresolved requirements");
  process.stdout.write(JSON.stringify(needs[key], null, 2) + "\n");
}
