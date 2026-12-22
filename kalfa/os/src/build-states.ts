import { Effect, FileSystem, Path } from "effect";
import { parseSync, Visitor } from "oxc-parser";

import { unchanged } from "./build-external.ts";
import { hash, input } from "./build-proof.ts";
import { reexportFrom, versionExport } from "./build.ts";
import type { ProgramVersion } from "./version.ts";

// A proof covers the whole entry or none of it. A second State in an input
// could otherwise hide behind the declaration used by the output.
export function scan(file: string, source: string) {
  const { program, errors } = parseSync(file, source, { showSemanticErrors: true });
  if (errors.length || program.sourceType !== "module") return;
  const approved = new Set<number>();
  const names = new Map<string, string>();
  const exported = new Set<string>();
  const imports = new Set<string>();
  let rejected = false;
  let declaration: number | undefined;
  let implementation: number | undefined;
  for (const statement of program.body) {
    if (statement.type === "ImportDeclaration") {
      if (statement.source.value !== "@kalfa/program" || statement.importKind === "type") return;
      for (const spec of statement.specifiers) {
        if (
          spec.type !== "ImportSpecifier" ||
          spec.imported.type !== "Identifier" ||
          spec.imported.name !== spec.local.name ||
          spec.importKind === "type"
        )
          return;
        approved.add(spec.local.start);
        imports.add(spec.local.name);
      }
      continue;
    }
    if (statement.type === "ExportAllDeclaration" || statement.type === "ExportDefaultDeclaration")
      return;
    const isExport = statement.type === "ExportNamedDeclaration";
    if (isExport && (statement.source || statement.specifiers.length)) return;
    const node = isExport ? statement.declaration : statement;
    if (node?.type !== "VariableDeclaration" || node.kind !== "const") continue;
    for (const decl of node.declarations) {
      const init = decl.init;
      // The listener pulls named helpers out of Program. A rest property,
      // computed key or factory could introduce a second declaration.
      if (
        init?.type === "Identifier" &&
        init.name === "Program" &&
        decl.id.type === "ObjectPattern" &&
        decl.id.properties.every(
          (field) =>
            field.type === "Property" &&
            field.shorthand &&
            !field.computed &&
            field.value.type === "Identifier" &&
            field.value.name !== "make" &&
            field.value.name !== "implement",
        )
      )
        approved.add(init.start);
      if (decl.id.type !== "Identifier" || !init) continue;
      if (
        init.type === "CallExpression" &&
        !init.optional &&
        init.callee.type === "MemberExpression" &&
        !init.callee.computed &&
        !init.callee.optional &&
        init.callee.object.type === "Identifier" &&
        init.callee.property.type === "Identifier"
      ) {
        const { object, property } = init.callee;
        const [key, options] = init.arguments;
        if (
          object.name === "Program" &&
          decl.id.name === "declaration" &&
          isExport &&
          property.name === "make"
        )
          declaration = object.start;
        if (
          object.name === "Program" &&
          decl.id.name === "implementation" &&
          isExport &&
          property.name === "implement" &&
          declaration !== undefined &&
          key?.type === "Identifier" &&
          key.name === "declaration" &&
          init.arguments.length === 2 &&
          options?.type === "ObjectExpression"
        )
          implementation = object.start;
        if (object.name === "State") {
          if (
            property.name !== "make" ||
            init.arguments.length !== 2 ||
            key?.type !== "Literal" ||
            typeof key.value !== "string" ||
            names.has(key.value) ||
            options?.type !== "ObjectExpression" ||
            options.properties.length !== 2
          )
            return;
          let schema: string | undefined;
          let initial = false;
          for (const field of options.properties) {
            if (
              field.type !== "Property" ||
              field.kind !== "init" ||
              field.computed ||
              field.shorthand ||
              field.method ||
              field.key.type !== "Identifier"
            )
              return;
            if (field.key.name === "defaultValue") initial = true;
            if (field.key.name === "schema" && field.value.type === "Identifier")
              schema = field.value.name;
          }
          if (!initial || !schema || !exported.has(schema)) return;
          names.set(key.value, schema);
          approved.add(object.start);
        }
      }
      if (isExport) exported.add(decl.id.name);
    }
  }
  new Visitor({
    Identifier(n) {
      if ((n.name === "State" || n.name === "Program") && !approved.has(n.start)) rejected = true;
      if (n.name === "require") rejected = true;
    },
    TSQualifiedName({ left }) {
      if (left.type === "Identifier" && left.name === "Program") approved.add(left.start);
    },
    MemberExpression({ object, property, computed, optional }) {
      if (object.type !== "Identifier" || object.name !== "Program") return;
      if (
        !optional &&
        !computed &&
        property.type === "Identifier" &&
        (property.name !== "make" || object.start === declaration) &&
        (property.name !== "implement" || object.start === implementation)
      )
        approved.add(object.start);
    },
    ImportExpression() {
      rejected = true;
    },
    TSImportEqualsDeclaration() {
      rejected = true;
    },
  }).visit(program);
  if (rejected || implementation === undefined || !imports.has("State") || !imports.has("Program"))
    return;
  return names;
}

export const bindings = Effect.fnUntraced(function* (
  entry: string,
  inputs: ReadonlyMap<string, string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // The compiler keys inputs under the physical checkout. Keep the selected filename.
  const directory = yield* fs.realPath(path.dirname(entry)).pipe(Effect.mapError(input));
  const key = path.join(directory, path.basename(entry));
  const bytes = yield* fs.readFile(entry).pipe(Effect.mapError(input));
  if ((yield* hash(bytes)) !== inputs.get(key)) return;
  const names = yield* Effect.try({
    try: () => scan(entry, new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    catch: input,
  });
  if (!names?.size) return;
  const files = [...inputs.keys()].filter((k) => !k.startsWith("graph:"));
  if (yield* unchanged(files)) return names;
});

// Both the Node and neutral graphs import the original bindings statically.
// This private module is separate from the three public wrapper exports.
export function companion(
  entry: string,
  version: ProgramVersion,
  names: ReadonlyMap<string, string>,
) {
  const fields = Array.from(names, ([key, name], i) => ({
    key: JSON.stringify(key),
    name,
    local: "s" + i,
  }));
  return (
    reexportFrom(entry) +
    versionExport(version) +
    `import { ${fields.map((f) => f.name + " as " + f.local).join(",")} } from ${JSON.stringify(entry)};\n` +
    `export const states = [${fields.map((f) => "[" + f.key + "," + f.local + "]").join(",")}];\n`
  );
}
