// The exam command and the build share one Compiler check in libfabrika.
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { check, Row } from "@kampus/libfabrika/compiler";
import { String as Str, pipe, Array as Arr, Console, Effect, FileSystem, Path, PathFilter, Schema } from "effect";

export { check, compile, Row, type Finding } from "@kampus/libfabrika/compiler";

class Unread extends Schema.TaggedError<Unread, { readonly brand: unique symbol }>()("Unread", {
  path: Schema.String,
}) {}

class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()("Refused", {
  findings: Schema.Finite,
}) {}

/** The files `pnpm lint:compiler` reads, from the repo's root: every `.tsx` under `fabrika/`, below no dot-named folder
 *  and no `node_modules`. Its wildcards skip a name that starts with a dot, as `glob`'s did before effect 4.2. */
export const sourceFiles = PathFilter.select(["fabrika/**/*.tsx", "!**/node_modules/**"]);

/** `pnpm lint:compiler`: every `.tsx` file in `fabrika/`, tests left out, against the ledger. */
const lint = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.resolve(import.meta.dirname, "../../../../..");

  const read = (file: string) =>
    fs.readFileString(path.join(root, file)).pipe(Effect.mapError(() => Unread.make({ path: file })));

  const ledger = yield* read("compiler-ledger.json").pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Row)))),
  );

  const paths = pipe(
    yield* fs.glob(sourceFiles, { root }),
    Arr.map((p) => path.relative(root, path.join(root, p))),
    Arr.filter((p) => !pipe(p, Str.includes("node_modules")) && !pipe(p, Str.includes(".test."))),
  ).sort();

  const files = new Map<string, string>();

  for (const path of paths) {
    files.set(path, yield* read(path));
  }

  const findings = check(files, ledger);

  for (const f of findings) {
    yield* Console.error(`${f.file}:${f.line} ${f.fn}: ${f.reason}`);
  }

  yield* Console.log(`lint:compiler: ${files.size} files, ${findings.length} findings, ${ledger.length} ledger rows`);

  if (findings.length > 0) {
    return yield* Refused.make({ findings: findings.length });
  }
});

if (import.meta.main) {
  NodeRuntime.runMain(lint.pipe(Effect.provide(NodeServices.layer)));
}
