import { Program } from "@kalfa/program";
import { Schema, SchemaAST } from "effect";

import type { Field } from "./fields.ts";

/** A schema never changes once it is made, and neither does a declaration. So what is read from one is read once. */
export function once<K extends object, A>(read: (of: K) => A): (of: K) => A {
  const known = new WeakMap<K, { readonly value: A }>();
  return (of) => {
    const prior = known.get(of);
    if (prior) return prior.value;
    const value = read(of);
    known.set(of, { value });
    return value;
  };
}

/** The checked description, or why this is no program. Every caller shares this one, so nobody may hand it on. */
export const described = once(Program.inspect);
export const argsOf = once((declaration: Program.Declaration) => ({
  fields: new Map(Object.entries(declaration.args)),
  schema: Schema.Struct(declaration.args),
}));

const parts = once((ast: SchemaAST.AST): number => {
  let size = 0;
  const seen = new Set<SchemaAST.AST>();
  const pending = [ast];
  while (pending.length) {
    const next = pending.pop()!;
    size++;
    if (seen.has(next)) continue;
    seen.add(next);
    if (SchemaAST.isUnion(next)) pending.push(...next.types);
    else if (SchemaAST.isArrays(next)) pending.push(...next.elements, ...next.rest);
    else if (SchemaAST.isObjects(next))
      for (const { type } of next.propertySignatures) pending.push(type);
  }
  return size;
});
/** How many parts a schema has: what one look at a value against it can read. */
export const sizeOf = (field: Field) => parts(field.ast);
/** The same for a whole program. */
export const weightOf = once(
  ({ args, inputs, events, outputs, startup, needs }: Program.Declaration) => {
    const maps = [args, inputs, events, outputs, ...needs.map((need) => need.contract.events)];
    const fields = [
      ...maps.flatMap((map) => Object.values(map)),
      ...needs.flatMap(({ contract }) => [contract.input, contract.answer]),
    ];
    return fields.reduce((sum, field) => sum + sizeOf(field), 1 + startup.actions.length);
  },
);
