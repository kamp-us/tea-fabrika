import { posix } from "node:path";

import { Schema } from "effect";
import { parseDocument } from "yaml";

const NonEmpty = Schema.NonEmptyString;
const RepoPath = NonEmpty.check(
  Schema.makeFilter(
    (path) =>
      !posix.isAbsolute(path) &&
      path !== ".." &&
      !path.startsWith("../") &&
      !path.endsWith("/") && !path.includes(" ") &&
      !path.includes("\\") &&
      !path.includes("\0") &&
      posix.normalize(path) === path,
  ),
);
const TypeRow = Schema.Struct({ imports: Schema.Array(NonEmpty), pure: Schema.Boolean });
const OtherPolicy = Schema.Record(Schema.String, Schema.Unknown);
const Root = Schema.StructWithRest(
  Schema.Struct({
    libraries: Schema.Record(RepoPath, NonEmpty),
    libraryTypes: Schema.Record(NonEmpty, Schema.StructWithRest(TypeRow, [OtherPolicy])),
    libraryRoots: Schema.Array(RepoPath),
  }),
  [OtherPolicy],
);
const TypeId = NonEmpty.check(
  Schema.makeFilter(
    (id) => /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id) && !Object.hasOwn(Object.prototype, id),
  ),
);
const Declaration = Schema.Struct({ ...TypeRow.fields, type: TypeId });
const readRoot = Schema.decodeUnknownSync(Root);
const readDeclaration = Schema.decodeUnknownSync(Declaration, { onExcessProperty: "error" });

type InputFile = { readonly path: string; readonly text: string };
type LocalFile = InputFile & { readonly dir: string };

function read<A>({ path, text }: InputFile, decode: (value: unknown) => A): A {
  try {
    const value: unknown = JSON.parse(text);
    // A lone CR is JSON whitespace but not a YAML newline. Strict JSON has no raw CR inside strings.
    const { errors } = parseDocument(text.replace(/\r(?!\n)/g, "\n"), {
      schema: "failsafe",
      uniqueKeys: true,
    });
    if (errors[0] !== undefined) throw errors[0];
    return decode(value);
  } catch (cause) {
    throw new Error(`${path}: ${cause instanceof Error ? cause.message : String(cause)}`, {
      cause,
    });
  }
}

export function assemble(rootFile: InputFile, localFiles: readonly LocalFile[]) {
  const root = read(rootFile, readRoot);
  const libraries = new Map(Object.entries(root.libraries));
  const types = new Map(Object.entries(root.libraryTypes));
  for (const [dir, type] of libraries) {
    if (!types.has(type))
      throw new Error(`${rootFile.path}: libraries[${dir}] names unknown type ${type}`);
  }

  const declarations = localFiles.map((file) => {
    const { path, dir } = file;
    if (
      dir === "." ||
      !root.libraryRoots.some((base) => base === "." || dir.startsWith(`${base}/`))
    ) {
      throw new Error(`${path}: ${dir} is not below any libraryRoots entry`);
    }
    const { type, imports, pure } = read(file, readDeclaration);
    if (libraries.has(dir)) throw new Error(`${path}: duplicate library directory ${dir}`);
    if (types.has(type)) throw new Error(`${path}: duplicate library type ${type}`);
    libraries.set(dir, type);
    types.set(type, { imports, pure });
    return { path, imports };
  });
  for (const { path, imports } of declarations) {
    const seen = new Set<string>();
    for (const id of imports) {
      if (seen.has(id)) throw new Error(`${path}: duplicate imports entry ${id}`);
      if (!types.has(id)) throw new Error(`${path}: imports names unknown type ${id}`);
      seen.add(id);
    }
  }
  return {
    ...root,
    libraries: Object.fromEntries(libraries),
    libraryTypes: Object.fromEntries(types),
  };
}
